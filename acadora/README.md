# ACADORA

**Orchestrating smarter academic experiences.** ACADORA is a locally runnable college academic workspace for multi-department scheduling, faculty operations, curriculum tracking, and student support. It runs entirely on your machine — React frontend, Express API with Socket.IO, MySQL database, and two Python services (timetable solver + ML prediction).

---

## 1. Portal overview — how it works

ACADORA is a role-based portal. Every user signs in with an email and demo password, then sees only the pages and actions their role is allowed to use. The portal connects four runtime services:

```
┌─────────────┐      REST + Socket.IO      ┌──────────────────┐
│   Browser   │ ◄─────────────────────────► │  Express API     │
│  (React)    │      port 5173             │  (port 4000)     │
└─────────────┘                             └────────┬─────────┘
                                                     │ MySQL
                                                     ▼
                                               ┌─────────────┐
                                               │  MySQL DB   │
                                               │ (port 3306) │
                                               └──────┬──────┘
                                                      │ HTTP calls
                                              ┌───────┴───────┐
                                              │ Timetable     │◄── CP-SAT solver
                                              │ Solver        │    port 8002
                                              │ (Python)      │
                                              └───────┬───────┘
                                                      │ HTTP calls
                                              ┌───────┴───────┐
                                              │   ML Service  │── prediction model
                                              │  (Python)     │    port 8001
                                              └───────────────┘
```

The backend (`server.ts`) is a single Express app that:
- Authenticates users via JWT (2-hour access token, HttpOnly-style session in `sessionStorage`)
- Serves REST APIs under `/api`
- Runs a Socket.IO server that pushes live notifications to the signed-in user
- Validates all input with Zod schemas and enforces role-based access with the `allow()` guard

---

## 2. Role matrix

| Role | Can do | Cannot do |
|------|--------|-----------|
| **Super Admin** | Everything — users, departments, subjects, timetable generation/publish, reports, audit log | — |
| **HOD** | Manage faculty, subjects, requirements, syllabus, eligibility, availability in own department | Cross-department records |
| **Year Coordinator** | Manage sections, view students in assigned year/semester | Other coordinators' sections |
| **Class Teacher** | View students in assigned section, review Work Done | Timetable generation |
| **Faculty** | Request leave, set availability, record Work Done, view own timetable | Approve others' work |
| **CR (Class Rep)** | Review Work Done for own section | Admin pages |
| **Student** | View own timetable, subjects, performance, notifications | Create or modify records |

---

## 3. Complete ER diagram

```mermaid
erDiagram
    DEPARTMENTS ||--o{ SECTIONS : contains
    DEPARTMENTS ||--o{ USERS : employs
    DEPARTMENTS ||--o{ SUBJECTS : owns
    DEPARTMENTS ||--o{ SUBJECTS : handles
    ACADEMIC_YEARS ||--o{ SECTIONS : groups
    SECTIONS o|--o{ USERS : assigns
    SECTIONS ||--o{ REQUIREMENTS : needs
    SECTIONS ||--o{ ENTRIES : hosts
    SUBJECTS ||--o{ REQUIREMENTS : defines
    SUBJECTS ||--o{ SYLLABUS : topics
    SUBJECTS ||--o{ ELIGIBILITY : requires
    ROOMS ||--o{ ENTRIES : hosts
    PERIODS ||--o{ ENTRIES : times
    PERIODS ||--o{ AVAILABILITY : slots
    PERIODS ||--o{ ROOM_AVAILABILITY : slots
    USERS ||--o{ ENTRIES : teaches
    USERS ||--o{ LEAVES : submits
    USERS ||--o{ AFFECTED : substitutes
    USERS ||--o{ ASSESSMENTS : receives
    USERS ||--o{ NOTIFICATIONS : receives
    USERS ||--o{ APPROVALS : reviews
    USERS ||--o{ AUDIT_LOGS : performs
    GENERATIONS ||--o{ ENTRIES : versions
    REQUIREMENTS ||--o{ ENTRIES : schedules
    ENTRIES ||--o{ AFFECTED : changes
    ENTRIES ||--o{ ACTIVITIES : records
    ACTIVITIES ||--o{ APPROVALS : receives
    ASSESSMENTS ||--o{ PREDICTIONS : produces
    LEAVES ||--o{ AFFECTED : impacts
```

### Table reference

| Table | Purpose |
|-------|---------|
| `departments` | College departments (code, name, active) |
| `academic_years` | Academic year names |
| `sections` | Class sections (department + year + semester + name + size) |
| `users` | All portal accounts (7 roles, department/section assignment, workload limit) |
| `subjects` | Subjects (code, name, owning dept, handling dept, specialization) |
| `eligibility` | Which faculty can teach which subject |
| `requirements` | Weekly theory/practical hours per subject per section |
| `rooms` | Classrooms and labs (name, capacity, type) |
| `periods` | Weekly time slots (day, start, end, break flag) |
| `availability` | Faculty availability per period |
| `room_availability` | Room blocked periods |
| `generations` | Timetable versions (draft → review → published → archived) |
| `entries` | Scheduled class periods in a generation |
| `leaves` | Faculty leave requests |
| `affected` | Classes impacted by a leave + substitute assignment |
| `syllabus` | Topics per subject |
| `activities` | Period-wise Work Done records |
| `approvals` | Approval history for activities |
| `notifications` | Socket.IO + email notifications |
| `announcements` | Department/admin notices |
| `assessments` | Student academic indicators |
| `predictions` | ML model results per assessment |
| `audit_logs` | Change history |
| `password_resets` | Password reset tokens |

---

## 4. Portal workflows — end-to-end

### 4.1 Authentication flow

```mermaid
sequenceDiagram
    participant U as User
    participant F as Frontend (React)
    participant B as Backend (Express)
    participant DB as MySQL

    U->>F: Enter email + password
    F->>B: POST /api/auth/login
    B->>DB: Lookup user by email, check active
    DB-->>B: User record + password hash
    B->>B: bcrypt.compare(password, hash)
    B->>B: jwt.sign(subject=userId, expiresIn=2h)
    B-->>F: { token, user }
    F->>F: Store token in sessionStorage
    F->>B: GET /api/auth/me (Bearer token)
    B->>DB: SELECT user WHERE id=? AND active=TRUE
    DB-->>B: User profile
    B-->>F: { id, name, email, role, ... }
    F->>F: Render role-scoped workspace sidebar
```

Sign-in is at `http://localhost:5173/login`. Password reset (`/forgot`, `/reset`) requires SMTP to be configured; otherwise it returns "email unavailable."

---

### 4.2 Timetable generation & publication flow (Super Admin only)

```mermaid
flowchart TD
    A[Admin opens Timetable page] --> B[Click "Generate timetable"]
    B --> C[POST /timetable/generate]
    C --> D[Backend reads requirements, eligibility, availability, rooms, periods]
    D --> E[POST to Timetable Solver (Python, port 8002) /solve]
    E --> F[OR-Tools CP-SAT finds feasible assignments]
    F --> G[Solver returns entries + status]
    G --> H[Insert generation as 'draft', insert entries]
    H --> I[Draft timetable displayed in weekly grid]
    I --> J[Admin edits any period (faculty/period/room)]
    J --> K[PATCH /timetable/entry/:id — re-validates with solver]
    K --> L[Admin clicks "Submit for review"]
    L --> M[PATCH /timetable/versions/:id/review — status: draft→review]
    M --> N[Admin clicks "Validate & publish"]
    N --> O[POST /timetable/versions/:id/publish]
    O --> P[Solver validates the draft one more time]
    P --> Q[Archive prior published version, set status=published]
    Q --> R[Notify all affected sections + faculty via Socket.IO]
    R --> S[Timetable visible to all roles in weekly/daily views]
    S --> T[Export to Excel or Print/PDF]
```

Key rules:
- Only draft versions can be edited (`PATCH /timetable/entry/:id`)
- Publish validates the schedule through the solver again before committing
- Publishing archives the previous published version automatically
- Each section/faculty/room can have at most one entry per period per generation

---

### 4.3 Leave management flow

```mermaid
flowchart TD
    A[Faculty opens Leave requests] --> B[Click "Request leave"]
    B --> C[Select type: Personal / Medical / Official]
    C --> D[Select date range (max 31 days)]
    D --> E[Optionally attach supporting PDF]
    E --> F[POST /leaves]
    F --> G[Leave inserted with status = 'approved' (auto-approved)]
    G --> H[Notification sent to faculty: "Your leave is approved"]
    H --> I[If overlap with published timetable → affected rows created]
    I --> J[Substitutions page shows affected classes]
    J --> K[HOD/Admin/Coordinator assigns a substitute faculty]
    K --> L[PATCH /substitutes/:id — set substitute_id]
    L --> M[Notify section + absent faculty + substitute]
    M --> N[Dated timetable shows substitute coverage]
    
    style F fill:#e1f5e1,stroke:#2e7d32
    style G fill:#e1f5e1,stroke:#2e7d32
```

Leave requests are **auto-approved** on creation — no HOD review step remains. The decision endpoint (`POST /leaves/:id/decision`) is now read-only for all roles.

---

### 4.4 Substitution / coverage flow

```mermaid
sequenceDiagram
    participant F as Faculty (absent)
    participant H as HOD / Admin / Coordinator
    participant S as Substitute Faculty
    participant B as Backend
    participant DB as MySQL

    F->>B: Submit leave (approved)
    B->>DB: Create affected rows for each scheduled class on leave dates
    H->>B: GET /substitutes — view pending affected classes
    H->>B: Check eligible faculty (subject match, specialization, availability, workload, no approved leave)
    H->>B: PATCH /substitutes/:id { substitute_id, cancelled }
    B->>DB: UPDATE affected SET substitute_id=?, cancelled=?
    B->>B: INSERT INTO audit_logs ('substitution updated')
    B->>S: Socket.IO notification — "You are assigned as substitute"
    B->>F: Socket.IO notification — "Substitute assigned for your class"
    B->>Section: Socket.IO notification — coverage update
```

Substitutions are editable by **all roles** (not just HOD/Admin/Coordinator).

---

### 4.5 Work Done / Activities flow

```mermaid
flowchart TD
    A[Faculty opens Work Done] --> B[Select date]
    B --> C[View assigned periods for that date from timetable]
    C --> D[Select a period + syllabus topic]
    D --> E[Enter teaching method + assignment + remarks]
    E --> F[POST /activities]
    F --> G[Activity inserted with stage = 'approved' (auto-approved)]
    G --> H[Notification to faculty: "Your Work Done is approved"]
    H --> I[Activity visible in Work Done table with stage='approved']
    I --> J[CR/Teacher/Coordinator/HOD can view details + approval history]
    J --> K[Progress page counts approved topics toward syllabus completion]
    
    style F fill:#e1f5e1,stroke:#2e7d32
    style G fill:#e1f5e1,stroke:#2e7d32
```

Work Done activities are **auto-approved** on creation — the CR → Teacher → Coordinator → HOD approval chain has been removed. The decision endpoint (`POST /activities/:id/decision`) is now read-only for all roles. Syllabus progress counts any activity with `stage='approved'`.

---

### 4.6 Syllabus progress flow

```mermaid
flowchart TD
    A[Faculty records Work Done for a topic] --> B[Activity stage = 'approved']
    B --> C[Progress query: activities JOIN entries ON stage='approved']
    C --> D[Count distinct approved topics per subject per section]
    D --> E[Display completion percentage: completed / total topics]
    E --> F[Student/CR/Teacher view Subjects page — each topic shows Approved/Pending badge]
```

---

### 4.7 Performance / ML prediction flow

```mermaid
sequenceDiagram
    participant CT as Class Teacher / Admin / HOD / Coordinator
    participant F as Frontend
    participant B as Backend (Express)
    participant M as ML Service (Python, port 8001)
    participant DB as MySQL

    CT->>F: Open Performance page
    F->>B: GET /performance — list assessments
    B->>DB: SELECT assessments with student info
    DB-->>B: Assessment records
    B-->>F: Assessment data
    CT->>F: Click "Add assessment" — enter attendance, internal marks, assignment score, previous result
    F->>B: POST /performance
    B->>DB: INSERT INTO assessments
    B-->>F: Assessment created
    CT->>F: Click "Predict"
    F->>B: POST /performance/:id/predict
    B->>DB: Fetch assessment metrics
    B->>M: POST /api/v1/predict-performance {attendance, internal_marks, assignment_score, previous_result}
    M->>M: Load trained model (performance.joblib)
    M->>M: Compute risk (low/moderate/high) + probability + factors
    M-->>B: Prediction result
    B->>DB: INSERT INTO predictions (result JSON)
    B-->>F: { id, risk, probability, factors }
    F->>F: Show support insights + contributing indicators
    CT->>F: Click "Factors" — view feature impact
    DB-->>B: Student can view own assessment + prediction
```

The ML service trains on synthetic data by default (`DATASET_PATH` empty). The model is saved to `ml-service/models/performance.joblib`.

---

### 4.8 Reports flow

```mermaid
flowchart TD
    A[Leader opens Reports] --> B[Select filters: department, year, semester, section, faculty, date range]
    B --> C[GET /reports]
    C --> D[Backend runs 4 aggregate queries:]
    D --> D1[Room utilization — booked vs available periods]
    D --> D2[Academic activity — activity counts by stage]
    D --> D3[Faculty leave — leave counts by status]
    D --> D4[Student counts — students per section]
    D1 --> E[Return JSON or export to Excel]
    D2 --> E
    D3 --> E
    D4 --> E
    E --> F[Download acadora-academic-report.xlsx with 4 sheets]
```

---

### 4.9 Catalog management flow

```mermaid
flowchart TD
    A[Admin/HOD opens Catalog section] --> B[Choose resource: Departments, Academic Years, Sections, Subjects, Rooms, Periods, Requirements, Syllabus, Users, Eligibility, Availability, Room Availability]
    B --> C[View table of records with search/filter]
    C --> D[Click "Add record" or "Edit record"]
    D --> E[Form validation — Zod schema per resource]
    E --> F[POST/PUT /catalog/:resource]
    F --> G[Role scope check — HOD limited to own department]
    G --> H[INSERT/UPDATE record + audit_log entry]
    H --> I[Table refreshes with new data]
```

Catalog access by role:
- **Admin**: All resources
- **HOD**: subjects, requirements, syllabus, users (faculty only), eligibility, availability — limited to own department
- **Coordinator**: sections only
- **Faculty**: availability (own record only)

---

### 4.10 Notification flow

```mermaid
sequenceDiagram
    participant B as Backend event
    participant DB as MySQL notifications table
    participant S as Socket.IO
    participant F as Frontend
    participant E as Email (SMTP, optional)

    B->>DB: INSERT INTO notifications (user_id, category, event_key, message)
    B->>S: events.emit('notification', userId)
    S->>F: socket.emit('notification') — real-time badge update
    alt SMTP configured
        B->>E: sendMail(user.email, category, message)
    else SMTP not configured
        B-->>F: In-app notification only
    end
    F->>B: POST /notifications/:id/read — mark as read
    B->>DB: UPDATE notifications SET read_at=NOW()
```

Notifications are triggered for: timetable publish, leave decisions, substitution changes, Work Done stage changes, announcements, ML high-risk predictions.

---

## 5. Frontend page reference

| Path | Icon | Roles | Purpose |
|------|------|-------|---------|
| `/` | LayoutDashboard | All | Overview dashboard — stats, weekly activity chart, announcements, scheduled classes, department staffing |
| `/timetable` | CalendarDays | All | Weekly/daily timetable grid, generate/publish/edit, Excel export, print/PDF, version comparison |
| `/workload` | Users | Admin, HOD, Coordinator, Faculty | Faculty teaching load vs limit per timetable version |
| `/leaves` | Clock3 | Admin, HOD, Coordinator, Faculty | Leave requests, cancel own pending requests, view decisions |
| `/substitutes` | Workflow | All | Affected classes from leaves, assign/cancel substitutes |
| `/work-done` | ClipboardCheck | Admin, HOD, Coordinator, Teacher, Faculty, CR | Record period-wise teaching, view approval history |
| `/progress` | BookOpen | All | Syllabus completion percentage per subject/section |
| `/subjects` | BookOpen | Student, CR, Faculty, Teacher | Subject list with syllabus topics and approval status |
| `/performance` | ChartNoAxesCombined | Admin, HOD, Coordinator, Teacher, Student | Assessments, ML predictions, support factors |
| `/announcements` | Megaphone | All | Department and admin announcements |
| `/reports` | Activity | Admin, HOD, Coordinator, Teacher | Aggregate reports, Excel export |
| `/audit` | Shield | Admin | Full audit log of all changes |
| `/notifications` | Bell | All | Real-time notifications, mark as read |
| `/profile` | UserRound | All | Edit display name |
| `/settings` | Settings2 | All | Email delivery status, session duration |
| `/catalog/:resource` | Building2 | Role-scoped | CRUD for departments, years, sections, subjects, rooms, periods, requirements, syllabus, users, eligibility, availability |

---

## 6. Backend API reference

### Authentication
| Method | Endpoint | Description | Roles |
|--------|----------|-------------|-------|
| POST | `/api/auth/login` | Sign in, returns JWT token | Public |
| POST | `/api/auth/forgot` | Request password reset email | Public (SMTP required) |
| POST | `/api/auth/reset` | Reset password with token | Public |
| GET | `/api/auth/me` | Get current user profile | Authenticated |
| PATCH | `/api/auth/me` | Update display name | Authenticated |

### Catalog (`/api/catalog`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/catalog/users` | List users in scope |
| POST | `/catalog/users` | Create user |
| PUT | `/catalog/users/:id` | Update user |
| GET | `/catalog/:resource` | List any catalog resource |
| POST | `/catalog/:resource` | Create catalog record |
| PUT | `/catalog/:resource/:id` | Update catalog record |
| DELETE | `/catalog/eligibility/:subject/:faculty` | Remove faculty eligibility |

### Timetable (`/api/timetable`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/timetable/versions` | List timetable generations |
| POST | `/timetable/generate` | Generate timetable via CP-SAT solver |
| PATCH | `/timetable/entry/:id` | Edit a scheduled period (draft only) |
| POST | `/timetable/versions/:id/review` | Submit draft for review |
| POST | `/timetable/versions/:id/publish` | Validate & publish |
| POST | `/timetable/versions/:id/return` | Return to draft |
| GET | `/timetable` | Query timetable entries (filters, daily/weekly, export) |
| GET | `/workloads` | Faculty workload per version |

### Academic (`/api`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/leaves` | List leave requests |
| POST | `/leaves` | Request leave (auto-approved) |
| POST | `/leaves/:id/cancel` | Cancel own pending leave |
| POST | `/leaves/:id/decision` | Read-only: get leave status |
| GET | `/substitutes` | List affected classes + substitutes |
| PATCH | `/substitutes/:id` | Assign/cancel substitute |
| GET | `/activities` | List Work Done activities |
| POST | `/activities` | Record Work Done (auto-approved) |
| POST | `/activities/:id/decision` | Read-only: get activity stage |
| GET | `/progress` | Syllabus completion |
| GET | `/curriculum` | Subjects with syllabus topics |
| GET | `/announcements` | List announcements |
| POST | `/announcements` | Create announcement (Admin/HOD) |
| GET | `/performance` | List assessments |
| POST | `/performance` | Add assessment |
| POST | `/performance/:id/predict` | Run ML prediction |
| GET | `/model-info` | ML model metadata |

### System
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | Health check (DB connection) |
| GET | `/api/settings` | Email/session settings |
| GET | `/api/notifications` | User notifications |
| POST | `/api/notifications/read-all` | Mark all read |
| POST | `/api/notifications/:id/read` | Mark one read |
| GET | `/api/audit` | Audit log (Admin only) |

---

## 7. Windows quick start

### Prerequisites
- **Node.js 22+** (confirmed: v22.19.0)
- **Python 3.12** (confirmed: via `py -3.12`)
- **MySQL Community Server 8+** (confirmed: MySQL 9.7 service running)
- PowerShell (Windows)

### Step 1 — Configure the backend environment

Edit `backend/.env` (already pre-configured for this setup):

```
PORT=4000
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
DATABASE_HOST=127.0.0.1
DATABASE_PORT=3306
DATABASE_USER=acadora
DATABASE_PASSWORD=acadora123
DATABASE_NAME=acadora
JWT_ACCESS_SECRET=647ad98cd40860d3041cf91e991cfce0eb2207039c723b40b2a3159dc7404668
ML_SERVICE_URL=http://127.0.0.1:8001
TIMETABLE_ENGINE_URL=http://127.0.0.1:8002
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=
DEMO_PASSWORD=DemoPass1234
```

The MySQL database `acadora` and user `acadora` (password `acadora123`) have been created. The `DEMO_PASSWORD` is `DemoPass1234`.

### Step 2 — Run setup (one time)

From the `acadora` folder in PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Setup.ps1
```

Setup:
1. Copies `.env.example` → `.env` for all four services
2. Generates a JWT secret if the placeholder is present
3. Runs `npm ci` (installs Node dependencies)
4. Creates Python virtual environment `.venv`
5. Installs Python packages for `ml-service` and `timetable-engine`
6. Seeds MySQL with schema + demo data
7. Trains the ML model (synthetic dataset)

### Step 3 — Start all four services

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Start-ACADORA.ps1
```

This opens four PowerShell windows:
| Window | Service | Command | Endpoint |
|--------|---------|---------|----------|
| 1 | ML service | `.\.venv\Scripts\python.exe main.py` (in `ml-service/`) | `http://127.0.0.1:8001/api/v1/health` |
| 2 | Timetable engine | `.\.venv\Scripts\python.exe main.py` (in `timetable-engine/`) | `http://127.0.0.1:8002/health` |
| 3 | Backend | `npm.cmd run dev -w backend` | `http://localhost:4000/api/health` |
| 4 | Frontend | `npm.cmd run dev -w frontend -- --strictPort` | `http://localhost:5173` |

### Step 4 — Open the portal

Open **http://localhost:5173** in your browser.

Keep all four service windows open. Close them to stop ACADORA.

---

## 8. Demo sign-in credentials

Use `DEMO_PASSWORD=DemoPass1234` for every account:

| Role | Email | What they can do |
|------|-------|------------------|
| Super Admin | `admin@acadora.example` | Full access — generate/publish timetables, manage all catalog data, reports, audit |
| Head of Department | `hod@acadora.example` | Manage faculty/subjects/syllabus in own department, review leaves |
| Year Coordinator | `coordinator@acadora.example` | Manage sections, view assigned students |
| Class Teacher | `teacher@acadora.example` | Review Work Done for assigned section, view students |
| Faculty | `faculty@acadora.example` | Request leave, record Work Done, set availability |
| Faculty (substitute) | `cover@acadora.example` | Same as faculty, appears in substitute eligibility |
| Class Representative | `cr@acadora.example` | Review Work Done for own section |
| Student | `student@acadora.example` | View own timetable, subjects, performance, notifications |

---

## 9. Project file structure

```
acadora/
├── backend/                    # Express API + Socket.IO (port 4000)
│   ├── .env                    # DB credentials, JWT secret, service URLs, demo password
│   ├── package.json
│   ├── tsconfig.json
│   ├── database/
│   │   └── schema.sql          # MySQL schema (24 tables)
│   └── src/
│       ├── academic.ts         # Leaves, activities, substitutions, progress, curriculum, performance
│       ├── auth.ts             # JWT auth, role guards, scope filters
│       ├── catalog.ts          # CRUD for departments, users, subjects, eligibility, availability, etc.
│       ├── db.ts               # MySQL pool, rows/write/transaction helpers, config validation
│       ├── notifications.ts    # Socket.IO events + SMTP email, notification broadcast
│       ├── reports.ts          # Aggregate reports + Excel export
│       ├── seed.ts             # Seed demo data into MySQL
│       ├── server.ts           # Express app entry, all routes, error handling
│       ├── timetable-sheet.ts  # Timetable grid model + Excel workbook generation
│       └── timetable.ts        # Timetable versions, generate, edit, publish, dashboard, solver client
├── frontend/                   # React + Vite (port 5173)
│   ├── .env                    # VITE_API_BASE_URL, VITE_SOCKET_URL
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── index.html
│   ├── public/
│   │   ├── favicon.svg
│   │   └── college-logo.jpeg
│   └── src/
│       ├── api.ts              # Axios client, Zustand session store, React Query hooks
│       ├── catalog.tsx         # Generic catalog CRUD UI for all resources
│       ├── main.tsx            # App entry, router, role-based navigation, Socket.IO connection
│       ├── reports.tsx         # Reports page (not imported in main, available)
│       ├── schedule.tsx        # Timetable weekly/daily view, generate, publish, edit
│       ├── style.css           # Tailwind-based custom styles
│       ├── timetable-sheet.tsx # Timetable grid rendering component
│       ├── ui.tsx              # Shared UI components (Table, Form, Modal, Badge, etc.)
│       └── workflows.tsx       # Leaves, Coverage, Activities, Progress, Workloads, Announcements, Notifications, Performance, Audit, Profile, Settings, Curriculum
├── ml-service/                 # Python ML prediction (port 8001)
│   ├── .env
│   ├── main.py                 # FastAPI server — /predict-performance, /model-info, /health
│   ├── train.py                # Trains Random Forest / Gradient Boosting on synthetic data
│   ├── requirements.txt
│   ├── datasets/
│   │   └── assessment-template.csv
│   └── models/
│       └── performance.joblib  # Trained model artifact
├── timetable-engine/           # Python CP-SAT solver (port 8002)
│   ├── .env
│   ├── main.py                 # FastAPI server — /solve, /health
│   ├── requirements.txt
│   └── README.md
├── .gitignore
├── package.json                # Workspace root (frontend + backend)
├── package-lock.json
├── README.md
├── Setup.ps1                   # One-time setup: deps, seed, train
└── Start-ACADORA.ps1           # Launch all 4 services in separate PowerShell windows
```

---

## 10. Approval behavior (current)

All approval gates have been removed for direct portal access:

| Feature | Before | After |
|---------|--------|-------|
| Leave requests | Status `pending`, needs HOD approval | Auto-`approved` on creation |
| Leave decision endpoint | HOD/Admin only, changes status | Read-only for all roles |
| Work Done activities | Stage `cr`, needs CR→Teacher→Coordinator→HOD chain | Auto-`approved` on creation |
| Activity decision endpoint | Multi-stage approval, role-gated | Read-only for all roles |
| Substitutions | Admin/HOD/Coordinator only | Editable by all roles |

This means any signed-in user can open the portal and immediately use their role's features without waiting for approvals.

---

## 11. Troubleshooting

| Symptom | Check |
|---------|-------|
| Backend exits immediately | MySQL must be running. Check `backend/.env` database values. Run `Setup.ps1` to seed schema. |
| Frontend cannot reach API | Confirm backend is on port 4000. Check `frontend/.env` `VITE_API_BASE_URL=http://localhost:4000/api` and `VITE_SOCKET_URL=http://localhost:4000`. |
| Timetable generation fails / no solution | Verify weekly hours, faculty eligibility, specialization, workload limits, availability, room capacity, and breaks in catalog. |
| Predictions unavailable | Train the model (`Setup.ps1` runs `train.py`), check `ml-service/models/performance.joblib`, ensure ML service is running on port 8001. |
| Password reset says email unavailable | Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` in `backend/.env`. |
| Demo account rejects password | Use `DemoPass1234` (the seeded `DEMO_PASSWORD`). |
| Socket.IO notifications not arriving | Confirm all four service windows are open. Frontend connects to `VITE_SOCKET_URL`. |

---

## 12. Deployment notes

The local setup binds backend and Python services to `127.0.0.1`. For server deployment:

1. Run `npm run build` (builds frontend + backend)
2. Serve `frontend/dist` with SPA fallback
3. Use a TLS reverse proxy for Express REST and Socket.IO routes
4. Start compiled backend via `npm run start -w backend`
5. Configure frontend API/socket URLs before building; set `FRONTEND_URL` to the deployed origin
6. Keep MySQL (3306) and Python service ports (8001, 8002) private
7. Manage secrets through environment variables
8. Back up MySQL regularly
9. Create real accounts before connecting institutional data

The model demo was evaluated on synthetic data only. Validate with local historical records before institutional use. Student support predictions are informational.
