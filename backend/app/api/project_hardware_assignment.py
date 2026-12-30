"""Opt-in private maintenance of project hardware assignments."""
from uuid import UUID
from fastapi import Query, APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.services.project_hardware_assignment import AssignHardware, assign_hardware, candidates

router = APIRouter(prefix="/api/v1", tags=["project hardware maintenance"])


@router.post("/project-hardware-assignments")
def create_assignment(body: AssignHardware, request: Request, response: Response,
                      db: Session = Depends(get_db)):
    receipt, created = assign_hardware(db, request, body)
    response.status_code = 201 if created else 200
    return receipt


@router.get("/project-hardware-assignments")
def available_hardware(request: Request, project_id: UUID, customer_id: UUID,
                       offset: int = Query(0, ge=0, le=100000), db: Session = Depends(get_db)):
    return candidates(db, request, project_id, customer_id, offset)
