import os
from functools import lru_cache
from pathlib import Path
import joblib
import pandas as pd
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from train import FEATURES

load_dotenv()
app = FastAPI(title="ACADORA academic support model")

class Features(BaseModel):
    attendance: float = Field(ge=0, le=100)
    internal_marks: float = Field(ge=0, le=100)
    assignment_score: float = Field(ge=0, le=100)
    previous_result: float = Field(ge=0, le=100)

class Batch(BaseModel):
    records: list[Features] = Field(min_length=1, max_length=100)

@lru_cache(maxsize=1)
def load(path, revision):
    return joblib.load(path)

def bundle():
    path = Path(os.getenv("MODEL_PATH", "models/performance.joblib"))
    if not path.is_file():
        raise HTTPException(503, "Train a model before requesting predictions.")
    return load(path, path.stat().st_mtime_ns)

@app.get("/api/v1/health")
def health():
    return {"status": "ok", "model_ready": Path(os.getenv("MODEL_PATH", "models/performance.joblib")).is_file()}

@app.get("/api/v1/model-info")
def info():
    return bundle()["info"]

def evaluate(features):
    data = bundle()
    original = features.model_dump()
    probes = [original, *[{**original, name: max(original[name], data["baseline"][name])} for name in FEATURES]]
    scores = data["model"].predict_proba(pd.DataFrame(probes, columns=FEATURES))[:, 1]
    probability = float(scores[0])
    factors = sorted([{"feature": name, "estimated_decrease": round(float(probability - score), 4)} for name, score in zip(FEATURES, scores[1:]) if probability - score > .005], key=lambda item: -item["estimated_decrease"])
    return {"risk": "high" if probability >= .65 else "moderate" if probability >= .35 else "low", "probability": round(probability, 4), "factors": factors, "synthetic_model": data["info"]["synthetic"], "model_version": data["info"]["version"]}

@app.post("/api/v1/predict-performance")
def predict(features: Features):
    return evaluate(features)

@app.post("/api/v1/batch-predict")
def batch(payload: Batch):
    return [evaluate(record) for record in payload.records]

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("ML_SERVICE_PORT", "8001")))
