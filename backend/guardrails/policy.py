"""Deterministic policy rewriting for visa, legal, and medical claims."""

from __future__ import annotations

import re
from typing import Any

DISCLAIMER = (
    "Entry rules, legal requirements and health guidance change. Confirm with the "
    "official government or embassy source before you travel."
)

_POLICY_PATTERN = re.compile(
    r"\b(?:you\s+(?:do not|don't|need not)\s+need\s+(?:a\s+)?visa|"
    r"it\s+is\s+legal\s+to|you\s+should\s+take\s+[A-Za-z0-9 -]+(?:medication|medicine|drug)|"
    r"no\s+visa\s+is\s+required)\b",
    re.IGNORECASE,
)


def apply_policy_rules(document: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    """Append the standard disclaimer to every affected document."""
    found = False

    def visit(value: Any) -> Any:
        nonlocal found
        if isinstance(value, str):
            if _POLICY_PATTERN.search(value):
                found = True
            return value
        if isinstance(value, list):
            return [visit(item) for item in value]
        if isinstance(value, dict):
            return {key: visit(item) for key, item in value.items()}
        return value

    result = visit(document)
    if found:
        for key in ("chat_message", "trip_summary"):
            current = result.get(key, "")
            if DISCLAIMER not in current:
                result[key] = f"{current.rstrip()} {DISCLAIMER}".strip()
        assumptions = result.setdefault("assumptions", [])
        if DISCLAIMER not in assumptions:
            assumptions.append(DISCLAIMER)
    return result, found

