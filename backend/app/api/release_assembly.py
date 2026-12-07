"""Single-transaction release assembly: manifest in, frozen snapshot out."""
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from app.actor import resolve_actor
from app.authorization import AuthorizationError, authorize_assembly
from app.core.db import get_db
from app.services.release_assembly import AssemblyError, AssemblyRelease, assemble_release

router = APIRouter(prefix="/api/v1", tags=["release assembly"])


@router.post("/releases/assembly", status_code=201)
def assemble(body: AssemblyRelease, request: Request, response: Response,
             db: Session = Depends(get_db)):
    """Create the release and freeze its first snapshot from one inline manifest.

    Every association is verified server-side; the receipt is the only trusted
    answer, and a retry with the same request id returns that same receipt.
    """
    try:
        authorize_assembly(request, db, body.software_id, body.project_id)
        actor = resolve_actor(request, body.actor_name)
    except AuthorizationError as exc:
        raise HTTPException(403, str(exc)) from exc
    except Exception as exc:  # actor resolution failures are authentication failures
        raise HTTPException(401, "actor_not_authenticated") from exc
    try:
        receipt, created = assemble_release(db, command=body, actor=actor)
    except AssemblyError as exc:
        db.rollback()
        raise HTTPException(exc.status_code, str(exc)) from exc
    response.status_code = 201 if created else 200
    return receipt
