# System Requirements Specification
## Project: Diagnosis Unknown - Clinical Reasoning Game

### Functional Requirements (FR)

#### 1. Case & Session Management
* **FR-01:** The system shall allow users to select and play specific clinical cases (e.g., Case 01, Case 12) divided into episodes, days, or hours.
* **FR-02:** The system shall track and display global session data, including current game time/day, user streak count, accumulated points, and remaining action moves/limits.
* **FR-03:** The system shall provide a **Pause** and **Save & Exit** feature to preserve game state, scores, and progress.

#### 2. Patient Story & Timeline Feed
* **FR-04:** The system shall display a chronological feed of clinical logs categorized by source (Patient notes, Nurse notes, Doctor notes) with precise timestamps.
* **FR-05:** The system shall allow users to filter timeline events (e.g., "All Events") and add custom quick notes into the patient story panel.

#### 3. Case Workspace & Evidence Board
* **FR-06:** The system shall feature a tabbed workspace containing **Clues**, **Data**, and **Hypothesis** views.
* **FR-07:** The system shall render a **Symptom Timeline** tracking symptoms across multiple days and time periods (e.g., Morning, Evening).
* **FR-08:** The system shall maintain an active inventory of **Key Symptoms**, **Current Medications** (with dosages and frequency where unlocked), **Recent Changes**, and **Clinical Context** (age, history, allergies).
* **FR-09:** The system shall manage **Investigation Actions** (such as reviewing blood results, checking drug charts, running ECG reports, interviewing patients, or requesting GP notes) which consume a limited resource (moves).

#### 4. Assistance & Guidance
* **FR-10:** The system shall provide built-in assistance features, such as consultant consultations (e.g., Dr. Nadia Chen) and rules-based yes/no questioning tools (e.g., ARIA) that cost specific move points.

#### 5. Diagnosis & Decision Engine
* **FR-11:** The system shall provide a multi-step diagnosis submission interface allowing users to select a primary hypothesis category (e.g., Drug Side Effect, Infection, Neurological, Cardiovascular, Toxic Exposure).
* **FR-12:** The system shall prompt users to declare a confidence level (e.g., Unsure, Reasonably Confident, Certain) which impacts scoring risks/rewards.
* **FR-13:** The system shall lock and validate final answers upon submission.

---

### Non-Functional Requirements (NFR)

#### 1. Usability & User Interface Design
* **NFR-01:** The application shall utilize a professional dark-mode clinical dashboard theme optimized for prolonged readability and minimal eye strain.
* **NFR-02:** The user interface shall maintain clear visual separation between distinct informational panes (Patient Story, Workspace, and Decision Panel) to prevent cognitive overload.
* **NFR-03:** Interactive elements (such as locked evidence, tabs, buttons, and radio options) must provide clear visual states (e.g., active, disabled, locked, or selected).

#### 2. Performance & Responsiveness
* **NFR-04:** Tab switching within the Case Workspace and timeline filtering must render instantaneously without noticeable UI lag.
* **NFR-05:** State changes (such as spending a move, unlocking evidence, or saving notes) must persist immediately in the local game state.

#### 3. Reliability & Data Integrity
* **NFR-06:** The game must reliably save user points, active streaks, and case progress upon triggering the "Save & Exit" action to prevent data loss.
