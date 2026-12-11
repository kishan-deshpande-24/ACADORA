import os
from pathlib import Path
import joblib
import numpy as np
import pandas as pd
from dotenv import load_dotenv
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, precision_score, recall_score, roc_auc_score
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split

load_dotenv()
FEATURES = ["attendance", "internal_marks", "assignment_score", "previous_result"]

def train():
    source = os.getenv("DATASET_PATH")
    if source:
        frame = pd.read_csv(source)[FEATURES + ["needs_support"]].dropna()
    else:
        rng = np.random.default_rng(19)
        inputs = rng.uniform(30, 100, (1400, len(FEATURES)))
        score = (inputs @ np.array([0.35, 0.30, 0.15, 0.20])) + rng.normal(0, 8, len(inputs))
        frame = pd.DataFrame(inputs, columns=FEATURES).assign(needs_support=(score < 59).astype(int))
    if not frame[FEATURES].apply(lambda column: column.between(0, 100)).all().all():
        raise ValueError("All features must be between 0 and 100.")
    if set(frame.needs_support) != {0, 1} or frame.needs_support.value_counts().min() < 20:
        raise ValueError("At least 20 labeled records per outcome are required.")
    x_train, x_test, y_train, y_test = train_test_split(frame[FEATURES], frame.needs_support, stratify=frame.needs_support, test_size=.25, random_state=19)
    candidates = {
        "Random Forest": RandomForestClassifier(n_estimators=180, min_samples_leaf=6, class_weight="balanced", random_state=19),
        "Gradient Boosting": GradientBoostingClassifier(max_depth=2, random_state=19),
    }
    folds = StratifiedKFold(n_splits=4, shuffle=True, random_state=19)
    comparison = {name: float(cross_val_score(estimator, x_train, y_train, cv=folds, scoring="roc_auc").mean()) for name, estimator in candidates.items()}
    name = max(comparison, key=comparison.get)
    model = CalibratedClassifierCV(candidates[name], cv=folds).fit(x_train, y_train)
    predictions, probabilities = model.predict(x_test), model.predict_proba(x_test)[:, 1]
    metrics = {"accuracy": accuracy_score(y_test, predictions), "precision": precision_score(y_test, predictions, zero_division=0), "recall": recall_score(y_test, predictions), "f1": f1_score(y_test, predictions), "roc_auc": roc_auc_score(y_test, probabilities), "confusion_matrix": confusion_matrix(y_test, predictions).tolist()}
    path = Path(os.getenv("MODEL_PATH", "models/performance.joblib"))
    path.parent.mkdir(parents=True, exist_ok=True)
    info = {"name": name, "version": "1", "synthetic": not bool(source), "training_rows": len(x_train), "test_rows": len(x_test), "cross_validation_auc": comparison, "metrics": metrics}
    joblib.dump({"model": model, "info": info, "baseline": x_train.median().to_dict()}, path)
    print(info)

if __name__ == "__main__":
    train()
