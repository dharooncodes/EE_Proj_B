# Architecture Diagrams

**Status:** database = built (Phase 1); application layer = planned
(Phases 2–3). Source of truth for the schema:
[`supabase/migrations/`](../supabase/migrations/).

The code doesn't use classes. The plan uses **plain objects and pure
functions**: rows come back from `pg` as plain objects, and game rules
live in function modules. In the class diagrams, "entities" are those
data shapes, and `«module»` boxes are files of functions.

---

## 1. Database (entity–relationship)

Thirteen tables in three groups, plus the `player_stats` view.

```mermaid
erDiagram
    AUTH_USERS ||--|| users : "same id"
    organizations ||--o{ users : "staff and some players"
    organizations ||--o{ cases : owns
    users ||--o{ cases : "created_by"
    hypothesis_categories ||--o{ cases : "correct answer"

    cases ||--o{ patient_history : "shown at start"
    cases ||--o{ vital_signs : "shown at start"
    cases ||--o{ timeline_events : "story feed"
    cases ||--o{ investigation_actions : "what a move buys"
    cases ||--o{ symptoms : has
    investigation_actions |o--o{ symptoms : unlocks

    users ||--o{ player_sessions : plays
    cases ||--o{ player_sessions : "attempt at"
    player_sessions ||--o{ session_actions : "moves spent"
    investigation_actions ||--o{ session_actions : "which action"
    player_sessions ||--o{ session_notes : notes
    player_sessions ||--o| submissions : "final answer, max 1"
    hypothesis_categories ||--o{ submissions : "chosen answer"
```

### How a game uses it

1. A player opens a case and sees `cases`, `patient_history`,
   `vital_signs`, `timeline_events`, and symptoms with no
   `revealed_by_action_id`.
2. Starting creates a `player_sessions` row with
   `moves_remaining = 10`.
3. Each move adds a `session_actions` row and lowers
   `moves_remaining`; that reveals the action's result and any symptoms
   it unlocks.
4. Submitting adds one `submissions` row and marks the session
   `submitted`.
5. `player_stats` recalculates the totals from `submissions` whenever
   it's read.

---

## 2. Domain model (class diagram)

```mermaid
classDiagram
    direction LR

    class Organization {
        +uuid id
        +string name
        +OrgType type
    }
    class User {
        +uuid id
        +uuid organizationId [optional]
        +UserRole role
        +Date acceptedTermsAt
    }
    class Case {
        +uuid id
        +uuid organizationId
        +string title
        +string summary
        +uuid disciplineId
        +CaseDifficulty difficulty
        +CaseStatus status
        +CaseVisibility visibility
        +int startingMoves = 10
        +uuid correctCategoryId [hidden]
        +Patient patient
    }
    class Patient {
        <<value>>
        +string name
        +int age
        +string sex
        +string occupation
    }
    class PatientHistory {
        +string section
        +string body
        +int position
    }
    class VitalSign {
        +string label
        +string value
        +string unit
    }
    class TimelineEvent {
        +EventSource source
        +int storyDay
        +string storyTime
        +string body
    }
    class InvestigationAction {
        +uuid id
        +ActionKind kind
        +string label
        +int cost
        +string resultTitle [hidden]
        +string resultBody [hidden]
        +string resultMedicalDetail [hidden]
    }
    class Symptom {
        +string name
        +bool isKeySymptom
        +uuid revealedByActionId [optional]
    }
    class HypothesisCategory {
        +uuid id
        +string slug
        +string name
    }
    class Discipline {
        +uuid id
        +string slug
        +string name
        +int position
    }
    class PlayerSession {
        +uuid id
        +uuid userId
        +uuid caseId
        +SessionStatus status
        +int movesRemaining
        +Date startedAt
        +Date completedAt
    }
    class SessionAction {
        <<append-only>>
        +uuid investigationActionId
        +Date spentAt
    }
    class SessionNote {
        +string body
        +Date createdAt
    }
    class Submission {
        <<append-only>>
        +uuid hypothesisCategoryId
        +ConfidenceLevel confidence
        +bool isCorrect
        +int scoreDelta
    }
    class PlayerStats {
        <<view>>
        +int totalScore
        +int currentStreak
        +int casesCompleted
    }

    class UserRole {
        <<enumeration>>
        admin
        author
        player
    }
    class CaseStatus {
        <<enumeration>>
        draft
        in_review
        published
    }
    class CaseVisibility {
        <<enumeration>>
        public
        org
    }
    class ConfidenceLevel {
        <<enumeration>>
        unsure
        reasonably_confident
        certain
    }
    class SessionStatus {
        <<enumeration>>
        in_progress
        submitted
    }

    Organization "1" --> "*" User : members
    Organization "1" --> "*" Case : owns
    Case *-- Patient
    Case "1" *-- "*" PatientHistory
    Case "1" *-- "*" VitalSign
    Case "1" *-- "*" TimelineEvent
    Case "1" *-- "*" InvestigationAction
    Case "1" *-- "*" Symptom
    InvestigationAction "0..1" --> "*" Symptom : unlocks
    Case "*" --> "0..1" HypothesisCategory : correct answer
    Case "*" --> "1" Discipline : filed under
    User "1" --> "*" PlayerSession : plays
    Case "1" --> "*" PlayerSession
    PlayerSession "1" *-- "*" SessionAction
    PlayerSession "1" *-- "*" SessionNote
    PlayerSession "1" *-- "0..1" Submission
    SessionAction --> InvestigationAction
    Submission --> HypothesisCategory : chosen
    User "1" ..> "0..1" PlayerStats : derived
```

### Reading it

- **Composition (filled diamond)** — the child only exists inside its
  parent: deleting a case removes its history, vitals and actions;
  deleting a session removes its moves and notes. Matches the schema's
  `on delete cascade` rules.
- **[hidden]** — fields the API must never send to a player: the
  correct answer always, and an action's result until the player has
  spent the move on it (S8).
- **«append-only»** — the API's database role can insert these rows but
  never update or delete them (S18).
- **«view»** — `player_stats` isn't stored; it's calculated from
  `submissions` whenever it's read.

---

## 3. Application layer (Python, built in Phases 2–3)

```mermaid
classDiagram
    direction TB

    class main {
        <<module app/main.py>>
        +create_app(pool, verifier) FastAPI
        +build_app() FastAPI
    }
    class deps {
        <<module app/api/deps.py>>
        +current_user_id(request) UUID
        +current_user() Actor
    }
    class routes {
        <<package app/api/routes>>
        +me: create_profile, read_profile, read_stats
        +cases: list_cases, read_case, list_categories
        +sessions: start, read, actions, questions,
        notes, submission, reveal
    }
    class play {
        <<module app/services/play.py>>
        +start_or_resume(pool, user, case_id)
        +take_action(pool, user, session_id, action_id)
        +ask_aria(pool, user, session_id, body)
        +submit_diagnosis(pool, user, session_id, ...)
        +reveal(pool, user, session_id)
        +describe_session(pool, session_id, user_id)
    }
    class db {
        <<package app/db>>
        +transaction(pool)
        +lock_own_session(conn, ...) FOR UPDATE
        +parameterised SQL only
    }
    class domain {
        <<package app/domain>>
        +spend_move / ask_question
        +next_attempt / reveal_solution
        +score_submission
        +transition_case_status
    }

    main --> routes : includes
    routes --> deps : guarded by
    routes --> play : calls
    play --> db : one locked transaction
    play --> domain : asks what is allowed
```

### Endpoint map

| Route function | Endpoint |
|---|---|
| `me.create_profile` / `me.read_profile` | `POST /me`, `GET /me` |
| `me.read_stats` | `GET /me/stats` |
| `cases.read_disciplines` | `GET /disciplines` |
| `cases.list_cases` / `cases.read_case` | `GET /cases`, `GET /cases/{id}` |
| `cases.list_categories` | `GET /hypothesis-categories` |
| `sessions.start_session` | `POST /sessions` |
| `sessions.read_session` | `GET /sessions/{id}` |
| `sessions.take_action` | `POST /sessions/{id}/actions` |
| `sessions.ask_question` | `POST /sessions/{id}/questions` |
| `sessions.add_note` | `POST /sessions/{id}/notes` |
| `sessions.submit` | `POST /sessions/{id}/submission` |
| `sessions.reveal` | `POST /sessions/{id}/reveal` |

### Why it's split this way

- **`domain/` is pure** — no database, no FastAPI, no network. Given
  the same input it always returns the same output, so every branch
  is tested cheaply (100% branch coverage is enforced).
- **`services/play.py` does the I/O** — opens one transaction, locks
  the session row, asks `domain/` whether the move or answer is valid,
  then writes the result.
- **`api/` is thin** — validates input with pydantic models, checks
  who's asking (`deps.py`), calls a service, and returns a response
  model that lists exactly which fields may leave the server (S8).
- **`db/` is the only code with SQL** — every query is parameterised
  (S14), and it connects as the limited `api_server` role (S18).
