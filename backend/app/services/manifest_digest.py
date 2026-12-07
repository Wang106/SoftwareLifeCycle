"""The manifest digest: the version-free identity of a set of files.

A snapshot's `content_hash` also names the release version, because that is what
the release shipped. A baseline template is reused by several versions, so the
comparison between a baseline and a snapshot uses this digest instead: same
files, same hashes, same policy, same order.
"""
import hashlib
import json


def _rule(rule):
    return {
        "recipient_type": rule.recipient_type,
        "purpose": rule.purpose,
        "decision": rule.decision,
        "recipient_code": rule.recipient_code,
    }


def _sorted_rules(rules):
    return sorted(
        [_rule(rule) for rule in rules],
        key=lambda rule: (rule["recipient_type"], rule["purpose"],
                          rule["recipient_code"] or "", rule["decision"]),
    )


def manifest_digest(entries) -> str:
    """Hash one entry list. Entries are sorted, so declaration order never matters."""
    ordered = sorted(entries, key=lambda entry: (entry["component"], entry["filename"]))
    return hashlib.sha256(
        json.dumps(ordered, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def snapshot_entries(artifacts, rules_by_snapshot_artifact):
    """One entry per frozen artifact, keyed by the snapshot artifact id."""
    return [
        {
            "component": artifact.component_code,
            "component_version": artifact.component_version,
            "filename": artifact.filename,
            "sha256": artifact.sha256,
            "classification": artifact.classification,
            "distribution_level": artifact.distribution_level,
            "ai_access_policy": artifact.ai_access_policy,
            "distribution_rules": _sorted_rules(rules_by_snapshot_artifact.get(artifact.id, [])),
        }
        for artifact in artifacts
    ]


def baseline_entries(items, rules_by_item):
    """One entry per declared baseline item, keyed by the item id."""
    return [
        {
            "component": item.component_code,
            "component_version": item.component_version,
            "filename": item.filename,
            "sha256": item.sha256,
            "classification": item.classification,
            "distribution_level": item.distribution_level,
            "ai_access_policy": item.ai_access_policy,
            "distribution_rules": _sorted_rules(rules_by_item.get(item.id, [])),
        }
        for item in items
    ]
