import uuid
import math
import re
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

def validate_upload_policy(root, scope, max_bytes, total_seconds, idle_seconds, transfers):
    if (type(root) is not str or not root.startswith('/') or root == '/'
            or any(part in ('', '.', '..') for part in root.split('/')[1:])
            or '\x00' in root or type(scope) is not uuid.UUID or not scope.int
            or type(max_bytes) is not int or not 1 <= max_bytes <= 8 * 1024 * 1024
            or type(transfers) is not int or not 1 <= transfers <= 4
            or any(type(v) not in (int,float) or not math.isfinite(v) or v <= 0
                   for v in (total_seconds,idle_seconds))
            or not idle_seconds <= total_seconds <= 120):
        raise ValueError('invalid private upload HTTP policy')

class Settings(BaseSettings):
    database_url: str = "postgresql+psycopg://slc:slc_dev_password@localhost:5432/software_lifecycle"
    cors_origins: str = "http://localhost:3000,https://softwarelifecycle.whf969.com"
    required_db_revision: str = "0037_software_bms"
    read_only_mode: bool = False
    auth_mode: Literal["disabled", "oidc"] = "disabled"
    application_component_declaration_enabled: bool = False
    project_hardware_assignment_enabled: bool = False
    private_upload_http_enabled: bool = False
    private_upload_root: str | None = None
    private_upload_scope_id: uuid.UUID | None = None
    private_upload_max_bytes: int | None = None
    private_upload_total_seconds: float | None = None
    private_upload_idle_seconds: float | None = None
    private_upload_transfers: int | None = None
    request_telemetry_enabled: bool = False
    admin_operator_enabled: bool = False
    intranet_pilot: bool = False
    seed_on_startup: bool = False
    seed_zfi_demo: bool = False
    oidc_issuer_url: str | None = None
    oidc_audience: str | None = None
    oidc_jwks_url: str | None = None
    oidc_client_id: str | None = None
    oidc_authorization_url: str | None = None
    oidc_token_url: str | None = None
    oidc_email_domains: str = ""
    intranet_pilot_bootstrap_email: str = ""
    oidc_algorithms: str = "RS256"
    oidc_leeway_seconds: int = Field(default=30, ge=0, le=300)
    oidc_jwks_timeout_seconds: int = Field(default=5, ge=1, le=30)
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @model_validator(mode="after")
    def validate_private_upload_configuration(self):
        if self.private_upload_http_enabled:
            validate_upload_policy(self.private_upload_root, self.private_upload_scope_id,
                self.private_upload_max_bytes, self.private_upload_total_seconds,
                self.private_upload_idle_seconds, self.private_upload_transfers)
        return self

    @field_validator("database_url")
    @classmethod
    def use_installed_postgres_driver(cls, value: str) -> str:
        if value.startswith("postgres://"):
            return "postgresql+psycopg://" + value[len("postgres://"):]
        if value.startswith("postgresql://"):
            return "postgresql+psycopg://" + value[len("postgresql://"):]
        return value

    @field_validator("oidc_email_domains")
    @classmethod
    def email_domains_are_exact(cls, value: str) -> str:
        from app.intranet_pilot import parse_email_domains
        parse_email_domains(value)
        return value

    @model_validator(mode="after")
    def validate_oidc_configuration(self):
        if self.intranet_pilot:
            from app.intranet_pilot import validate_pilot
            validate_pilot(self)
        if self.auth_mode == "disabled":
            return self
        required = {
            "OIDC_ISSUER_URL": self.oidc_issuer_url,
            "OIDC_AUDIENCE": self.oidc_audience,
            "OIDC_JWKS_URL": self.oidc_jwks_url,
        }
        missing = [name for name, value in required.items() if not value or not value.strip()]
        if missing:
            raise ValueError(f"OIDC mode requires {', '.join(missing)}")
        for name, value in (
            ("OIDC_ISSUER_URL", self.oidc_issuer_url),
            ("OIDC_JWKS_URL", self.oidc_jwks_url),
        ):
            parsed = urlsplit(value)
            if (
                parsed.scheme != "https"
                or not parsed.hostname
                or parsed.username is not None
                or parsed.password is not None
                or parsed.query
                or parsed.fragment
            ):
                raise ValueError(f"{name} must be an HTTPS URL without credentials, query or fragment")
        allowed = {"RS256", "RS384", "RS512", "ES256", "ES384", "ES512", "EdDSA"}
        algorithms = self.oidc_algorithm_list
        if not algorithms or not set(algorithms) <= allowed:
            raise ValueError("OIDC_ALGORITHMS must contain only approved asymmetric algorithms")
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]

    @property
    def oidc_algorithm_list(self) -> list[str]:
        return [item.strip() for item in self.oidc_algorithms.split(",") if item.strip()]

settings = Settings()
