"""The manifest schema shared by release assembly and baseline packages.

One closed shape, so a baseline item and an inline assembly item cannot drift.
"""
import unicodedata

from pydantic import BaseModel, ConfigDict, Field, field_validator

CLASSIFICATIONS = ("PUBLIC", "INTERNAL", "CONFIDENTIAL", "STRICTLY_CONFIDENTIAL")
DISTRIBUTION_LEVELS = ("INTERNAL_ONLY", "CONTROLLED_EXTERNAL", "EXTERNAL")
AI_POLICIES = ("DENY", "LOCAL_ONLY", "PRIVATE_AI", "EXTERNAL_AI_ALLOWED")


def canonical(value: str, field: str, limit: int) -> str:
    if value != value.strip() or not value:
        raise ValueError(f"{field} must be canonical nonempty text")
    if len(value) > limit:
        raise ValueError(f"{field} is too long")
    if any(unicodedata.category(char) in ("Cs", "Cc") for char in value):
        raise ValueError(f"{field} contains an unsupported character")
    return value


class ManifestRule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    recipient_type: str = Field(strict=True, min_length=1, max_length=50)
    purpose: str = Field(strict=True, min_length=1, max_length=50)
    decision: str = Field(strict=True, min_length=1, max_length=30)
    recipient_code: str | None = Field(default=None, strict=True, max_length=80)

    @field_validator("recipient_type", "purpose", "decision")
    @classmethod
    def canonical_text(cls, value, info):
        limits = {"recipient_type": 50, "purpose": 50, "decision": 30}
        return canonical(value, info.field_name, limits[info.field_name])

    @field_validator("recipient_code")
    @classmethod
    def canonical_code(cls, value):
        return None if value is None else canonical(value, "recipient_code", 80)


class ManifestItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    component_code: str = Field(strict=True, min_length=1, max_length=80)
    component_version: str | None = Field(default=None, strict=True, max_length=100)
    delta_type: str = Field(default="ADDED", strict=True, max_length=20)
    filename: str = Field(strict=True, min_length=1, max_length=255)
    artifact_type: str = Field(strict=True, min_length=1, max_length=80)
    storage_reference: str = Field(strict=True, min_length=1, max_length=1000)
    sha256: str | None = Field(default=None, strict=True, pattern=r"^[0-9a-f]{64}$")
    controlled: bool = True
    classification: str = Field(strict=True, min_length=1, max_length=40)
    distribution_level: str = Field(strict=True, min_length=1, max_length=40)
    ai_access_policy: str = Field(strict=True, min_length=1, max_length=40)
    file_size: int | None = Field(default=None, ge=0)
    rules: list[ManifestRule] = Field(default_factory=list)

    @field_validator("component_code", "filename", "artifact_type", "storage_reference")
    @classmethod
    def canonical_text(cls, value, info):
        limits = {"component_code": 80, "filename": 255, "artifact_type": 80, "storage_reference": 1000}
        return canonical(value, info.field_name, limits[info.field_name])

    @field_validator("component_version")
    @classmethod
    def canonical_version(cls, value):
        return None if value is None else canonical(value, "component_version", 100)

    @field_validator("delta_type")
    @classmethod
    def only_added(cls, value):
        if value != "ADDED":
            raise ValueError("delta_type must be ADDED: this creates a release, it does not amend one")
        return value

    @field_validator("classification")
    @classmethod
    def known_classification(cls, value):
        if value not in CLASSIFICATIONS:
            raise ValueError("unsupported classification")
        return value

    @field_validator("distribution_level")
    @classmethod
    def known_distribution_level(cls, value):
        if value not in DISTRIBUTION_LEVELS:
            raise ValueError("unsupported distribution level")
        return value

    @field_validator("ai_access_policy")
    @classmethod
    def known_ai_policy(cls, value):
        if value not in AI_POLICIES:
            raise ValueError("unsupported AI access policy")
        return value

    @field_validator("rules")
    @classmethod
    def unique_rules(cls, value):
        keys = {(rule.recipient_type, rule.purpose, rule.recipient_code) for rule in value}
        if len(keys) != len(value):
            raise ValueError("duplicate distribution rule")
        return value
