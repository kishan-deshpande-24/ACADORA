# API routes

The base URL is `http://localhost:4000/api`. Except health, login, and password-reset routes, requests require an `Authorization: Bearer <token>` header. Invalid input returns 422, missing authentication 401, denied permissions 403, and conflicting changes 409.

| REST route | Operations |
| --- | --- |
| `/health` | GET database connectivity |
| `/auth/login`, `/auth/forgot`, `/auth/reset` | POST credentials or reset data |
| `/auth/me` | GET or PATCH profile |
| `/catalog/:resource` | GET rows with optional `page` and `q`; authorized POST |
| `/catalog/:resource/:id` | Authorized PUT |
| `/catalog/eligibility/:subject/:faculty` | DELETE eligibility |
| `/overview` | GET scoped dashboard |
| `/timetable` | GET with optional `version`, `department`, `year`, `semester`, `section`, `faculty`, `room`, `day`, `date`, `layout=sheet`, `search` (sheet and export), and `export=xlsx` |
| `/timetable/versions` | GET permitted versions |
| `/timetable/generate` | POST solver generation |
| `/timetable/entry/:id` | PATCH draft faculty, room, and period |
| `/timetable/versions/:id/:decision` | POST `review`, `return`, or `publish` |
| `/workloads` | GET current or historical workload |
| `/leaves` | GET records or POST multipart request with optional PDF attachment |
| `/leaves/:id/attachment` | GET authorized PDF |
| `/leaves/:id/cancel`, `/leaves/:id/decision` | POST cancellation or approval decision |
| `/substitutes`, `/substitutes/:id` | GET affected sessions; PATCH date-specific coverage |
| `/activities`, `/activities/:id/decision` | GET or POST Work Done; POST review decision |
| `/progress`, `/curriculum` | GET completion and syllabus |
| `/announcements` | GET or POST an announcement |
| `/performance`, `/performance/:id/predict` | GET or POST assessments; POST prediction |
| `/model-info` | GET model evaluation and training metadata |
| `/notifications` | GET notification history |
| `/notifications/read-all`, `/notifications/:id/read` | POST notification acknowledgement |
| `/audit`, `/settings` | GET audit events and health-related settings |
| `/reports` | GET scoped reports with optional department/year/semester/section/faculty/date filters; `format=xlsx` exports |

Catalog resources include `departments`, `academic_years`, `sections`, `users`, `subjects`, `rooms`, `periods`, `requirements`, `syllabus`, `eligibility`, `availability`, and `room_availability`. Availability endpoints upsert flags based on the resource and period pair.

The Socket.IO handshake accepts `auth.token`. The `notification` event signals that the client's notification data should be refreshed.

The Python services expose interactive OpenAPI at `/docs` on ports 8001 and 8002. Solver endpoints are `GET /health` and `POST /solve`. Model endpoints are `GET /api/v1/health`, `GET /api/v1/model-info`, `POST /api/v1/predict-performance`, and `POST /api/v1/batch-predict`.
