# Architecture

```mermaid
flowchart TB
  W["React workspace"]
  N["Express REST and Socket.IO"]
  D[("MySQL 8")]
  T["Timetable CP-SAT service"]
  M["Academic performance service"]
  W --> N
  N --> D
  N --> T
  N --> M
```

The UI uses TanStack Query for data and mutation invalidation, Zustand for the browser session, React Router for role-aware navigation, and Socket.IO for live notification invalidation. The backend checks the active database account and its scope on protected actions. The Python services receive academic constraints or numeric features without user credentials or names.

## Timetable lifecycle

`draft → review → published → archived`

The solver builds one candidate per eligible faculty, section requirement, valid period, and suitable room. It enforces mutually exclusive faculty, section, and resource occupancy, weekly hours, capacity, availability, break exclusions, and faculty limits. The objective scores repeated subjects on the same weekday, faculty workload balance, avoidable gaps and heavy sequences, seat waste, and preferred periods.

An edit is validated against the full stored timetable. Publication locks the version list, revalidates the selected version, and archives the prior publication. Dates applied to a published or archived weekly version resolve leave-specific coverage without overwriting the base timetable.

## Academic workflows

Leave approval stores matching dated classes with the decision in a transaction. Coverage assignment checks current eligibility, approved leave, availability, teaching conflicts, and weekly load again before writing. Work Done decisions update the stage and approval record in one transaction. Notifications persist per recipient with event keys for deduplication and are pushed to authenticated user rooms after a successful business write.

The model service exposes FastAPI health, model info, single prediction, and batch prediction. The Express API controls who can create student assessments and generate or view predictions.
