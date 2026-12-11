# ACADORA

**Orchestrating smarter academic experiences.** ACADORA is a locally runnable college academic workspace for multi-department scheduling, faculty operations, curriculum tracking, and student support.

## What the application does

- Gives Super Admin, HOD, Year Coordinator, Class Teacher, Faculty, CR, and Student accounts scoped access to academic data and actions.
- Maintains departments, academic years, sections, accounts, classrooms, labs, periods, subjects, faculty eligibility, availability, and syllabus topics in MySQL.
- Builds a shared timetable with OR-Tools CP-SAT, validates manual draft edits, and validates the complete version again before publication. Weekly and dated views and archived comparisons use the same college-branded grid, with weekdays down the left, time slots across the top, subject colors, labeled breaks, and a subject and faculty key. Excel exports include both the grid and a separate Period data tab. Print / PDF uses a landscape page layout.
- Routes leave requests to reviewers, finds affected scheduled classes, checks potential substitutes and their weekly limits, and displays the outcome in the dated timetable.
- Routes period-wise Work Done through CR → Class Teacher → Coordinator → HOD and derives syllabus completion from approved topics.
- Records student academic indicators and calls a separately trained ML service. Results and contributing factors are stored with the assessment.
- Delivers MySQL-backed notifications over Socket.IO and optionally by SMTP. Reports and dashboards query live records.

## Windows quick start

1. Extract the ZIP. Open the inner `acadora` folder in VS Code.
2. Install the prerequisites below and create a local MySQL database and account. If you already use ACADORA, reuse your database and copy your working database connection settings into the new package.
3. Open `backend/.env`. Set `DATABASE_PASSWORD` to your MySQL account password and choose a 10–64 character `DEMO_PASSWORD`. The setup script can generate the JWT secret if the placeholder is present.
4. In PowerShell, from the folder that contains `Setup.ps1`, run the two commands below. Wait for setup to finish before starting the app.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Setup.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Start-ACADORA.ps1
```

5. Open [http://localhost:5173](http://localhost:5173) after the frontend starts. Sign in with `admin@acadora.example` and your seeded demo password. Leave the four service windows open.

Setup installs dependencies, seeds MySQL, and trains the demo model. Run it for a fresh extraction. For daily use, start MySQL and run only the start script. The `.env` files in the ZIP contain local defaults and placeholders. Your existing local secrets belong on your machine.

## Architecture

```mermaid
flowchart LR
    Browser["React workspace"]
    API["Express API and Socket.IO"]
    DB[("MySQL")]
    Solver["Python timetable solver"]
    ML["Python prediction service"]
    Browser <-->|REST and live updates| API
    API <-->|Queries and transactions| DB
    API <-->|Scheduling request| Solver
    API <-->|Prediction request| ML
```

### Timetable publication

```mermaid
sequenceDiagram
    actor Admin
    participant App as Web app
    participant API as Express API
    participant Solver as Timetable solver
    participant DB as MySQL
    Admin->>App: Generate timetable
    App->>API: Request generation
    API->>DB: Read subjects and constraints
    API->>Solver: Solve schedule
    Solver-->>API: Return feasible assignments
    API->>DB: Save draft timetable
    Admin->>App: Review and publish
    App->>API: Publish selected version
    API->>Solver: Validate draft
    API->>DB: Publish version and archive prior version
    API-->>App: Refresh timetable and notifications
```

### Entity relationships

```mermaid
erDiagram
    DEPARTMENTS ||--o{ SECTIONS : contains
    ACADEMIC_YEARS ||--o{ SECTIONS : groups
    SECTIONS o|--o{ USERS : assigns
    SECTIONS ||--o{ REQUIREMENTS : needs
    SUBJECTS ||--o{ REQUIREMENTS : defines
    GENERATIONS ||--o{ ENTRIES : versions
    REQUIREMENTS ||--o{ ENTRIES : schedules
    PERIODS ||--o{ ENTRIES : times
    ROOMS ||--o{ ENTRIES : hosts
    USERS ||--o{ ENTRIES : teaches
    USERS ||--o{ LEAVES : submits
    LEAVES ||--o{ AFFECTED : impacts
    ENTRIES ||--o{ AFFECTED : changes
    ENTRIES ||--o{ ACTIVITIES : records
    ACTIVITIES ||--o{ APPROVALS : receives
    USERS ||--o{ ASSESSMENTS : receives
    ASSESSMENTS ||--o{ PREDICTIONS : produces
    USERS ||--o{ NOTIFICATIONS : receives
```

The full schema is in [backend/database/schema.sql](backend/database/schema.sql). See the [database design notes](docs/database-design.md) for more relationships.

## Manual setup and troubleshooting

## 1. Prerequisites

Install Node.js 22 or newer, Python 3.12, and MySQL Community Server 8. MySQL Workbench is useful for running the SQL below. No containers are required. Run all PowerShell commands from the extracted `acadora` folder unless a step changes folders.

## 2. Create the MySQL database

Start MySQL Server, connect as an administrator in Workbench, and execute this SQL. Replace the placeholder with a local password. For an existing installation, choose an unused database and account name, then match them in the backend configuration.

```sql
CREATE DATABASE acadora CHARACTER SET utf8mb4;
CREATE USER 'acadora'@'localhost' IDENTIFIED BY 'replace-with-a-local-password';
GRANT ALL PRIVILEGES ON acadora.* TO 'acadora'@'localhost';
```

## 3. Install and configure

```powershell
npm.cmd ci
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r ml-service/requirements.txt -r timetable-engine/requirements.txt

foreach ($service in @('backend', 'frontend', 'ml-service', 'timetable-engine')) {
    if (-not (Test-Path "$service/.env")) { Copy-Item "$service/.env.example" "$service/.env" }
}

node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

In `backend/.env`, set `DATABASE_PASSWORD` to the MySQL account password, `JWT_ACCESS_SECRET` to the generated value, and `DEMO_PASSWORD` to a local demo password of 10–64 characters. Example configuration files are supplied for all four services. Leave SMTP fields blank for in-app notifications only.

On Linux/macOS, use `python3.12 -m venv .venv`, `.venv/bin/python` in place of the Windows interpreter path, copy a missing `.env` from its sample with `cp`, and use `npm` in place of `npm.cmd`.

## 4. Apply the schema and load demo records

```powershell
npm.cmd run seed -w backend
```

The seed command applies `backend/database/schema.sql` before creating fictional accounts and academic records. To apply only the initial schema, run `npm.cmd run seed -w backend -- --schema-only`. Seeding is intended for a local demo database. Existing account passwords are preserved on repeat runs.

## 5. Start the four services

Open four VS Code terminals. Each terminal starts in the project folder.

| Terminal | Commands | Local endpoint |
| --- | --- | --- |
| ML | `cd ml-service`, then `..\.venv\Scripts\python.exe train.py` and `..\.venv\Scripts\python.exe main.py` | `http://127.0.0.1:8001/api/v1/health` |
| Solver | `cd timetable-engine`, then `..\.venv\Scripts\python.exe main.py` | `http://127.0.0.1:8002/health` |
| Backend | `npm.cmd run dev -w backend` | `http://localhost:4000/api/health` |
| Frontend | `npm.cmd run dev -w frontend` | `http://localhost:5173` |

Open **http://localhost:5173**. Keep all four terminals running. On Linux/macOS, Python service commands use `../.venv/bin/python` after changing directories.

## Demo sign-in

Use the `DEMO_PASSWORD` you set in the backend environment for each fictional account.

| Role | Email |
| --- | --- |
| Super Admin | admin@acadora.example |
| Head of Department | hod@acadora.example |
| Year Coordinator | coordinator@acadora.example |
| Class Teacher | teacher@acadora.example |
| Faculty | faculty@acadora.example |
| Faculty (eligible substitute) | cover@acadora.example |
| Class Representative | cr@acadora.example |
| Student | student@acadora.example |

## Demonstration sequence

1. Sign in as Super Admin. Open **Timetable**, select **Generate timetable**, **Submit for review**, and then **Validate & publish**. Open the weekly view and export it to Excel.
2. In a separate browser profile, sign in as Faculty. Find one of that faculty member's periods on a Monday–Friday date. Submit leave for that date.
3. As HOD, approve the leave. In **Substitutions**, choose an eligible faculty member for an affected class. Check the student's **Notifications** and the dated timetable.
4. As the assigned substitute, open **Work Done**, choose the date, period, and syllabus topic, and submit. Approve the same submission as CR, Class Teacher, Year Coordinator, and HOD. The approved topic contributes to **Syllabus progress**.
5. As Class Teacher, open **Performance**, add an assessment for the demo student, then select **Predict**. Open **Factors** to see the result. The student can view their own assessment and prediction.

## Model training and data

Training with `DATASET_PATH` empty generates a reproducible synthetic dataset. The script compares Random Forest and Gradient Boosting by stratified cross-validation, calibrates the selected model on the training split, and measures performance on held-out records. Model Info reports measured results. The probability-change factors are comparisons against training medians.

For a real dataset, copy `ml-service/datasets/assessment-template.csv`, add one row per student for a defined assessment snapshot, and set `DATASET_PATH` in `ml-service/.env`. Input columns are percentages from 0 to 100. `needs_support` is a binary outcome measured after the input snapshot. Use an institutional definition and prevent repeated-student or future-information leakage when preparing the CSV. Run `train.py` again. The model is saved to `MODEL_PATH`. Load only artifacts produced by your own training pipeline.

## Testing

```powershell
npm run build
$env:DEMO_PASSWORD = "use-your-seeded-demo-password"
node tests/smoke.mjs
```

Run the smoke test with all services active and a freshly seeded disposable database. It creates additional academic records and publishes a test timetable. Use a fresh database for each run. It exercises MySQL, all role logins, authorization, timetable edits/publication, reporting exports, Socket.IO, substitute allocation, activity approvals, progress, and ML predictions.

On a Bash environment with Python dependencies active, `bash tests/python-services.sh` runs isolated HTTP checks for both Python services, including infeasible timetables and invalid model inputs.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Backend exits immediately | Start MySQL, check backend environment values, then run the schema setup. |
| Frontend cannot reach API | Check port 4000, the frontend API URL, and the exact `FRONTEND_URL` origin. |
| Timetable generation cannot find a solution | Check weekly hours, active faculty eligibility, specialization, workload, availability, room capacity, and breaks. |
| Predictions return unavailable | Train the model, check `MODEL_PATH`, and start the ML service from its own folder. |
| Password reset says email unavailable | Configure SMTP and `SMTP_FROM` in the backend environment. |
| A demo account rejects the new demo password | Use the password from the first seed or set a password for that account through an authorized Super Admin session. |

## Deployment notes

The local setup binds backend and Python services to loopback. For server deployment, run `npm run build`, serve `frontend/dist` with a SPA fallback, and use a TLS reverse proxy for the Express REST and Socket.IO routes. Start the compiled backend via `npm run start -w backend`. Configure frontend API/socket URLs before building and set `FRONTEND_URL` to the deployed origin. Keep MySQL and the Python service ports private, manage secrets through environment variables, back up MySQL, and create real accounts before connecting institutional data.

For SMTP, configure host, port, sender, and authentication if the provider requires it. Password reset uses short-lived one-use tokens. The local build uses a two-hour access token and requires sign-in again after expiration.

## Architecture and scope

- [Architecture](docs/architecture.md)
- [Database design and ER diagram](docs/database-design.md)
- [API documentation](docs/api-documentation.md)

This implementation uses custom Tailwind components and consolidated role-scoped workspaces. Timetable publication covers all active requirements in one weekly version; term rollover, future-dated version activation, and automatic transfer of existing leave overrides between versions are separate workflows. Practical hours are individual periods. The four-stage approval order is fixed, and dated substitutions support faculty changes and cancellation. Room and period changes are validated through a draft timetable version. The Excel export uses server-generated workbooks and PDF uses the browser's print dialog.

The model demo has been evaluated on synthetic data only. Before institutional use, validate the model with local historical records and appropriate temporal or grouped evaluation. Student support predictions are informational. Real SMTP delivery requires configured credentials and has not been tested against an external provider. This local demonstration still needs deployment-specific security, reliability, and institutional acceptance testing before production use.
