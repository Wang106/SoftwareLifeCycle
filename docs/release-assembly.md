# Release assembly: one request, manifest in, snapshot out

The "创建快照" step existed because a release had to be filled first. This design
inverts it: the manifest travels with the creation request, and the snapshot is
produced inside the same transaction. Nothing about snapshot ownership changes —
the snapshot still belongs to exactly one release.

## Signature

```python
# app/services/release_assembly.py
def assemble_release(
    db: Session,
    *,
    command: AssemblyRelease,          # validated pydantic model
    actor: ActorContext,               # from resolve_actor(request, declared)
    expected: ContextExpectation | None = None,   # reserved for the baseline package step
) -> tuple[dict, bool]:                # (receipt, created)
```

The receipt is the only thing a caller may trust:

```python
{
  "request_id": "<uuid>",
  "release_id": "<uuid>",            # equals request_id
  "release_type": "STANDARD" | "APPLICATION",
  "version": "…",
  "status": "DRAFT",
  "snapshot_id": "<uuid>",
  "snapshot_no": "SNAP-0001-abcd1234",
  "content_hash": "<64 hex>",
  "artifact_count": 3,
  "audit_event_no": "EVT-RASM-<hex>",
  "created": True,
}
```

## Request shape

```jsonc
POST /api/v1/releases/assembly
{
  "request_id": "…", "release_type": "APPLICATION",
  "version": "1.4.0", "release_notes": null,
  "software_id": "…", "project_id": "…", "standard_base_release_id": null,
  "actor_name": "…", "reason": "…",
  "items": [
    { "component_code": "BMS", "component_version": "1.4.0", "filename": "CustomerA_BMS.hex", "artifact_type": "HEX",
      "storage_reference": "s3://…", "sha256": "…", "controlled": true,
      "classification": "INTERNAL", "distribution_level": "CONTROLLED_EXTERNAL",
      "ai_access_policy": "DENY",
      "rules": [{ "recipient_type": "CUSTOMER", "purpose": "PRODUCTION",
                  "decision": "APPROVAL_REQUIRED", "recipient_code": "CUS-001" }] }
  ]
}
```

`STANDARD` takes `software_id` only; `APPLICATION` additionally takes `project_id`
and optionally a `standard_base_release_id`. Instead of `items` you may name one
`baseline_package_id`; declaring both or neither is rejected. Every association is verified against
the database at write time, so there is no client-side context digest to trust or
falsify.

## What happens inside one transaction

1. lock and verify software product, project, customer, standard base (all `ACTIVE`,
   not revoked);
2. create the `Release` row with `request_id` as its id;
3. create one `ReleaseComponent` per distinct component code;
4. create one `Artifact` per item plus its `ArtifactDistributionRule` rows;
5. freeze the first snapshot through `SnapshotService(commit=False)` — the same
   validation the standalone button uses, not a second implementation;
6. append `EVT-RASM-<hex>` naming the principal and the resulting `content_hash`;
7. commit once.

A retry with the same `request_id` returns the original receipt only when the
manifest, the associations and the actor all still match; otherwise
`assembly_request_conflict`.

## Error codes

| Code | Status | Meaning |
| --- | --- | --- |
| `invalid_assembly_request` | 422 | Body fails the closed schema |
| `manifest_incomplete:<filename>` | 422 | Controlled item without `sha256`, or an external item without a distribution rule |
| `duplicate_component_version` | 422 | Two items name one component code with different versions |
| `duplicate_distribution_rule` | 409 | The same recipient type, purpose and recipient code twice on one file |
| `software_inactive` | 409 | The software product is not `ACTIVE` |
| `snapshot_rejected:<reason>` | 422 | The shared freeze validation refused the assembled content |
| `software_not_found` | 404 | Unknown software product |
| `project_not_found` | 404 | Unknown project |
| `component_not_found:<code>` | 404 | Component code is not a known, active definition |
| `assembly_scope_required` | 403 | Caller lacks `SOFTWARE_MAINTAINER` on that software, or `CONTRIBUTOR` on that project |
| `standard_base_conflict` | 409 | Base is not a `STANDARD` release, or belongs to another software, or is revoked |
| `release_scope_conflict` | 409 | `STANDARD` with a project, or `APPLICATION` without one |
| `release_version_conflict` | 409 | Same software/type/scope already has this version |
| `assembly_request_conflict` | 409 | `request_id` reused with different content or a different actor |

## What this does not do

- It does not let one release borrow another release's snapshot. Each assembly
  freezes its own, so `snapshot.release_id` stays authoritative.
- It does not touch the existing strict `POST /api/v1/releases/application`
  (empty draft with a context digest). That path stays as reviewed; the assembly
  path is the one that carries content.
- `delta_type` is always `ADDED`: this creates a release, it does not amend one.
- It adds no table and no migration. The baseline package in the next step reuses
  the same manifest shape and the same call.
