import inspect

from app.main import app
from app.security_roles import ALL_ROLES
from app.write_contracts import PROJECT_HARDWARE_CONTRACTS, PRIVATE_UPLOAD_CONTRACTS, ASR_COMPONENT_DECLARATION_CONTRACTS, ASR_CREATION_CONTRACTS, WRITE_CONTRACTS, SESSION_CONTROL_CONTRACTS, ADMIN_CONTROL_CONTRACTS, PRODUCTION_APPROVAL_CONTRACTS


SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def registered_write_routes():
    return {
        (method, route.path)
        for route in app.routes
        for method in getattr(route, "methods", set()) - SAFE_METHODS
    }


def test_every_registered_write_route_has_exactly_one_reviewed_contract():
    assert not set(WRITE_CONTRACTS) & set(SESSION_CONTROL_CONTRACTS)
    assert not set(ADMIN_CONTROL_CONTRACTS) & (set(WRITE_CONTRACTS) | set(SESSION_CONTROL_CONTRACTS))
    assert not set(PRODUCTION_APPROVAL_CONTRACTS) & (set(WRITE_CONTRACTS) | set(SESSION_CONTROL_CONTRACTS) | set(ADMIN_CONTROL_CONTRACTS))
    assert not set(ASR_CREATION_CONTRACTS) & (set(WRITE_CONTRACTS) | set(SESSION_CONTROL_CONTRACTS) | set(ADMIN_CONTROL_CONTRACTS) | set(PRODUCTION_APPROVAL_CONTRACTS))
    assert not set(ASR_COMPONENT_DECLARATION_CONTRACTS) & (set(WRITE_CONTRACTS) | set(SESSION_CONTROL_CONTRACTS) | set(ADMIN_CONTROL_CONTRACTS) | set(PRODUCTION_APPROVAL_CONTRACTS) | set(ASR_CREATION_CONTRACTS))
    existing = set(ASR_COMPONENT_DECLARATION_CONTRACTS) | set(WRITE_CONTRACTS) | set(SESSION_CONTROL_CONTRACTS) | set(ADMIN_CONTROL_CONTRACTS) | set(PRODUCTION_APPROVAL_CONTRACTS) | set(ASR_CREATION_CONTRACTS)
    assert not set(PRIVATE_UPLOAD_CONTRACTS) & existing
    existing |= set(PRIVATE_UPLOAD_CONTRACTS)
    assert not set(PROJECT_HARDWARE_CONTRACTS) & existing
    assert set(PROJECT_HARDWARE_CONTRACTS) == {("POST", "/api/v1/project-hardware-assignments")}
    assert existing | set(PROJECT_HARDWARE_CONTRACTS) == registered_write_routes()


def test_current_write_contracts_remain_non_public_and_explicitly_protected():
    assert WRITE_CONTRACTS
    for contract in WRITE_CONTRACTS.values():
        assert contract.public_exposure == "READ_ONLY_BLOCKED"
        assert contract.authentication == "OIDC_WHEN_ENABLED"
        assert contract.authorization == "SCOPED_WHEN_OIDC"
        assert contract.actor_binding in {"AUTHENTICATED_WHEN_OIDC", "NO_ACTOR_SINK"}
        if contract.audit == "ATOMIC_APPEND":
            assert contract.actor_binding == "AUTHENTICATED_WHEN_OIDC"
        else:
            assert contract.actor_binding == "NO_ACTOR_SINK"
        assert contract.actor_source in {"NONE", "DECLARED_OPTIONAL", "DECLARED_REQUIRED"}
        assert contract.audit in {"NONE", "ATOMIC_APPEND"}
        assert contract.idempotency in {"NONE", "REQUEST_ID"}
        assert contract.concurrency in {"NONE", "ROW_LOCK"}
        assert contract.planned_roles
        assert contract.planned_roles <= ALL_ROLES
        assert contract.known_gap.strip()


def test_every_write_route_invokes_a_scoped_authorization_guard():
    for route in app.routes:
        if any((method, route.path) in WRITE_CONTRACTS for method in getattr(route, "methods", set())):
            assert "authorize_" in inspect.getsource(route.endpoint), route.path


def test_every_audited_write_route_resolves_a_trusted_actor():
    routes = {
        (method, route.path): route
        for route in app.routes
        for method in getattr(route, "methods", set()) - SAFE_METHODS
    }
    for key, contract in WRITE_CONTRACTS.items():
        if contract.audit == "ATOMIC_APPEND":
            assert "resolve_actor" in inspect.getsource(routes[key].endpoint), key


def test_session_controls_have_explicit_self_authentication_and_atomic_audit_contracts():
    assert len(SESSION_CONTROL_CONTRACTS) == 2
    for contract in SESSION_CONTROL_CONTRACTS.values():
        assert contract.authentication == 'OIDC_REQUIRED'
        assert contract.authorization == 'ACTIVE_USER_SELF_AND_TOKEN'
        assert contract.public_exposure == 'AUTHENTICATED_METADATA_ONLY'
        assert contract.audit == 'ATOMIC_APPEND'
        assert contract.concurrency == 'PRINCIPAL_ROW_LOCK'
    for route in app.routes:
        if any((method, route.path) in SESSION_CONTROL_CONTRACTS for method in getattr(route, 'methods', set())):
            assert 'active_user' in inspect.getsource(route.endpoint)
            assert 'audit(' in inspect.getsource(route.endpoint)


def test_admin_status_contract_is_independently_authenticated_audited_and_read_only_blocked():
    assert len(ADMIN_CONTROL_CONTRACTS) == 7
    for contract in ADMIN_CONTROL_CONTRACTS.values():
        assert contract.authentication == 'OIDC_REQUIRED'
        assert contract.authorization == 'ACTIVE_PLATFORM_ADMIN'
        assert contract.public_exposure == 'READ_ONLY_BLOCKED'
        assert contract.audit == 'ATOMIC_APPEND'
        assert contract.idempotency == 'EVENT_NO_EXACT_REQUEST_AND_ADMIN'
    assert {key[1]: value.precondition for key, value in ADMIN_CONTROL_CONTRACTS.items()} == {
        '/api/v1/security/admin/global-roles': 'ACTIVE_CONFIGURED_ISSUER_RECIPIENT_AND_NEW_GLOBAL_ROLE',
        '/api/v1/security/admin/global-roles/{grant_id}/status': 'EXPECTED_GLOBAL_ROLE_STATUS_AND_RETAIN_EFFECTIVE_ADMIN',
        '/api/v1/security/admin/memberships/{scope}': 'ACTIVE_CONFIGURED_ISSUER_NON_ADMIN_RECIPIENT_AND_NEW_EXACT_ROLE',
        '/api/v1/security/admin/memberships/{scope}/{membership_id}/status': 'EXPECTED_MEMBERSHIP_STATUS',
        '/api/v1/security/admin/principals': 'CONFIGURED_ISSUER_AND_NEW_UUID_AND_SUBJECT',
        '/api/v1/security/admin/principals/email': 'INTRANET_PILOT_COMPANY_DOMAIN_AND_NEW_EMAIL',
        '/api/v1/security/admin/principals/{principal_id}/status': 'EXPECTED_PRINCIPAL_STATUS_AND_NO_PLATFORM_ADMIN_GRANT',
    }
    for route in app.routes:
        if any((method, route.path) in ADMIN_CONTROL_CONTRACTS for method in getattr(route, 'methods', set())):
            source = inspect.getsource(route.endpoint)
            assert 'active_admin(' in source and 'resolve_actor(' in source
            assert 'AuditEventService(db).record' in source


def test_operator_protocol_is_separate_from_http_and_explicitly_infrastructure_authorized():
    from pathlib import Path
    from app.write_contracts import OPERATOR_CONTROL_CONTRACTS
    assert set(OPERATOR_CONTROL_CONTRACTS)=={'bootstrap','bootstrap-email','recover'}
    for contract in OPERATOR_CONTROL_CONTRACTS.values():
        assert contract.public_exposure=='NO_HTTP_ROUTE_OR_STARTUP_INVOCATION'
        assert contract.authentication=='INFRASTRUCTURE_CONTEXT_NOT_OIDC_HUMAN'
        assert contract.audit=='ATOMIC_APPEND'
        assert contract.approval_reference=='DECLARED_EXTERNAL_APPROVAL_NOT_AUTOMATICALLY_VERIFIED'
        assert contract.target_binding=='DATABASE_SCHEMA_ROLE_AND_PROVIDER_FINGERPRINT'
    assert 'admin_operator' not in Path('entrypoint.sh').read_text()
    assert not any('bootstrap' in path or 'recover' in path or 'operator' in path for _,path in registered_write_routes())


def test_production_approval_has_separate_required_dual_person_contract():
    assert set(PRODUCTION_APPROVAL_CONTRACTS) == {
        ('POST', '/api/v1/authorizations/{authorization_no}/approval')}
    contract = next(iter(PRODUCTION_APPROVAL_CONTRACTS.values()))
    assert contract.authentication == 'OIDC_REQUIRED'
    assert contract.authorization == 'ACTIVE_USER_EXACT_PROJECT_PRODUCTION_AUTHORITY_NOT_CREATOR'
    assert contract.actor_binding == 'AUTHENTICATED_PRINCIPAL'
    assert contract.public_exposure == 'READ_ONLY_BLOCKED'
    assert contract.audit == 'ATOMIC_APPEND'
    assert contract.idempotency == 'REQUEST_UUID_EXACT_TARGET_ACTOR_CONTEXT_AND_REASON'
    assert contract.concurrency == 'ADMIN_TRANSACTION_GATE_AND_PRINCIPAL_MEMBERSHIP_CHAIN_ROW_LOCKS'
    assert contract.precondition == 'DRAFT_TRUSTED_CREATOR_DISTINCT_APPROVER_AND_UNREVOKED_FROZEN_CHAIN'


def test_asr_creation_is_one_strict_independent_contract():
    # Fourteen UI command families already span twenty-one legacy HTTP routes.
    assert len(WRITE_CONTRACTS) == 33
    assert len(SESSION_CONTROL_CONTRACTS) == 2
    assert len(ADMIN_CONTROL_CONTRACTS) == 7
    assert set(ASR_CREATION_CONTRACTS) == {('POST', '/api/v1/releases/application')}
    contract = ASR_CREATION_CONTRACTS[('POST', '/api/v1/releases/application')]
    assert contract.authentication == 'OIDC_REQUIRED'
    assert contract.authorization == 'ACTIVE_USER_EXACT_PROJECT_CONTRIBUTOR_AND_SOFTWARE_VISIBILITY'
    assert contract.actor_binding == 'AUTHENTICATED_PRINCIPAL'
    assert contract.public_exposure == 'READ_ONLY_BLOCKED'
    assert contract.audit == 'ATOMIC_APPEND'
    assert contract.idempotency == 'REQUEST_UUID_EXACT_CONTENT_CONTEXT_AND_ACTOR'
    assert contract.precondition == 'ACTIVE_PARENTS_UNREVOKED_STANDARD_AND_REVIEWED_CONTEXT'


def test_private_upload_contracts_are_exact_and_do_not_add_grants_or_ordinary_commands():
    assert set(PRIVATE_UPLOAD_CONTRACTS) == {
        ('POST', '/api/v1/private-uploads/reservations'),
        ('PUT', '/api/v1/private-uploads/{request_id}/content'),
    }
    assert len(WRITE_CONTRACTS) == 33
    for contract in PRIVATE_UPLOAD_CONTRACTS.values():
        assert contract.authentication == 'OIDC_REQUIRED_UNEXPIRED_TOKEN'
        assert contract.authorization == 'ACTIVE_USER_PROJECT_CONTRIBUTOR_SOFTWARE_VISIBILITY_EXACT_PRIVATE_COMPONENT'
        assert contract.public_exposure == 'DEFAULT_OFF_READ_ONLY_BLOCKED'
        assert contract.audit == 'ATOMIC_APPEND_PER_DURABLE_PHASE'
        assert contract.recovery == 'ORIGINAL_PRIVATE_RECEIPT_NO_AUTOMATIC_RETRANSMISSION'
    assert PRIVATE_UPLOAD_CONTRACTS[('PUT','/api/v1/private-uploads/{request_id}/content')].idempotency == 'SINGLE_DURABLE_ATTEMPT_NO_RECEIVE_REPLAY'
