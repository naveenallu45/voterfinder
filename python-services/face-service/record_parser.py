"""
Configurable voter record parser hooks.

Tune these helpers after inspecting a real electoral-roll PDF layout.
`pdf_processor.parse_voter_fields` uses shared regex heuristics; this module
is the place to add layout-specific strategies without rewriting the pipeline.
"""

from __future__ import annotations

from typing import Any, Optional


def normalize_gender(raw: Optional[str]) -> Optional[str]:
    if not raw:
        return None
    value = raw.strip().lower()
    if value in {"m", "male", "పు", "purush", "పురుషుడు"}:
        return "Male"
    if value in {"f", "female", "స్త్రీ", "మహిళ", "stree"}:
        return "Female"
    return raw.strip()


def post_process_fields(fields: dict[str, Any]) -> dict[str, Any]:
    """Apply light normalization after regex extraction."""
    if "gender" in fields:
        fields["gender"] = normalize_gender(str(fields["gender"]))
    if "voter_id" in fields and fields["voter_id"]:
        fields["voter_id"] = str(fields["voter_id"]).upper().replace(" ", "")
    if "name" in fields and fields["name"]:
        fields["name"] = " ".join(str(fields["name"]).split())
    return fields
