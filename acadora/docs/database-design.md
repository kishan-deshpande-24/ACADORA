# Database design

`backend/database/schema.sql` is the executable initial migration. It creates relational tables with foreign keys and uniqueness constraints. Faculty and students are stored as role-qualified users. Workloads are derived from timetable entries, and the latest model result is derived from assessment prediction history.

```mermaid
erDiagram
  DEPARTMENT ||--o{ SECTION : contains
  ACADEMIC_YEAR ||--o{ SECTION : groups
  SECTION ||--o{ USER : assigns
  SECTION ||--o{ REQUIREMENT : needs
  SUBJECT ||--o{ REQUIREMENT : defines
  SUBJECT ||--o{ ELIGIBILITY : permits
  USER ||--o{ ELIGIBILITY : teaches
  GENERATION ||--o{ ENTRY : versions
  REQUIREMENT ||--o{ ENTRY : schedules
  PERIOD ||--o{ ENTRY : locates
  ROOM ||--o{ ENTRY : hosts
  USER ||--o{ LEAVE : requests
  LEAVE ||--o{ AFFECTED : impacts
  ENTRY ||--o{ AFFECTED : changes
  ENTRY ||--o{ ACTIVITY : records
  SUBJECT ||--o{ SYLLABUS : comprises
  SYLLABUS ||--o{ ACTIVITY : covers
  ACTIVITY ||--o{ APPROVAL : receives
  USER ||--o{ ASSESSMENT : receives
  ASSESSMENT ||--o{ PREDICTION : produces
  USER ||--o{ NOTIFICATION : receives
```

Generation-level indexes prevent simultaneous assignments for a faculty member, section, or room. Deactivating department or user records preserves their existing references. Leaves use separate dated coverage records. Notifications are uniquely identified by recipient and event key. A password reset token is stored only as a hash and expires after 20 minutes.
