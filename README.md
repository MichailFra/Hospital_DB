# Hospital Database (MySQL/MariaDB)

Relational database for a general hospital, built for the Databases course at NTUA ECE (team of 3).

- **27 tables:** staffing and departments, shifts, triage, admissions, ICD-10 diagnoses,
  DRG-based billing, EMA-coded prescriptions, patient evaluations
- **28 triggers and stored procedures** that enforce operational rules: shift composition
  and rest periods, room and staff overlap checks, cyclic-supervision prevention, allergy checks
- **15 reporting queries** with saved outputs, plus indexes tuned with `EXPLAIN ANALYZE`
- Small Node.js/Express web UI over the database (`code/`)

### ER diagram

![ER diagram](diagrams/er.png)

### Relational schema

![Relational schema](diagrams/relational.png)

*PDF versions in [`diagrams/`](diagrams/)*

📄 [Greek version of this README](READMEgreek.md)

## Run it

```bash
mysql -u root -p < sql/install.sql   # creates the Ergasiav8 database, tables, triggers
mysql -u root -p < sql/load.sql      # loads sample data
```

Web UI (Node.js 18+):

```bash
cd code
npm install
DB_PASSWORD=yourpassword npm start   # http://localhost:3000
```

## 1. Overview

The database stores and manages the information needed to run a general hospital. It supports:

* **Staff and departments:** doctors, nurses and administrative staff, and the departments and beds they work with.
* **Shift scheduling:** 24-hour operation in three 8-hour shifts, with automatic limits on workload, minimum staff per shift and mandatory rest periods.
* **Triage:** symptoms recorded on arrival at the emergency department, with patients prioritised by urgency level and arrival order (FIFO).
* **Admissions and billing:** bed admissions with ICD-10 diagnoses and cost calculated with Diagnosis-Related Groups (DRG).
* **Clinical events and tests:** lab tests and diagnostic, therapeutic or surgical procedures linked to each admission, with no time overlaps for rooms or medical staff.
* **Medication:** prescriptions compatible with the European Medicines Agency database (EMA Article 57), with automatic checks against the patient's allergies.
* **Service evaluation:** patients rate their stay and the quality of medical and nursing care on a Likert scale after discharge.

## 2. Repository structure

* **`diagrams/`**
  * `er.pdf` / `er.png`: conceptual Entity–Relationship diagram
  * `relational.pdf` / `relational.png`: logical relational schema
* **`sql/`**
  * `install.sql`: creates the database, tables, foreign keys, constraints, triggers and stored procedures
  * `load.sql`: loads valid sample data
  * `Q1.sql` to `Q15.sql`: the 15 reporting queries
  * `Q1_out.txt` to `Q15_out.txt`: the output of each query
* **`docs/report.pdf`**: project report with execution screenshots and the `EXPLAIN ANALYZE` cost and time comparison for Q4 and Q6
* **`code/`**: Node.js/Express web UI with EJS views over the database

## 3. Design assumptions

| Area | Assumption | Rationale and implementation |
| :--- | :--- | :--- |
| **General** | The hospital is not in Greece. | The system follows international standards rather than local Greek health-system rules. |
| **Staff** | Each staff member works at most one shift at a time. | The same employee cannot be assigned to parallel shifts. |
| **Departments** | A department may have no doctor, admin or nurse recorded. | New or support departments can be created before they are fully staffed. |
| **Patients and beds** | Every admitted patient occupies exactly one bed. | Department occupancy is recorded correctly. |
| **Bed–department match** | The bed of an admission must belong to the same department as the admission. | Enforced by a trigger, so a patient cannot be placed in another department's bed. |
| **Diagnoses** | The admission and discharge diagnosis is the patient's primary diagnosis. | Simplifies the history to one primary condition per admission, using ICD-10 codes. |
| **Procedures** | Some procedures do not need a surgeon. | Only 'Surgery' procedures require a main surgeon (`main_surgeon_AMKA`); for diagnostic or therapeutic procedures the field accepts `NULL`. |
| **Room type** | `required_room_type` is not derived from the procedure category. | A therapeutic procedure may need an operating room and be performed by a doctor who is not a surgeon. |
| **Procedure duration** | Durations are stored in minutes. | One unit of measure for exact overlap checks in rooms. |
| **Medications and substances** | Every medication has at least one active substance. | There are no medications without an active substance, but a substance may exist without a matching medication. |
| **Medication identity** | Medications are identified by their unique EMA code, not by name. | Follows EMA Article 57, where different products can share a name. |
| **Prescriptions** | Each `Prescription` row covers exactly one medication. | Several medications are recorded as separate rows with the same admission code. |
| **Doctor evaluation** | A patient may rate *only* a doctor who prescribed them medication during that admission. | Enforced by a trigger, limiting ratings to the treating doctors. |
| **Deletions** | `ON DELETE CASCADE` is used. | Deleting a patient removes their whole history; deleting an admission removes its prescriptions and clinical events. |
| **Cost calculation** | Proportional charge: `extra_daily_charge = DRG.basic_cost / DRG.mean_length_of_stay`. | Total cost: `total_cost = DRG.basic_cost + extra_charge + lab_tests_cost + procedures_cost`. |
| **Cost when mean stay = 0** | If the DRG mean length of stay is 0 days: | The first day is included in `basic_cost`; each additional day adds a fixed charge of 100 euros. |

## 4. Business rules

Business logic, data integrity and the hospital's operating rules are enforced inside the RDBMS, through declarative constraints and procedural code (triggers and stored procedures) in `install.sql`.

### 4.1. Schema constraints

* **Domain integrity** through `CHECK` constraints:
  * `chk_category`: procedures are 'Surgery', 'Diagnostic' or 'Therapeutic'.
  * `chk_required_room_type` and `chk_room_type`: rooms and procedure requirements are 'Operating' or 'Procedure'.
  * `chk_staff_type` and `chk_nurse_rank`: limit staff roles and nurse ranks.
  * `chk_shift_type`: only the three 8-hour shifts ('Morning', 'Evening', 'Night').
  * `chk_urgency`: triage urgency from 1 to 5.
  * `chk_admission_eval_range` and `chk_doc_eval`: Likert scale (1 to 5) for every evaluation field.
* **Referential integrity and deletions:** every relationship uses a `FOREIGN KEY`. `ON DELETE CASCADE` (e.g. on `Doctor`, `Nurse`, `Admin`, `Triage`, `Patient_Allergy`) removes the history of a deleted patient or staff member, so no orphan rows remain. Deleting an admission also deletes its prescriptions.
* **Rank and supervisor:** in `Doctor`, `chk_supervisor_by_rank` requires interns (`Intern`) to have a supervisor, forbids a supervisor for directors (`Director`), and makes it optional for consultants (`Consultant_A`, `Consultant_B`).

### 4.2. Triggers and stored procedures

The more complex rules are checked `BEFORE` or `AFTER` each `INSERT` or `UPDATE`.

#### A. Staff and hierarchy
* **1. No cyclic supervision:** `trg_doctor_no_cycle_insert` and `trg_doctor_no_cycle_update` walk the `supervisor_AMKA` chain with a `WHILE` loop. They reject a doctor supervising themselves or any cycle (e.g. A supervises B and B supervises A).

#### B. Shifts and teams
* **2. Minimum shift composition:** `trg_shift_team_check_insert` and `trg_shift_team_check_update` check the team members (`Team_Staff`) assigned to a `Shift`, and reject it unless there are at least 3 doctors, 6 nurses and 2 admins.
* **3. Interns must be supervised:** in the same triggers, if the team has an intern (`rank = 'Intern'`), at least one `Consultant_A` or `Director` must also be present.
* **4. Maximum shifts per month:** the stored procedure `check_shift_limits` (called by the shift insert and update triggers) counts each staff member's shifts in the current month: at most 15 for doctors, 20 for nurses and 25 for admins.
* **5. At least 8 hours of rest:** `check_shift_limits` turns shift types into exact `TIMESTAMP` intervals and requires at least 8 hours between the new shift and any other shift of the same person.
* **6. Consecutive night shifts:** for a 'Night' shift, `check_shift_limits` looks at the surrounding dates and forbids more than 3 consecutive night shifts.

#### C. Admissions and beds
* **7. No admission to an unavailable bed:** `trg_admission_bed_check_insert` and `trg_admission_bed_check_update` reject the admission if the bed's `status` is 'Occupied' or 'Maintenance'.
* **8. Automatic bed status:** `trg_admission_bed_status_insert` and `trg_admission_bed_status_update` mark the bed 'Occupied' on admission, and free the previous bed ('Available') when a discharge date is set (`date_out IS NOT NULL`) or the bed changes.
* **9. Bed and department match:** the bed check triggers (`trg_admission_bed_check`) compare the admission's `department_id` with the bed's, so a patient cannot be placed in another department's bed.

#### D. Billing
* **10. Admission cost:** fully automated by `trg_admission_cost_insert` and the procedure `recalc_admission_total_cost`. `total_cost` = **DRG basic cost** + **extra days charge** + **lab tests cost** + **procedures cost**.
  * *Stays longer than the mean:* each day beyond `mean_length_of_stay` is charged `basic_cost / mean_length_of_stay`.
  * *Mean stay = 0:* the first day is covered by `basic_cost`, and each further day adds a fixed 100.00.
  * *Recalculation:* any `INSERT`, `UPDATE` or `DELETE` on `Lab_Test` or `Clinical_Event` fires triggers (`trg_lab_test_cost_...`, `trg_clinical_event_cost_...`) that recalculate the admission's total cost.

#### E. Medication and allergies
* **11. No prescriptions the patient is allergic to:** `trg_prescription_allergy_insert` and `trg_prescription_allergy_update` look up the medication's active substances in `Medication_Substance`. If any `substance_name` appears in the patient's `Patient_Allergy` rows, the prescription is rejected with an error message.

#### F. Patient evaluations
* **12. Evaluation only after discharge:** triggers on `Admission_Eval` and `Doctor_Eval` allow a Likert evaluation only when the admission has ended (`date_out` in `Admission` is not `NULL`).
* **13. Only the treating doctor can be rated:** `trg_doctor_eval_check_insert` allows a `Doctor_Eval` for an admission *only* if that doctor issued at least one `Prescription` for the patient during that admission.

#### G. Time constraints and overlaps
* **14. No overlapping procedures in the same room:** `check_clinical_event_room_overlap` computes each procedure's end time (`start_time` + `duration` in minutes) and rejects a `Clinical_Event` in the same `room_id` at an overlapping time.
* **15. No overlapping events for the same doctor:** `check_doctor_clinical_event_overlap` stops a doctor from taking part in two overlapping events, whether as main surgeon (`main_surgeon_AMKA`) or as an assistant in `Clinical_Event_Assistants` (assistants are also checked through `trg_clinical_event_rules_update`).
* **16. Room type matches the procedure:** `check_clinical_event_basic_rules` compares `Room.type` with `Medical_Procedures_Catalog.required_room_type`, so procedures are not run in an unsuitable room.
* **17. Surgery needs a main surgeon:** in the same procedure, if the category is 'Surgery', `main_surgeon_AMKA` cannot be `NULL`; for 'Diagnostic' or 'Therapeutic' it may be empty.

## 5. Indexes and optimisation

To run the 15 queries (Q1–Q15) efficiently and avoid full table scans, secondary indexes were added on the columns used in `WHERE`, `GROUP BY` and `JOIN`.

### 5.1. Indexes and the queries they serve

* **`CREATE INDEX idx_staff_type_age ON Staff (staff_type, age);`**
  * Composite index for filtering staff by type together with age.
  * Used in **Q5** to find young doctors (under 35).

* **`CREATE INDEX idx_specialty ON Doctor (specialty);`**
  * Index lookup instead of a full table scan when searching doctors by specialty.
  * Used in **Q2** to fetch the doctors of a given specialty.

* **`CREATE INDEX idx_shift_date_dept_team ON Shift (date, department_id, team_id);`**
  * Covers the main search and join columns of the shift table, for joins with departments and teams within a time window.
  * Key for **Q8** (staff with no shift on a given date and department) and **Q12** (staff needed per department and shift for a given week).

* **`CREATE INDEX idx_admission_patient_dept ON Admission (patient_AMKA, department_id);`**
  * Finds repeated admissions of the same patient to the same department.
  * Speeds up **Q3** (patients with more than 3 admissions to the same department).

* **`CREATE INDEX idx_admission_patient_dates ON Admission (patient_AMKA, date_in, date_out);`**
  * Supports per-patient analysis of admission periods and fast length-of-stay calculations.
  * Used in **Q6** (a patient's admission history) and **Q9** (patients with the same number of hospital days in a year).

* **`CREATE INDEX idx_admission_diagnosis_date ON Admission (diagnosis_in_code, date_in);`**
  * Fast grouping and comparison of admissions by ICD-10 category over time.
  * Supports **Q14** (admissions per ICD-10 category across two consecutive years).

* **`CREATE INDEX idx_doctor_eval_doctor_admission ON Doctor_Eval (doctor_AMKA, admission_code, medical_care_quality);`**
  * Covering index for doctor evaluations: it holds every field needed (doctor, admission and score), so average ratings are computed from the index alone (index-only scan).
  * Designed for **Q4**, which is analysed with `EXPLAIN ANALYZE` in the report.

* **`CREATE INDEX idx_clinical_event_surgeon_time ON Clinical_Event (main_surgeon_AMKA, start_time);`**
  * Finds and counts the procedures a doctor performed as main surgeon, ordered by time.
  * Used in **Q2**, **Q5** and **Q11** to count or filter surgeries per surgeon in the current year.

* **`CREATE INDEX idx_prescription_admission_med ON Prescription (admission_code, EMA_code);`**
  * Speeds up looking up the medications given in an admission.
  * Supports **Q10** (top 3 pairs of active substances prescribed together in the same admission).

* **`CREATE INDEX idx_patient_allergy_substance ON Patient_Allergy (substance_name, patient_AMKA);`** and **`CREATE INDEX idx_medication_substance_substance ON Medication_Substance (substance_name, EMA_code);`**
  * Both target the shared `substance_name` column of the N:M link tables, speeding up joins between patient allergies, substances and the medications that contain them.
  * Help **Q7** (allergic patients and medications per active substance).

### 5.2. Primary keys

Columns declared `PRIMARY KEY` or `UNIQUE` (such as `AMKA`, `admission_code`, `prescription_id`, `EMA_code`) get indexes from the RDBMS automatically. These speed up joins on primary keys and lookups of a specific record, such as the triage check in **Q15** or the patient profile in **Q6**.

## 6. Use of AI tools

In line with the academic integrity rules of the NTUA School of ECE, we state that we used **Google Gemini** in a supporting role only:

* **Syntax checks and debugging:** checking SQL syntax for MariaDB and finding logic errors in complex triggers (such as the recursive cyclic-supervision check and the overlap calculations).
* **Formatting:** structuring and formatting this README in Markdown.

The ER design, the relational schema (tables, foreign keys and constraints), the trigger logic, and the writing and optimisation of the 15 queries (Q1–Q15) are the team's own work.

## 7. Team

| Name | Student ID |
| :--- | :--- |
| **Michail Frantzeskakis** | `03122147` |
| **Panagiotis Eftaxiopoulos** | `03122064` |
| **Ioannis Tsiatsianis** | `03121812` |
