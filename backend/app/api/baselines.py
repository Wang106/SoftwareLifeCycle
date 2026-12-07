"""Baseline package commands and reads."""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.actor import resolve_actor
from app.authorization import AuthorizationError, authorize_baseline_write
from app.core.db import get_db
from app.models.baseline import BaselinePackage, BaselinePackageItem
from app.models.core import SoftwareProduct
from app.services.baseline_package import (
    BaselineCreate, BaselineError, BaselineTransition, create_baseline, describe,
    freeze_baseline, retire_baseline,
)

router = APIRouter(prefix="/api/v1", tags=["baseline packages"])


def _software_of(db, baseline_no):
    baseline = db.scalar(select(BaselinePackage).where(BaselinePackage.baseline_no == baseline_no))
    if baseline is None:
        raise HTTPException(404, "baseline_not_found")
    return baseline.software_id


@router.post("/baselines", status_code=201)
def create(body: BaselineCreate, request: Request, response: Response,
           db: Session = Depends(get_db)):
    """Draft a baseline from declared items or from a standard release's frozen manifest."""
    try:
        authorize_baseline_write(request, db, body.software_id)
        actor = resolve_actor(request, body.actor_name)
    except AuthorizationError as exc:
        raise HTTPException(403, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(401, "actor_not_authenticated") from exc
    try:
        receipt, created = create_baseline(db, command=body, actor=actor)
    except BaselineError as exc:
        db.rollback()
        raise HTTPException(exc.status_code, str(exc)) from exc
    response.status_code = 201 if created else 200
    return receipt


@router.post("/baselines/{baseline_no}/freeze")
def freeze(baseline_no: str, body: BaselineTransition, request: Request, response: Response,
           db: Session = Depends(get_db)):
    """Fix the baseline digest. After this the template can be copied, never edited."""
    software_id = _software_of(db, baseline_no)
    try:
        authorize_baseline_write(request, db, software_id)
        actor = resolve_actor(request, body.actor_name)
    except AuthorizationError as exc:
        raise HTTPException(403, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(401, "actor_not_authenticated") from exc
    try:
        receipt, created = freeze_baseline(db, baseline_no=baseline_no, command=body, actor=actor)
    except BaselineError as exc:
        db.rollback()
        raise HTTPException(exc.status_code, str(exc)) from exc
    response.status_code = 201 if created else 200
    return receipt


@router.post("/baselines/{baseline_no}/retire")
def retire(baseline_no: str, body: BaselineTransition, request: Request, response: Response,
           db: Session = Depends(get_db)):
    """Withdraw a frozen baseline from further use. Existing uses keep their record."""
    software_id = _software_of(db, baseline_no)
    try:
        authorize_baseline_write(request, db, software_id)
        actor = resolve_actor(request, body.actor_name)
    except AuthorizationError as exc:
        raise HTTPException(403, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(401, "actor_not_authenticated") from exc
    try:
        receipt, created = retire_baseline(db, baseline_no=baseline_no, command=body, actor=actor)
    except BaselineError as exc:
        db.rollback()
        raise HTTPException(exc.status_code, str(exc)) from exc
    response.status_code = 201 if created else 200
    return receipt


@router.get("/baselines")
def list_baselines(software_id: uuid.UUID | None = Query(default=None),
                   status: str | None = Query(default=None),
                   limit: int = Query(default=50, ge=1, le=200),
                   db: Session = Depends(get_db)):
    if status is not None and status not in ("DRAFT", "FROZEN", "RETIRED"):
        raise HTTPException(422, "invalid_status_filter")
    query = select(BaselinePackage).order_by(BaselinePackage.baseline_no.desc()).limit(limit)
    if software_id is not None:
        query = query.where(BaselinePackage.software_id == software_id)
    if status is not None:
        query = query.where(BaselinePackage.status == status)
    rows = db.scalars(query).all()
    counts = {
        row.baseline_no: db.query(BaselinePackageItem).filter(
            BaselinePackageItem.baseline_id == row.id).count()
        for row in rows
    }
    return {"items": [describe(row, counts[row.baseline_no]) for row in rows]}


@router.get("/baselines/{baseline_no}")
def show(baseline_no: str, db: Session = Depends(get_db)):
    baseline = db.scalar(select(BaselinePackage).where(BaselinePackage.baseline_no == baseline_no))
    if baseline is None:
        raise HTTPException(404, "baseline_not_found")
    items = db.scalars(select(BaselinePackageItem)
                       .where(BaselinePackageItem.baseline_id == baseline.id)
                       .order_by(BaselinePackageItem.item_no)).all()
    software = db.get(SoftwareProduct, baseline.software_id)
    return {**describe(baseline, len(items)),
            "software_code": software.code if software else None,
            "items": [{"component_code": item.component_code,
                       "component_version": item.component_version,
                       "filename": item.filename, "artifact_type": item.artifact_type,
                       "sha256": item.sha256, "classification": item.classification,
                       "distribution_level": item.distribution_level,
                       "ai_access_policy": item.ai_access_policy} for item in items]}
