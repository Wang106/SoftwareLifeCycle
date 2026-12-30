"""Explicit security and consistency inventory for every registered write route.

This module is descriptive: it does not grant access or replace runtime guards.
Tests keep the inventory synchronized with FastAPI so a new write route cannot be
added without an explicit review of identity, authorization, audit, idempotency
and concurrency behavior.
"""

from dataclasses import dataclass
from typing import Literal

from app.security_roles import ALL_ROLES


ActorSource = Literal["NONE", "DECLARED_OPTIONAL", "DECLARED_REQUIRED"]
AuditGuarantee = Literal["NONE", "ATOMIC_APPEND"]
IdempotencyGuarantee = Literal["NONE", "REQUEST_ID"]
ConcurrencyGuarantee = Literal["NONE", "ROW_LOCK"]


@dataclass(frozen=True)
class WriteContract:
    operation: str
    scope: str
    actor_source: ActorSource
    audit: AuditGuarantee
    idempotency: IdempotencyGuarantee
    concurrency: ConcurrencyGuarantee
    planned_roles: frozenset[str]
    known_gap: str
    authentication: Literal["OIDC_WHEN_ENABLED"] = "OIDC_WHEN_ENABLED"
    authorization: Literal["SCOPED_WHEN_OIDC"] = "SCOPED_WHEN_OIDC"
    actor_binding: Literal["AUTHENTICATED_WHEN_OIDC", "NO_ACTOR_SINK"] = "AUTHENTICATED_WHEN_OIDC"
    public_exposure: Literal["READ_ONLY_BLOCKED"] = "READ_ONLY_BLOCKED"


WRITE_CONTRACTS: dict[tuple[str, str], WriteContract] = {
    ("POST", "/api/v1/releases/{target_id}/revocations"): WriteContract(
        operation="Permanently revoke a release chain",
        scope="release and effective release decision",
        actor_source="NONE", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="ROW_LOCK", planned_roles=frozenset({"DISTRIBUTION_AUTHORITY"}),
        known_gap="Browser submission remains disabled; backend command is permanent.",
    ),
    ("POST", "/api/v1/deliveries/{target_id}/revocations"): WriteContract(
        operation="Permanently revoke a delivery package chain",
        scope="release and delivery package",
        actor_source="NONE", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="ROW_LOCK", planned_roles=frozenset({"DISTRIBUTION_AUTHORITY"}),
        known_gap="Browser submission remains disabled; backend command is permanent.",
    ),
    ("POST", "/api/v1/distributions/{target_id}/revocations"): WriteContract(
        operation="Permanently revoke a distribution chain",
        scope="release, delivery package and distribution",
        actor_source="NONE", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="ROW_LOCK", planned_roles=frozenset({"PRODUCTION_AUTHORITY"}),
        known_gap="Browser submission remains disabled; backend command is permanent.",
    ),
    ("POST", "/api/v1/authorizations/{target_id}/revocations"): WriteContract(
        operation="Permanently revoke a production authorization",
        scope="release, delivery package, distribution and authorization",
        actor_source="NONE", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="ROW_LOCK", planned_roles=frozenset({"PRODUCTION_AUTHORITY"}),
        known_gap="Browser submission remains disabled; backend command is permanent.",
    ),
    ("POST", "/api/v1/customers"): WriteContract(
        operation="Create a customer",
        scope="new customer row, no existing project",
        actor_source="DECLARED_REQUIRED", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="NONE", planned_roles=frozenset({"PROJECT_ADMIN", "PLATFORM_ADMIN"}),
        known_gap="The code is unique, so two simultaneous attempts race on the index, not on a lock.",
    ),
    ("POST", "/api/v1/projects"): WriteContract(
        operation="Create a project under a customer",
        scope="new project row and its existing customer",
        actor_source="DECLARED_REQUIRED", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="NONE", planned_roles=frozenset({"PROJECT_ADMIN", "PLATFORM_ADMIN"}),
        known_gap="A project administrator is scoped to its own customer; two administrators of one customer race on the code index.",
    ),
    ("POST", "/api/v1/changes"): WriteContract(
        operation="Draft a software change request",
        scope="change request and its project",
        actor_source="NONE", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="ROW_LOCK", planned_roles=frozenset({"CHANGE_REQUESTER"}),
        known_gap="A project administrator is not accepted here; drafting stays with CHANGE_REQUESTER.",
    ),
    ("POST", "/api/v1/changes/{change_no}/close"): WriteContract(
        operation="Close a software change request",
        scope="change request and its project",
        actor_source="NONE", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="ROW_LOCK", planned_roles=frozenset({"CHANGE_CLOSER"}),
        known_gap="Change requests are still created by seed data, so the paired start step does not exist.",
    ),
    ("POST", "/api/v1/testing/releases/{test_release_no}/receive"): WriteContract(
        operation="Record test-release acceptance",
        scope="test release and its release",
        actor_source="NONE", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="ROW_LOCK", planned_roles=frozenset({"TEST_OWNER"}),
        known_gap="No browser form submits this transition yet.",
    ),
    ("POST", "/api/v1/testing/releases/{test_release_no}/close"): WriteContract(
        operation="Close a test release",
        scope="test release and its release",
        actor_source="NONE", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="ROW_LOCK", planned_roles=frozenset({"TEST_OWNER"}),
        known_gap="No browser form submits this transition yet.",
    ),
    ("POST", "/api/v1/releases/{release_id}/effect"): WriteContract(
        operation="Make a release effective",
        scope="release and the effective release decision",
        actor_source="NONE", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="ROW_LOCK", planned_roles=frozenset({"RELEASE_EFFECTOR"}),
        known_gap="An unevaluated readiness state is bypassed only with an explicit exception reason.",
    ),
    ("POST", "/api/v1/authorizations/{authorization_no}/receipt"): WriteContract(
        operation="Record production acceptance on behalf of the line",
        scope="production authorization and its project",
        actor_source="NONE", audit="ATOMIC_APPEND", idempotency="REQUEST_ID",
        concurrency="ROW_LOCK", planned_roles=frozenset({"PRODUCTION_RECORDER"}),
        known_gap="Acceptance is recorded by internal staff; the line itself has no account.",
    ),
    ("POST", "/api/v1/releases/{release_id}/create-snapshot"): WriteContract(
        operation="Freeze release snapshot",
        scope="release artifacts only; a software change request or DVP plan is not required",
        actor_source="NONE",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"SOFTWARE_MAINTAINER", "CONTRIBUTOR"}),
        known_gap="Legacy requests without request_id intentionally create a new snapshot.",
    ),
    ("POST", "/api/v1/approvals/{approval_no}/actions"): WriteContract(
        operation="Record approval action",
        scope="approval target and active step",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"REVIEWER"}),
        known_gap="Legacy actions without expected_step_id still target the current step.",
    ),
    ("POST", "/api/v1/approvals/{approval_no}/release-decision"): WriteContract(
        operation="Record release decision",
        scope="approval release and frozen snapshot",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"RELEASE_AUTHORITY"}),
        known_gap="Distinct decision numbers remain append-only history; no correction/revocation command.",
    ),
    ("POST", "/api/v1/deliveries"): WriteContract(
        operation="Create delivery package revision",
        scope="release, snapshot, recipient and selected artifacts",
        actor_source="DECLARED_OPTIONAL",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"DISTRIBUTION_AUTHORITY"}),
        known_gap="Legacy no-key clients reject duplicate business numbers; no correction/revocation command.",
    ),
    ("POST", "/api/v1/distributions"): WriteContract(
        operation="Record distribution",
        scope="delivery package and recipient",
        actor_source="NONE",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"DISTRIBUTION_AUTHORITY"}),
        known_gap="Legacy no-key clients reject duplicate business numbers; no correction/revocation command.",
    ),
    ("POST", "/api/v1/authorizations"): WriteContract(
        operation="Create production authorization",
        scope="distribution, release, snapshot, customer, project, site and line",
        actor_source="NONE",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"PRODUCTION_AUTHORITY"}),
        known_gap="Legacy no-key clients reject duplicate business numbers; no correction/revocation command.",
    ),
    ("POST", "/api/v1/deployments"): WriteContract(
        operation="Create deployment expectation",
        scope="authorization and production line",
        actor_source="NONE",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"PRODUCTION_OPERATOR"}),
        known_gap="Legacy no-key calls reject duplicate numbers; no authorization/line transition API.",
    ),
    ("POST", "/api/v1/deployments/{deployment_no}/actual"): WriteContract(
        operation="Report actual deployed software",
        scope="deployment, release and snapshot",
        actor_source="NONE",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"PRODUCTION_OPERATOR"}),
        known_gap="Keyed corrections append to an immutable ledger; legacy no-key overwrite remains compatible this round.",
    ),
    ("POST", "/api/v1/deployments/{deployment_no}/changeovers"): WriteContract(
        operation="Record software changeover",
        scope="deployment and source/target release",
        actor_source="NONE",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"PRODUCTION_OPERATOR"}),
        known_gap="Changeover facts are corrected via a separate append-only correction command.",
    ),
    ("POST", "/api/v1/deployments/{deployment_no}/changeovers/{changeover_no}/correction"): WriteContract(
        operation="Append changeover fact correction",
        scope="changeover, deployment and source release",
        actor_source="NONE",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"PRODUCTION_OPERATOR"}),
        known_gap="Target software is immutable; only source/changed_at/note are corrected. Browser submission remains disabled.",
    ),
    ("POST", "/api/v1/deployments/{deployment_no}/batches"): WriteContract(
        operation="Create production batch",
        scope="deployment, authorization and optional changeover",
        actor_source="NONE",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"PRODUCTION_OPERATOR"}),
        known_gap="Legacy requests without request_id retain duplicate-number rejection.",
    ),
    ("POST", "/api/v1/deployments/{deployment_no}/batches/{batch_no}/correction"): WriteContract(
        operation="Append production batch fact correction",
        scope="batch, deployment and optional changeover",
        actor_source="NONE",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"PRODUCTION_OPERATOR"}),
        known_gap="Software binding (release/snapshot) is immutable; only time/changeover/note are corrected. Browser submission remains disabled.",
    ),
    ("POST", "/api/v1/issues/{issue_no}/impact-assessments"): WriteContract(
        operation="Append issue impact assessment",
        scope="issue, release and frozen snapshot",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"REVIEWER"}),
        known_gap="Context-terminal corrections/withdrawals preserve history; controlled withdrawal UI and real acceptance remain pending.",
    ),
    ("POST", "/api/v1/issues/{issue_no}/impact-withdrawals"): WriteContract(
        operation="Append terminal issue impact withdrawal",
        scope="issue, release, frozen snapshot and current judgment",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"REVIEWER"}),
        known_gap="Backend-only withdrawal; browser submission, recovery and real acceptance remain pending.",
    ),
    ("POST", "/api/v1/changes/{request_no}/acceptance-dvp-links"): WriteContract(
        operation="Append acceptance-to-DVP assignment",
        scope="software change request, criterion and DVP item",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"CONTRIBUTOR"}),
        known_gap="Current-predecessor replacement/withdrawal preserve assignment history; controlled correction UI and real acceptance remain pending.",
    ),
    ("POST", "/api/v1/testing/releases"): WriteContract(
        operation="Create purpose-limited test release draft",
        scope="release and frozen snapshot",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"CONTRIBUTOR"}),
        known_gap="The draft lifecycle has no activation/supersession/revocation commands.",
    ),
    ("POST", "/api/v1/releases/assembly"): WriteContract(
        operation="Assemble a release from one inline manifest",
        scope="new release, its components, artifacts, policies and first snapshot",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"SOFTWARE_MAINTAINER", "CONTRIBUTOR"}),
        known_gap="Version uniqueness races on the release index rather than a lock; the loser receives 409 release_version_conflict.",
    ),
    ("POST", "/api/v1/baselines"): WriteContract(
        operation="Draft a reusable baseline manifest template",
        scope="one software product and its declared item values",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"SOFTWARE_MAINTAINER"}),
        known_gap="A baseline copies values only; an artifact edited later cannot change it, but nothing re-checks that the declared storage references still resolve.",
    ),
    ("POST", "/api/v1/baselines/{baseline_no}/freeze"): WriteContract(
        operation="Freeze a baseline manifest and fix its digest",
        scope="one baseline template, its items and rules",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"SOFTWARE_MAINTAINER"}),
        known_gap="Freezing does not verify that the declared files exist in storage; it fixes the declared values.",
    ),
    ("POST", "/api/v1/baselines/{baseline_no}/retire"): WriteContract(
        operation="Retire a frozen baseline from further use",
        scope="one baseline template",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"SOFTWARE_MAINTAINER"}),
        known_gap="Retirement blocks new assemblies but cannot unmake releases already assembled from it.",
    ),
    ("POST", "/api/v1/resources"): WriteContract(
        operation="Append external resource reference",
        scope="referenced lifecycle entity",
        actor_source="DECLARED_REQUIRED",
        audit="ATOMIC_APPEND",
        idempotency="REQUEST_ID",
        concurrency="ROW_LOCK",
        planned_roles=frozenset({"CONTRIBUTOR"}),
        known_gap="Registering a location does not verify that it exists or is accessible.",
    ),
}


@dataclass(frozen=True)
class SessionControlContract:
    operation: str
    authentication: str = 'OIDC_REQUIRED'
    authorization: str = 'ACTIVE_USER_SELF_AND_TOKEN'
    public_exposure: str = 'AUTHENTICATED_METADATA_ONLY'
    audit: str = 'ATOMIC_APPEND'
    concurrency: str = 'PRINCIPAL_ROW_LOCK'
    idempotency: str = 'SESSION_ID'


# These metadata controls have a narrow read-only exception; all business commands
# remain READ_ONLY_BLOCKED. Keeping both inventories exhaustive catches route drift.
SESSION_CONTROL_CONTRACTS = {
    ('POST', '/api/v1/security/me/browser-sessions'): SessionControlContract('Register own browser session'),
    ('POST', '/api/v1/security/me/browser-sessions/{session_id}/revoke'): SessionControlContract('Revoke own browser session'),
}


@dataclass(frozen=True)
class AdminControlContract:
    operation: str
    authentication: str = 'OIDC_REQUIRED'
    authorization: str = 'ACTIVE_PLATFORM_ADMIN'
    actor_binding: str = 'AUTHENTICATED_PRINCIPAL'
    public_exposure: str = 'READ_ONLY_BLOCKED'
    audit: str = 'ATOMIC_APPEND'
    concurrency: str = 'ADMIN_TRANSACTION_GATE_AND_PRINCIPAL_GRANT_AND_MEMBERSHIP_ROW_LOCK'
    idempotency: str = 'EVENT_NO_EXACT_REQUEST_AND_ADMIN'
    precondition: str = 'EXPECTED_MEMBERSHIP_STATUS'


# Authorization administration is separate from the domain commands and
# from own-session metadata. It has no read-only or auth-disabled exception.
ADMIN_CONTROL_CONTRACTS = {
    ('POST', '/api/v1/security/admin/global-roles'):
        AdminControlContract('Register a suspended exact global role',
            concurrency='ADMIN_TRANSACTION_GATE_AND_RECIPIENT_ROW_LOCK_AND_UNIQUENESS',
            precondition='ACTIVE_CONFIGURED_ISSUER_RECIPIENT_AND_NEW_GLOBAL_ROLE'),
    ('POST', '/api/v1/security/admin/global-roles/{grant_id}/status'):
        AdminControlContract('Suspend or resume a global role with last-admin protection',
            concurrency='ADMIN_TRANSACTION_GATE_AND_PRINCIPAL_GRANT_ROW_LOCK',
            precondition='EXPECTED_GLOBAL_ROLE_STATUS_AND_RETAIN_EFFECTIVE_ADMIN'),
    ('POST', '/api/v1/security/admin/memberships/{scope}'):
        AdminControlContract('Register a suspended exact project/software role for a non-admin principal',
            concurrency='ADMIN_TRANSACTION_GATE_AND_ADMIN_GRANT_AND_RECIPIENT_PRINCIPAL_ROW_LOCK_AND_UNIQUENESS',
            precondition='ACTIVE_CONFIGURED_ISSUER_NON_ADMIN_RECIPIENT_AND_NEW_EXACT_ROLE'),
    ('POST', '/api/v1/security/admin/principals'):
        AdminControlContract('Register a disabled local identity without grants',
            concurrency='ADMIN_TRANSACTION_GATE_AND_ADMIN_PRINCIPAL_GRANT_LOCK_AND_IDENTITY_UNIQUENESS',
            precondition='CONFIGURED_ISSUER_AND_NEW_UUID_AND_SUBJECT'),
    ('POST', '/api/v1/security/admin/principals/email'):
        AdminControlContract('Pre-register a company mailbox without grants or an Entra oid',
            concurrency='ADMIN_TRANSACTION_GATE_AND_ADMIN_PRINCIPAL_GRANT_LOCK_AND_IDENTITY_UNIQUENESS',
            precondition='INTRANET_PILOT_COMPANY_DOMAIN_AND_NEW_EMAIL'),
    ('POST', '/api/v1/security/admin/principals/{principal_id}/status'):
        AdminControlContract('Enable or disable a non-platform-admin local principal',
            concurrency='ADMIN_TRANSACTION_GATE_AND_ADMIN_GRANT_AND_TARGET_PRINCIPAL_ROW_LOCK',
            precondition='EXPECTED_PRINCIPAL_STATUS_AND_NO_PLATFORM_ADMIN_GRANT'),
    ('POST', '/api/v1/security/admin/memberships/{scope}/{membership_id}/status'):
        AdminControlContract('Suspend or resume an existing project/software membership'),
}


@dataclass(frozen=True)
class OperatorControlContract:
    operation: str
    authorization: str = 'EXPLICIT_LOCAL_PROCESS_AND_DATABASE_PRIVILEGES'
    authentication: str = 'INFRASTRUCTURE_CONTEXT_NOT_OIDC_HUMAN'
    public_exposure: str = 'NO_HTTP_ROUTE_OR_STARTUP_INVOCATION'
    audit: str = 'ATOMIC_APPEND'
    concurrency: str = 'ADMIN_TRANSACTION_GATE_AND_PRINCIPAL_GRANT_ROW_LOCK'
    idempotency: str = 'EVENT_NO_EXACT_REQUEST_TARGET_AND_OPERATOR'
    precondition: str = 'OPERATOR_ENABLED_WRITABLE_CONFIGURED_OIDC_ZERO_EFFECTIVE_ADMINS'
    target_binding: str = 'DATABASE_SCHEMA_ROLE_AND_PROVIDER_FINGERPRINT'
    approval_reference: str = 'DECLARED_EXTERNAL_APPROVAL_NOT_AUTOMATICALLY_VERIFIED'


# Offline operator controls are intentionally outside the exhaustive HTTP inventory.
OPERATOR_CONTROL_CONTRACTS = {
    'bootstrap': OperatorControlContract('Create first local USER administrator only without any prior admin assignments'),
    'bootstrap-email': OperatorControlContract(
        'Create the first administrator from the configured company mailbox; oid is not an access key',
        precondition='INTRANET_PILOT_CONFIGURED_BOOTSTRAP_EMAIL_AND_ZERO_ADMINS'),
    'recover': OperatorControlContract('Restore an existing local USER administrator only while no effective admin remains'),
}


@dataclass(frozen=True)
class ProductionApprovalContract:
    operation: str
    authentication: str = 'OIDC_REQUIRED'
    authorization: str = 'ACTIVE_USER_EXACT_PROJECT_PRODUCTION_AUTHORITY_NOT_CREATOR'
    actor_binding: str = 'AUTHENTICATED_PRINCIPAL'
    public_exposure: str = 'READ_ONLY_BLOCKED'
    audit: str = 'ATOMIC_APPEND'
    concurrency: str = 'ADMIN_TRANSACTION_GATE_AND_PRINCIPAL_MEMBERSHIP_CHAIN_ROW_LOCKS'
    idempotency: str = 'REQUEST_UUID_EXACT_TARGET_ACTOR_CONTEXT_AND_REASON'
    precondition: str = 'DRAFT_TRUSTED_CREATOR_DISTINCT_APPROVER_AND_UNREVOKED_FROZEN_CHAIN'


# A separate strict business approval, not one of the fourteen ordinary commands,
# not an administrator control, and never an auth-disabled or admin-bypass route.
PRODUCTION_APPROVAL_CONTRACTS = {
    ('POST', '/api/v1/authorizations/{authorization_no}/approval'):
        ProductionApprovalContract('Approve production authorization with dual-person separation'),
}


@dataclass(frozen=True)
class AsrCreationContract:
    operation: str
    authentication: str = 'OIDC_REQUIRED'
    authorization: str = 'ACTIVE_USER_EXACT_PROJECT_CONTRIBUTOR_AND_SOFTWARE_VISIBILITY'
    actor_binding: str = 'AUTHENTICATED_PRINCIPAL'
    public_exposure: str = 'READ_ONLY_BLOCKED'
    audit: str = 'ATOMIC_APPEND'
    concurrency: str = 'ADMIN_GATE_PRINCIPAL_MEMBERSHIPS_RELEASE_PARENTS_ROW_LOCKS'
    idempotency: str = 'REQUEST_UUID_EXACT_CONTENT_CONTEXT_AND_ACTOR'
    precondition: str = 'ACTIVE_PARENTS_UNREVOKED_STANDARD_AND_REVIEWED_CONTEXT'


# This does not change the fourteen ordinary commands, six admin or two session controls.
ASR_CREATION_CONTRACTS = {
    ('POST', '/api/v1/releases/application'): AsrCreationContract('Create empty application release DRAFT'),
}


# Independent bounded command; original fourteen-command denominator is unchanged.
ASR_COMPONENT_DECLARATION_CONTRACTS = {
    ('POST', '/api/v1/application-component-declarations'): AsrCreationContract(
        'Declare independent application component instance',
        precondition='ENABLED_ACTIVE_DEFINITION_DRAFT_ASR_EXACT_UNREVOKED_BASELINE_REVIEWED_CONTEXT'),
}


@dataclass(frozen=True)
class PrivateUploadContract:
    operation: str
    idempotency: str
    authentication: str = 'OIDC_REQUIRED_UNEXPIRED_TOKEN'
    authorization: str = 'ACTIVE_USER_PROJECT_CONTRIBUTOR_SOFTWARE_VISIBILITY_EXACT_PRIVATE_COMPONENT'
    actor_binding: str = 'AUTHENTICATED_PRINCIPAL_ORIGINAL_RESERVING_ACTOR'
    public_exposure: str = 'DEFAULT_OFF_READ_ONLY_BLOCKED'
    audit: str = 'ATOMIC_APPEND_PER_DURABLE_PHASE'
    concurrency: str = 'PER_PROCESS_ADMISSION_ADMIN_GATE_AND_COORDINATOR_ROW_LOCKS'
    precondition: str = 'EXPLICIT_POLICY_CURRENT_DIGEST_DRAFT_UNREVOKED_PARENTS'
    recovery: str = 'ORIGINAL_PRIVATE_RECEIPT_NO_AUTOMATIC_RETRANSMISSION'


# Separate ingress capability; not an additional ordinary UI command or grant.
PRIVATE_UPLOAD_CONTRACTS = {
    ('POST', '/api/v1/private-uploads/reservations'): PrivateUploadContract(
        'Reserve exact private single-file upload',
        'REQUEST_UUID_EXACT_CONTENT_CONTEXT_ACTOR_AND_STORAGE_SCOPE'),
    ('PUT', '/api/v1/private-uploads/{request_id}/content'): PrivateUploadContract(
        'Receive finite bytes for one existing reservation',
        'SINGLE_DURABLE_ATTEMPT_NO_RECEIVE_REPLAY'),
}


@dataclass(frozen=True)
class ProjectHardwareContract:
    operation: str = "Register existing hardware on an existing project/model relation"
    authentication: str = "OIDC_REQUIRED_ACTIVE_USER_RECHECK_SUPPLIED_BROWSER_SESSION"
    authorization: str = "ACTIVE_PROJECT_ADMIN_EXACT_CUSTOMER_PROJECT"
    actor_binding: str = "AUTHENTICATED_PRINCIPAL"
    public_exposure: str = "DEFAULT_OFF_READ_ONLY_BLOCKED"
    audit: str = "ATOMIC_APPEND"
    idempotency: str = "REQUEST_UUID_EXACT_ACTOR_REQUEST_AND_MAPPING"
    concurrency: str = "ADMIN_GATE_ROW_LOCKS_AND_UNIQUE_ASSIGNMENT"
    precondition: str = "ACTIVE_CUSTOMER_PROJECT_SUPPLIER_EXACT_MODEL_HARDWARE"


# Maintenance is separate from submission, grant administration and approval.
PROJECT_HARDWARE_CONTRACTS = {
    ("POST", "/api/v1/project-hardware-assignments"): ProjectHardwareContract(),
}
