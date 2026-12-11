import os
from collections import defaultdict
from typing import Literal
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from ortools.sat.python import cp_model
from pydantic import BaseModel, Field

load_dotenv()
app = FastAPI(title="ACADORA timetable engine")

class Requirement(BaseModel):
    id: int
    section_id: int
    size: int
    theory: int = Field(ge=0, le=40)
    practical: int = Field(ge=0, le=40)
    faculty: list[int]

class Period(BaseModel):
    id: int
    day: int
    start_time: str = ""
    is_break: bool

class Room(BaseModel):
    id: int
    kind: Literal["theory", "lab"]
    capacity: int

class Candidate(BaseModel):
    requirement_id: int
    section_id: int
    faculty_id: int
    period_id: int
    room_id: int
    kind: Literal["theory", "lab"]

class Input(BaseModel):
    requirements: list[Requirement]
    periods: list[Period]
    rooms: list[Room]
    limits: dict[int, int]
    blocked: list[tuple[int, int]] = []
    room_blocked: list[tuple[int, int]] = []
    preferred: list[tuple[int, int]] = []
    fixed: list[Candidate] | None = None

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/solve")
def solve(data: Input):
    model = cp_model.CpModel()
    blocked, preferred = set(data.blocked), set(data.preferred)
    blocked_rooms = set(data.room_blocked)
    assignments, occupancy, workloads, distribution = {}, defaultdict(list), defaultdict(list), defaultdict(list)
    objective = []
    if not data.requirements:
        raise HTTPException(422, "Add at least one section subject requirement.")
    fixed = {tuple(item.model_dump().values()) for item in data.fixed or []}
    for req in data.requirements:
        for kind, hours in (("theory", req.theory), ("lab", req.practical)):
            if not hours:
                continue
            options = []
            for faculty in req.faculty:
                for period in data.periods:
                    if period.is_break or (faculty, period.id) in blocked:
                        continue
                    for room in data.rooms:
                        if room.kind != kind or room.capacity < req.size or (room.id, period.id) in blocked_rooms:
                            continue
                        key = (req.id, req.section_id, faculty, period.id, room.id, kind)
                        if data.fixed is not None and key not in fixed:
                            continue
                        if len(assignments) >= 120000:
                            raise HTTPException(422, "Scheduling search exceeds the configured size limit.")
                        var = model.NewBoolVar(f"slot_{len(assignments)}")
                        assignments[key] = var
                        options.append(var)
                        for group, value in (("faculty", faculty), ("section", req.section_id), ("room", room.id)):
                            occupancy[group, value, period.id].append(var)
                        workloads[faculty].append(var)
                        distribution[req.id, period.day].append(var)
                        objective.append(var * (min(room.capacity - req.size, 40) - 8 * ((faculty, period.id) in preferred)))
            if len(options) < hours:
                raise HTTPException(422, f"Requirement #{req.id} lacks eligible faculty, available periods or rooms for {hours} {kind} periods.")
            model.Add(sum(options) == hours)
    if data.fixed is not None:
        if len(fixed) != len(data.fixed) or fixed != assignments.keys():
            raise HTTPException(422, "An edited period violates faculty eligibility, room capacity, room type, availability or break rules.")
        for var in assignments.values():
            model.Add(var == 1)
    for group in occupancy.values():
        model.Add(sum(group) <= 1)
    for faculty, group in workloads.items():
        model.Add(sum(group) <= data.limits.get(faculty, 0))
        load = model.NewIntVar(0, len(group), f"load_{faculty}")
        square = model.NewIntVar(0, len(group)**2, f"load_square_{faculty}")
        model.Add(load == sum(group))
        model.AddMultiplicationEquality(square, [load, load])
        objective.append(square * 3)
    for faculty in workloads:
        days = sorted({period.day for period in data.periods})
        for day in days:
            sequence = sorted((period for period in data.periods if period.day == day and not period.is_break), key=lambda period: (period.start_time, period.id))
            for i in range(len(sequence) - 2):
                occupied = [sum(occupancy.get(("faculty", faculty, period.id), [])) for period in sequence[i:i + 3]]
                heavy = model.NewBoolVar(f"heavy_{faculty}_{day}_{i}")
                gap = model.NewBoolVar(f"gap_{faculty}_{day}_{i}")
                model.Add(heavy >= sum(occupied) - 2)
                model.Add(gap >= occupied[0] - occupied[1] + occupied[2] - 1)
                objective.extend([4 * heavy, 3 * gap])
    for group in distribution.values():
        excess = model.NewIntVar(0, len(group), f"repeat_{len(objective)}")
        model.Add(excess >= sum(group) - 1)
        objective.append(12 * excess)
    model.Minimize(sum(objective))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 12
    solver.parameters.num_search_workers = 4
    status = solver.Solve(model)
    if status == cp_model.UNKNOWN:
        raise HTTPException(503, "Solver timed out. Reduce the search size or retry with more room and faculty availability.")
    if status not in (cp_model.FEASIBLE, cp_model.OPTIMAL):
        raise HTTPException(422, "Constraints conflict. Review required weekly hours, faculty workloads, available periods and shared rooms.")
    fields = list(Candidate.model_fields)
    return {"status": solver.StatusName(status), "entries": [dict(zip(fields, key)) for key, var in assignments.items() if solver.Value(var)]}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("TIMETABLE_ENGINE_PORT", "8002")))
