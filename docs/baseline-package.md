# Baseline packages: a reusable manifest, not a shared snapshot

A release's snapshot is the photograph of what that release froze. It belongs to
exactly one release and can never be reused — that rule is enforced in three
places (`distribution.py`, `testing_releases.py`, and by the foreign key from
`release_snapshots` to one release). What repeats across releases is the *list*
of files and their policy, not the freeze.

A baseline package is that list, frozen.

## Why it is not a snapshot

| | snapshot | baseline package |
| --- | --- | --- |
| Belongs to | exactly one release | one software product |
| Contains | frozen artifact rows with `source_artifact_id` | declared values only, no references |
| Can be reused | no | yes, by any release of the same software |
| Proves what shipped | yes | no — the release's own snapshot does |
| Immutable after freeze | yes | yes, and by construction nothing else points into it |

Editing an artifact after a baseline is frozen changes the artifact, never the
baseline. That is the point of storing values instead of references.

## Tables

`baseline_packages` — `baseline_no` (`BL-0001`), `name`, `software_id`,
`status` (`DRAFT` | `FROZEN` | `RETIRED`), `content_hash` (null until frozen),
`source_standard_release_id`.

`baseline_package_items` — `item_no`, `component_code`, `component_version`,
`filename`, `artifact_type`, `storage_reference`, `sha256`, `controlled`,
`classification`, `distribution_level`, `ai_access_policy`, `file_size`. Values,
not foreign keys.

`baseline_package_rules` — the distribution policy per item.

`baseline_package_uses` — `baseline_id`, `release_id`, `snapshot_id`,
`baseline_content_hash`, `snapshot_manifest_hash`. The two hashes are constrained
equal, so a use row can only exist for a faithful copy.

`application_release_details.baseline_package_id` — nullable; existing releases
are untouched.

## The digest

A snapshot's `content_hash` includes the release version, because that is what the
release shipped. A baseline is reused by several versions, so comparison uses the
**manifest digest**: sha256 over the sorted list of
`{component, component_version, filename, sha256, classification, distribution_level, ai_access_policy, distribution_rules}`.

- A baseline's `content_hash` is this digest.
- A release assembled from it recomputes the digest from the snapshot it just
  froze; any difference is `409 baseline_content_diverged` and nothing is written.
- With no local additions the two are equal by definition. The release's own
  `content_hash` still differs, because it also names the version.

## Commands

| Route | Role | Effect |
| --- | --- | --- |
| `POST /api/v1/baselines` | `SOFTWARE_MAINTAINER` | Draft from `items[]` or from a standard release's latest frozen snapshot |
| `POST /api/v1/baselines/{baseline_no}/freeze` | `SOFTWARE_MAINTAINER` | Fix the digest |
| `POST /api/v1/baselines/{baseline_no}/retire` | `SOFTWARE_MAINTAINER` | Withdraw from further use |
| `GET /api/v1/baselines` | anyone who can read | List, filtered by `software_id` / `status` |
| `GET /api/v1/baselines/{baseline_no}` | anyone who can read | One baseline with its items |

Every write takes `request_id`, `actor_name` and `reason`; a replay returns the
original receipt and writes no second audit. All three are atomic: one audit event
(`EVT-BL-CREATE-…`, `EVT-BL-FREEZE-…`, `EVT-BL-RETIRE-…`) names the authenticated
principal.

## Error codes

| Code | Status | Meaning |
| --- | --- | --- |
| `invalid_request` | 422 | Closed schema violation |
| `manifest_incomplete:<filename>` | 422 | Controlled item without `sha256`, or external item without a rule |
| `software_not_found` | 404 | Unknown software product |
| `software_inactive` | 409 | Product not `ACTIVE` |
| `standard_release_not_found` / `standard_release_not_frozen` | 404 / 409 | Source release unknown, or has no frozen snapshot |
| `standard_release_mismatch` | 409 | Source is not a `STANDARD` release of this software, or is revoked |
| `baseline_not_found` | 404 | Unknown `baseline_no` |
| `baseline_not_frozen` | 409 | Freeze/retire/assembly attempted on a `DRAFT` |
| `baseline_retired` | 409 | Assembly attempted on a `RETIRED` baseline |
| `baseline_already_frozen` | 409 | A second, different freeze request |
| `baseline_software_mismatch` | 409 | Assembly names another software's baseline |
| `baseline_content_diverged` | 409 | Declared values no longer match the frozen manifest |
| `baseline_request_conflict` | 409 | `request_id` reused with different content or actor |
| `duplicate_manifest_item` | 409 | Same component+filename twice, or the same rule twice |

## What it deliberately does not do

- It does not let a release skip freezing: assembly always produces a snapshot.
- It does not unmake releases already assembled from a retired baseline; the
  `baseline_package_uses` rows stay as history.
- It does not verify that the declared files still exist in storage. Freezing
  fixes the declared values; delivery-time checks remain the authority on reality.
- It does not add a baseline editor. A draft is created and then frozen; changing
  a frozen baseline means creating a new one.
