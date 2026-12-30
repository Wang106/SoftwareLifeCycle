from app.api.private_uploads import router as private_upload_router
from app.api.application_component_declaration import router as application_component_declaration_router
from app.api.application_release_creation import router as application_release_creation_router
from app.api.release_assembly import router as release_assembly_router
from app.api.baselines import router as baselines_router
from app.api.release_demo import router as release_demo_router
from app.api.admin_principals import router as admin_principals_router
from app.api.global_roles import router as global_roles_router
from app.api.admin_grants import router as admin_grants_router
from app.api.principal_admin import router as principal_admin_router
from app.api.membership_registration import router as membership_registration_router
from app.api.membership_admin import router as membership_admin_router
from app.api.compatibility_reads import router as compatibility_reads_router
from app.api.manufacturing_views import router as manufacturing_views_router
from app.api.organization_views import router as organization_views_router
from app.api.issue_views import router as issue_views_router
from app.api.change_views import router as change_views_router
from app.api.change_coverage_views import router as change_coverage_views_router
from app.api.change_catalog import router as change_catalog_router
from app.api.release_catalog import router as release_catalog_router
from app.api.asr_readiness import router as asr_readiness_router
from app.api.asr_passport import router as asr_passport_router
from app.api.snapshot_comparison_views import router as snapshot_comparison_views_router
from app.api.snapshot_views import router as snapshot_views_router
from app.api.asr_policy import router as asr_policy_router
from app.api.asr_components import router as asr_components_router
from app.api.standard_release_views import router as standard_views_router
from app.api.asr_evidence import router as asr_evidence_router
from app.api.release_evidence import router as release_evidence_router
from app.api.current_identity import router as current_identity_router
from app.api.browser_sessions import router as browser_sessions_router
import re
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from app.api.releases import router as releases_router
from app.api.dashboard import router as dashboard_router
from app.api.approvals import router as approvals_router
from app.api.project_hardware_assignment import router as hardware_assignment_router
from app.api.private_distribution_selection import router as private_distribution_selection_router
from app.api.private_evidence_selection import router as private_evidence_selection_router
from app.api.distribution import router as distribution_router
from app.api.production import router as production_router
from app.api.activity import router as activity_router
from app.api.change_lifecycle import router as change_lifecycle_router
from app.api.search import router as search_router
from app.api.organizations import router as organizations_router
from app.api.impact import router as impact_router
from app.api.snapshots import router as snapshots_router
from app.api.release_matrix import router as release_matrix_router
from app.api.change_coverage import router as change_coverage_router
from app.api.dvp_catalog import router as dvp_catalog_router
from app.api.testing_releases import router as test_releases_router
from app.api.resources import router as resources_router
from app.api.distribution_catalog import router as distribution_catalog_router
from app.api.production_catalog import router as production_catalog_router
from app.api.governance_catalog import router as governance_catalog_router
from app.api.revocations import router as revocations_router
from app.api.intake import router as intake_router
from app.api.governance_reads import router as governance_reads_router
from app.core.config import settings
from app.core.db import engine
from app.auth import AuthenticationError, authenticate_write_request
from app.authorization import AuthorizationError

APP_VERSION = "0.18.50"

app = FastAPI(title="SoftwareLifeCycle API", version=APP_VERSION)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


@app.exception_handler(AuthorizationError)
async def authorization_error_handler(_request: Request, exc: AuthorizationError):
    return JSONResponse(
        status_code=status.HTTP_403_FORBIDDEN,
        content={"detail": str(exc)},
    )
app.include_router(releases_router, prefix="/api/v1")
app.include_router(dashboard_router)
app.include_router(release_demo_router)
app.include_router(release_catalog_router)
app.include_router(change_catalog_router)
app.include_router(issue_views_router)
app.include_router(change_views_router)
app.include_router(change_coverage_views_router)
app.include_router(asr_evidence_router)
app.include_router(release_evidence_router)
app.include_router(standard_views_router)
app.include_router(asr_components_router)
app.include_router(asr_policy_router)
app.include_router(asr_passport_router)
app.include_router(asr_readiness_router)
app.include_router(approvals_router)
app.include_router(private_distribution_selection_router)
app.include_router(hardware_assignment_router)
app.include_router(private_evidence_selection_router)
app.include_router(distribution_router)
app.include_router(production_router)
app.include_router(change_lifecycle_router)
app.include_router(activity_router)
app.include_router(search_router)
app.include_router(organizations_router)
app.include_router(compatibility_reads_router)
app.include_router(organization_views_router)
app.include_router(manufacturing_views_router)
app.include_router(impact_router)
app.include_router(snapshot_comparison_views_router)
app.include_router(snapshot_views_router)
app.include_router(snapshots_router)
app.include_router(release_matrix_router)
app.include_router(change_coverage_router)
app.include_router(dvp_catalog_router)
app.include_router(test_releases_router)
app.include_router(resources_router)
app.include_router(distribution_catalog_router)
app.include_router(production_catalog_router)
app.include_router(governance_catalog_router)
app.include_router(revocations_router)
app.include_router(intake_router)
app.include_router(release_assembly_router)
app.include_router(baselines_router)
app.include_router(governance_reads_router)
app.include_router(current_identity_router)
app.include_router(browser_sessions_router)
app.include_router(membership_admin_router)
app.include_router(admin_grants_router)
app.include_router(principal_admin_router)
app.include_router(admin_principals_router)
app.include_router(membership_registration_router)
app.include_router(global_roles_router)
app.include_router(application_release_creation_router)
app.include_router(application_component_declaration_router)
app.include_router(private_upload_router)


@app.middleware("http")
async def read_only_guard(request: Request, call_next):
    is_write = request.method not in {"GET", "HEAD", "OPTIONS"}
    is_identity_read = request.method in {"GET", "HEAD"} and request.url.path.rstrip('/') in {
        "/api/v1/security/me", "/api/v1/security/me/grants",
    }
    path = request.url.path.rstrip('/')
    is_session_control = request.method == 'POST' and (path == '/api/v1/security/me/browser-sessions' or
        re.fullmatch(r'/api/v1/security/me/browser-sessions/[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}/revoke', path) is not None)
    is_admin_control = path.startswith("/api/v1/security/admin/")
    is_batch_correction_context = request.method in {'GET', 'HEAD'} and re.fullmatch(
        r'/api/v1/deployments/[^/]+/batches/[^/]+/correction-context', path) is not None
    is_changeover_correction_context = request.method in {'GET', 'HEAD'} and re.fullmatch(
        r'/api/v1/deployments/[^/]+/changeovers/[^/]+/correction-context', path) is not None
    is_authorization_approval = re.fullmatch(
        r'/api/v1/authorizations/[^/]+/(?:approval-context|approval|approval-receipts/[^/]+)', path) is not None
    is_distribution_selection = path.startswith(('/api/v1/selection-context/', '/api/v1/evidence-selection-context/'))
    is_asr_creation = path.startswith('/api/v1/application-release-creation/') or (
        request.method == 'POST' and path == '/api/v1/releases/application')
    is_asrc = path.startswith('/api/v1/application-component-declaration/') or path == '/api/v1/application-component-declarations'
    is_upload = path == '/api/v1/private-uploads' or path.startswith('/api/v1/private-uploads/')
    is_hardware_assignment = path == "/api/v1/project-hardware-assignments"
    is_private = is_hardware_assignment or is_upload or is_asrc or is_asr_creation or is_distribution_selection or is_identity_read or is_session_control or is_admin_control or is_batch_correction_context or is_changeover_correction_context or is_authorization_approval
    private_headers = {"Cache-Control": "private, no-store", "Pragma": "no-cache", "Vary": "Authorization"}
    if is_hardware_assignment or is_asrc or is_upload:
        private_headers['Vary'] += ', X-Browser-Session'
    if settings.read_only_mode and is_write and not is_session_control:
        return JSONResponse(
            status_code=status.HTTP_403_FORBIDDEN,
            content={"detail": "read_only_mode"},
            headers=private_headers if is_private else None,
        )
    if is_hardware_assignment and not settings.project_hardware_assignment_enabled:
        return JSONResponse(status_code=403, content={"detail": "hardware_assignment_disabled"}, headers=private_headers)
    if is_upload and not settings.private_upload_http_enabled:
        return JSONResponse(status_code=403, content={'detail':'private_upload_disabled'}, headers=private_headers)
    if is_asrc and not settings.application_component_declaration_enabled:
        return JSONResponse(status_code=403, content={'detail':'asrc_disabled'}, headers=private_headers)
    if is_private and settings.auth_mode != "oidc":
        return JSONResponse(status_code=401, content={"detail": "oidc_not_enabled"},
                            headers={**private_headers, "WWW-Authenticate": "Bearer"})
    if (is_write and settings.auth_mode == "oidc") or is_private:
        try:
            await run_in_threadpool(authenticate_write_request, request, settings)
        except AuthenticationError as exc:
            return JSONResponse(
                status_code=status.HTTP_401_UNAUTHORIZED,
                content={"detail": str(exc)},
                headers={"WWW-Authenticate": "Bearer", **(private_headers if is_private else {})},
            )
    response = await call_next(request)
    if is_private:
        response.headers["Cache-Control"] = private_headers["Cache-Control"]
        response.headers["Pragma"] = private_headers["Pragma"]
        vary = response.headers.get("Vary", "")
        if "authorization" not in {part.strip().lower() for part in vary.split(',')}:
            response.headers["Vary"] = (vary + ", Authorization").lstrip(', ')
        if is_hardware_assignment or is_upload or is_asrc or is_asr_creation or is_distribution_selection or is_identity_read or is_admin_control or is_batch_correction_context or is_changeover_correction_context or is_authorization_approval:
            response.headers['Vary'] += ', X-Browser-Session'
    return response

@app.get("/health")
def health():
    return {"status": "ok", "version": APP_VERSION}


@app.get("/health/live")
def liveness():
    return {"status": "ok", "version": APP_VERSION}


@app.get("/health/ready")
def readiness():
    try:
        with engine.connect() as connection:
            revision = connection.execute(
                text("SELECT version_num FROM alembic_version")
            ).scalar_one()
    except SQLAlchemyError:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"status": "not_ready", "reason": "database_unavailable"},
        )

    if revision != settings.required_db_revision:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "status": "not_ready",
                "reason": "database_revision_mismatch",
                "database_revision": revision,
                "required_revision": settings.required_db_revision,
            },
        )

    return {
        "status": "ready",
        "version": APP_VERSION,
        "database_revision": revision,
    }


# Last added user middleware observes read-only/auth guard rejections too.
# Starlette ServerErrorMiddleware still wraps it; pre-response errors have status 0.
# Default off; enabling this in any deployed environment is a separate operator step.
from app.ops.request_telemetry import RequestTelemetryMiddleware

app.add_middleware(
    RequestTelemetryMiddleware,
    enabled=settings.request_telemetry_enabled,
    route_templates=tuple(route.path for route in app.routes if hasattr(route, "path")),
)
