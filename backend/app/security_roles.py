"""Provider-neutral role names used by the authorization model and policy review."""

GLOBAL_ROLES = frozenset({"PLATFORM_ADMIN", "AUDITOR"})

SOFTWARE_ROLES = frozenset({"SOFTWARE_VIEWER", "SOFTWARE_MAINTAINER"})

PROJECT_ROLES = frozenset(
    {
        # Application-request chain: four object types, each with an explicit
        # starter and a closer. A principal may hold several of them at once; the
        # separation-of-duties checks run per record, not per grant.
        "CHANGE_REQUESTER",
        "CHANGE_CLOSER",
        "TEST_REQUESTER",
        "TEST_OWNER",
        "RELEASE_REQUESTER",
        "RELEASE_APPROVER",
        "RELEASE_EFFECTOR",
        "PRODUCTION_REQUESTER",
        "PRODUCTION_RECORDER",
        # Project administration: creates customers and projects. It grants no
        # transition inside a request chain; those stay with the chain roles.
        "PROJECT_ADMIN",
        # Legacy flow roles. Integration, delivery, deployment and batch steps
        # keep using these; CONTRIBUTOR also stays accepted for the three
        # requester steps so existing grants do not lose access.
        "PROJECT_VIEWER",
        "CONTRIBUTOR",
        "REVIEWER",
        "RELEASE_AUTHORITY",
        "DISTRIBUTION_AUTHORITY",
        "PRODUCTION_AUTHORITY",
        "PRODUCTION_OPERATOR",
    }
)

ALL_ROLES = GLOBAL_ROLES | SOFTWARE_ROLES | PROJECT_ROLES
