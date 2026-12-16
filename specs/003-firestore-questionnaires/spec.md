# Feature Specification: Firestore questionnaire storage

**Feature Branch**: `001-xai-lab`

**Created**: 2026-11-29

**Status**: Draft

**Input**: User description: "Sustituir PostgreSQL por Firestore para guardar cuestionarios."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Share questionnaire responses (Priority: P1)

A learner may explicitly consent to share an initial, final or project questionnaire while
retaining their local copy.

**Why this priority**: Consented collection is the purpose of the feature.

**Independent Test**: Complete each questionnaire, consent and submit; verify its recorded
responses and local copy.

**Acceptance Scenarios**:

1. **Given** a completed initial or final questionnaire, **When** the learner consents and
   submits, **Then** the attempt is stored with its answers and the local copy remains.
2. **Given** a project questionnaire with reflections and experiments, **When** the learner
   consents and submits, **Then** its card, reflections and experiment summaries are stored
   without experiment prompts.
3. **Given** no consent or a storage failure, **When** submission is attempted, **Then** no
   success is claimed and the learner retains their local data.

### User Story 2 - Protect shared responses (Priority: P1)

A learner's shared responses are accessible only to authorised operators, while the public
submission service exposes no way to retrieve or delete them.

**Why this priority**: Responses can identify learners and may contain free text.

**Independent Test**: Attempt public reads, deletes and invalid submissions; confirm none
exposes or changes records.

**Acceptance Scenarios**:

1. **Given** a record exists, **When** a public client requests or deletes it, **Then**
   access is denied.
2. **Given** a submission without consent or containing prohibited data, **When** it is sent,
   **Then** it is rejected and no record is created.
3. **Given** a saved submission, **When** an authorised operator manually deletes it,
   **Then** it no longer remains in storage.

### User Story 3 - Operate within the selected cost model (Priority: P2)

The operator can provision the selected storage service and understand the free allowance and
the possibility of charges beyond it without provisioning PostgreSQL.

**Why this priority**: The user chose the existing billing-enabled project and its free quota.

**Independent Test**: Review the provisioning plan and cost guidance before deployment.

**Acceptance Scenarios**:

1. **Given** the selected billing-enabled project, **When** the operator prepares deployment,
   **Then** the storage and service configuration require no PostgreSQL instance and the
   documentation explains applicable quotas and possible charges.

### Edge Cases

- A repeated submission with the same identifier must not create another record or overwrite
  the first; a retry after an uncertain network response receives a successful acknowledgement.
- Oversized or invalid submissions are rejected with an actionable failure; existing local data
  remains available.
- Existing browser responses are never uploaded automatically.
- Quota exhaustion or a storage outage is reported as failure rather than success.
- Existing deployments or databases must not be deleted without an explicit reviewed plan.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST accept explicitly consented initial, final and project submissions.
- **FR-002**: The system MUST preserve local data independently of remote submission outcome.
- **FR-003**: The system MUST store the quiz responses, participant/group codes, country,
  birth year and consent version; project submissions MUST include card fields, mission
  reflections and experiment summaries and metadata.
- **FR-004**: The system MUST NOT accept images, models, inference inputs or LLM prompt fields.
  The project card's `personalData` field stays local and is excluded from submissions.
- **FR-005**: The system MUST validate incoming fields and enforce submission size limits.
- **FR-006**: Public users MUST NOT be able to read, modify or delete stored responses.
- **FR-007**: Submissions MUST remain until manually deleted by an authorised operator.
- **FR-008**: The system MUST NOT automatically upload historical browser data.
- **FR-009**: Retrying an existing submission identifier MUST not overwrite or duplicate its record.
- **FR-010**: The operator MUST be able to use the chosen Google Cloud project without a
  PostgreSQL instance and MUST be informed that usage beyond the free allowance may incur charges.
- **FR-011**: The learner MUST be informed whether submission succeeded or failed.

### Key Entities *(include if feature involves data)*

- **Quiz submission**: A uniquely identified initial or final attempt, responses, participant and
  optional group codes, country, birth year and consent version.
- **Project submission**: A uniquely identified project card, reflections, experiment summaries
  and consent version.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: All three questionnaire types can be submitted with consent and retain their local copy.
- **SC-002**: 100% of tested non-consented and prohibited-field submissions are rejected.
- **SC-003**: 100% of tested public read and delete attempts fail without exposing response data.
- **SC-004**: Retrying a successful submission results in exactly one unchanged stored record.
- **SC-005**: Every tested storage failure is reported without deleting local responses.
- **SC-006**: The operator can identify the free allowance and risk of charges before deploying.

## Assumptions

- The existing billing-enabled Google Cloud project is used with the selected Firebase Blaze plan;
  free quota is not a spending cap.
- No PostgreSQL questionnaire data has been deployed or requires migration.
- Submission requires explicit consent. Questionnaire answers cannot be downloaded as CSV or JSON;
  the project card remains downloadable as Markdown.
- Any production resource creation or deployment requires a separately reviewed plan.
