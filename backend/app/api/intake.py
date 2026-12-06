"""The two organization entry points: a customer and a project under it.

Both are ordinary audited writes, but who may run them is deliberately narrow:
a platform administrator, or a ``PROJECT_ADMIN`` that already administers a
project. A project administrator may only create a project inside its own
customer, so holding the role somewhere never becomes a licence to write anywhere.
"""
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from app.actor import resolve_actor
from app.authorization import (
    AuthorizationError,
    authorize_customer_creation,
    authorize_project_creation,
)
from app.core.db import get_db
from app.services.intake import (
    CustomerInput,
    IntakeError,
    ProjectInput,
    create_customer,
    create_project,
)

router = APIRouter(prefix="/api/v1", tags=["organization intake"])


@router.post("/customers", status_code=201)
def add_customer(
    data: CustomerInput,
    response: Response,
    request: Request,
    db: Session = Depends(get_db),
):
    try:
        authorize_customer_creation(request, db)
        actor = resolve_actor(request, data.actor_name)
        row, created = create_customer(db, data, actor)
        db.commit()
        db.refresh(row)
        response.status_code = 201 if created else 200
        return {"customer_id": str(row.id), "code": row.code, "status": row.status,
                "created": created}
    except (IntakeError, AuthorizationError) as exc:
        db.rollback()
        raise HTTPException(getattr(exc, "status_code", 403), str(exc)) from exc


@router.post("/projects", status_code=201)
def add_project(
    data: ProjectInput,
    response: Response,
    request: Request,
    db: Session = Depends(get_db),
):
    try:
        authorize_project_creation(request, db, data.customer_id)
        actor = resolve_actor(request, data.actor_name)
        row, created = create_project(db, data, actor)
        db.commit()
        db.refresh(row)
        response.status_code = 201 if created else 200
        return {"project_id": str(row.id), "project_code": row.project_code,
                "status": row.status, "created": created}
    except (IntakeError, AuthorizationError) as exc:
        db.rollback()
        raise HTTPException(getattr(exc, "status_code", 403), str(exc)) from exc
