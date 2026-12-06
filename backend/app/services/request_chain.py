"""State transitions for the four application-request chains.

One transition is one atomic write: lock the row, guard the current status, prove
the actor is not the recorded initiator, then append exactly one audit event keyed
by the caller's request_id. A replay of the same request_id returns the original
result instead of a second transition.

Separation of duties is derived from the audit trail rather than a new column: the
initiator is whoever recorded the creating event. Rows that predate an audit
trail have no initiator on record, so the transition is allowed and carries
``separation_basis="no_initiator_recorded"`` in its payload. That is deliberate:
refusing every legacy row would block the chain, and silently pretending the rule
was checked would be worse.
"""
import uuid

from sqlalchemy import select

from app.actor import ActorContext, audit_actor_matches
from app.models.audit import AuditEvent
from app.services.audit import AuditEventService

INITIATOR_ACTIONS = ("CREATE_DRAFT", "CREATE", "DECLARE", "CREATE_REQUEST")


class TransitionError(ValueError):
    def __init__(self, detail, status_code=409):
        super().__init__(detail)
        self.status_code = status_code


def initiator_principals(db, entity_id):
    rows = db.scalars(
        select(AuditEvent)
        .where(AuditEvent.entity_id == entity_id, AuditEvent.action.in_(INITIATOR_ACTIONS))
        .order_by(AuditEvent.occurred_at, AuditEvent.id)
    ).all()
    return [row.actor_principal_id for row in rows if row.actor_principal_id]


def separation_payload(db, entity_id, actor: ActorContext):
    initiators = initiator_principals(db, entity_id)
    if not initiators:
        return {"separation_basis": "no_initiator_recorded"}
    if actor.principal_id is not None and actor.principal_id in initiators:
        raise TransitionError("separation_of_duties", 403)
    return {"separation_basis": "distinct_actor", "initiator_count": len(initiators)}


def replay(db, entity_id, event_no, request_content, actor: ActorContext):
    """Return the recorded event for an identical replay, or raise on mismatched reuse."""
    event = db.scalar(select(AuditEvent).where(
        AuditEvent.event_no == event_no, AuditEvent.entity_id == entity_id))
    if event is None:
        return None
    if not audit_actor_matches(event, actor) or event.payload_json.get("request") != request_content:
        raise TransitionError("request_id already used for different or legacy content")
    return event


def apply_transition(
    db,
    *,
    row,
    entity_type,
    entity_ref,
    request_id,
    event_prefix,
    event_type,
    action,
    allowed_from,
    target_status,
    actor: ActorContext,
    reason,
    request_content,
    summary,
    extra_payload=None,
    attrs=None,
):
    """Move one row to ``target_status`` and append its audit event, or replay."""
    event_no = f"{event_prefix}{uuid.UUID(str(request_id)).hex}"
    if not hasattr(row, "status"):
        raise TransitionError("entity has no status", 400)

    if row.status == target_status:
        recorded = replay(db, row.id, event_no, request_content, actor)
        if recorded is None:
            raise TransitionError(f"already {target_status.lower()}")
        return row, False

    recorded = replay(db, row.id, event_no, request_content, actor)
    if recorded is not None:
        return row, False

    if row.status not in allowed_from:
        raise TransitionError(f"{row.status.lower()} cannot transition to {target_status.lower()}")

    payload = dict(extra_payload or {})
    payload.update(separation_payload(db, row.id, actor))
    payload["request"] = request_content
    payload["from_status"] = row.status
    payload["to_status"] = target_status

    row.status = target_status
    for name, value in (attrs or {}).items():
        setattr(row, name, value)
    db.flush()
    AuditEventService(db).record(
        event_no=event_no,
        event_type=event_type,
        action=action,
        entity_type=entity_type,
        entity_id=row.id,
        entity_ref=entity_ref,
        summary=summary[:240],
        detail=reason,
        payload=payload,
        **actor.audit_fields(),
    )
    db.commit()
    db.refresh(row)
    return row, True
