"""Opt-in private maintenance of project hardware assignments."""
from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.services.project_hardware_assignment import AssignHardware, assign_hardware

router = APIRouter(prefix="/api/v1", tags=["project hardware maintenance"])


@router.post("/project-hardware-assignments")
def create_assignment(body: AssignHardware, request: Request, response: Response,
                      db: Session = Depends(get_db)):
    receipt, created = assign_hardware(db, request, body)
    response.status_code = 201 if created else 200
    return receipt
