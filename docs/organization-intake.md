# Organization intake and the governance reads

Two gaps closed together: the organization tree could only be written by hand, and
`AUDITOR` / `PROJECT_VIEWER` existed in the vocabulary without a single endpoint
checking them.

## Who may create what

| Action | Endpoint | Accepted roles |
| --- | --- | --- |
| Create a customer | `POST /api/v1/customers` | `PLATFORM_ADMIN`, `PROJECT_ADMIN` |
| Create a project | `POST /api/v1/projects` | `PLATFORM_ADMIN`, `PROJECT_ADMIN` of a project under that customer |
| Draft a change request | `POST /api/v1/changes` | `CHANGE_REQUESTER` of the project |

A `PROJECT_ADMIN` is scoped by the customer it already administers: holding the
role on one customer never becomes a licence to create a project under another.

## What the writes promise

- The `request_id` is the row id, so a retry returns the first row instead of a
  duplicate; it is only accepted when every declared field and the acting
  principal still match.
- Exactly one audit event per creation, naming the authenticated principal
  (`EVT-CUST-CREATE-…`, `EVT-PROJ-CREATE-…`, `EVT-SCR-CREATE-…`).
- The code is unique per scope; a duplicate is `409`, a missing customer is `404`.

## The two reads

`GET /api/v1/audit/trail` accepts `entity_type`, `entity_ref`,
`event_type` and a `limit` of 1–200, and requires `AUDITOR` or `PLATFORM_ADMIN`.
It keeps the exclusion the public activity page applies: private ASR and upload
receipts stay behind their own reviewed path.

`GET /api/v1/project-workspace/{project_id}` requires
`PROJECT_VIEWER` (or the platform administrator) and returns the project's change
requests, application releases, test releases and authorizations. Both reads keep
working in read-only mode and are not write contracts.

## The browser forms

`/intake` lists three forms; `/intake/{operation}` prepares exactly one request,
shows the exact body, requires an explicit confirmation, and reports the recorded
receipt with its audit number. `/auth/intake` is default-off and needs the exact
triple `INTAKE_SUBMISSION_MODE=enabled`, `INTAKE_APPROVED_API_BASE_URL` equal to
the session API base and `INTAKE_APPROVED_APP_ORIGIN` equal to the session
origin. The production Worker sets all three in `wrangler.jsonc`; the preview
variable block is untouched, so previews stay read-only.
