"""Deterministic grounding checks for generated travel facts."""

from __future__ import annotations

import re
from copy import deepcopy
from typing import Any

from observability.logging import log_event

_NUMBER = re.compile(r"(?<![A-Za-z])(?:[$€£₹]\s*)?(\d[\d,]*(?:\.\d{1,2})?)(?![A-Za-z])")
_FLIGHT = re.compile(r"\b[A-Z]{2}\s?-?\d{2,4}\b", re.IGNORECASE)


def _normalise(value: object) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value).casefold())


def _evidence_text(evidence: list[object]) -> str:
    return "\n".join(str(item) for item in evidence if item is not None).casefold()


def _numbers(value: object) -> list[float]:
    result: list[float] = []
    for match in _NUMBER.finditer(str(value)):
        try:
            result.append(float(match.group(1).replace(",", "")))
        except ValueError:
            continue
    return result


def _supported_text(value: str, evidence: str) -> bool:
    token = _normalise(value)
    return bool(token) and token in _normalise(evidence)


def _supported_price(value: str, evidence: str, tolerance: float = 0.02) -> bool:
    prices = _numbers(value)
    available = _numbers(evidence)
    return bool(prices) and any(
        abs(candidate - actual) <= max(tolerance, abs(actual) * tolerance)
        for candidate in prices
        for actual in available
    )


def ground_document(document: dict[str, Any], evidence: list[object]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Mark unsupported facts without discarding the complete travel plan.

    Evidence is deliberately the raw tool output, never model-generated sections.
    This keeps the check deterministic and prevents a synthesized claim from
    becoming its own evidence.
    """
    result = deepcopy(document)
    evidence_blob = _evidence_text(evidence)
    unsupported = 0

    hotels = result.get("hotels") or {}
    for option in hotels.get("options", []) or []:
        if option.get("name") and not _supported_text(option["name"], evidence_blob):
            option["unverified"] = True
            unsupported += 1
        price = option.get("estimate_per_night", "")
        if price and not _supported_price(price, evidence_blob):
            option["unverified"] = True
            if "unverified" not in option.get("notes", "").casefold():
                option["notes"] = f"{option.get('notes', '').strip()} Price unverified.".strip()
            unsupported += 1

    flights = result.get("flights") or {}
    for option in flights.get("options", []) or []:
        number = option.get("flight_number", "")
        if number and not _supported_text(number, evidence_blob):
            option["unverified"] = True
            unsupported += 1

    budget = result.get("budget") or {}
    for line in budget.get("lines", []) or []:
        amount = line.get("amount", "")
        if amount and not _supported_price(amount, evidence_blob):
            line["unverified"] = True
            unsupported += 1
    total = budget.get("estimated_total", "")
    if total and total.casefold() not in {"unknown", "n/a"} and not _supported_price(total, evidence_blob):
        budget["unverified"] = True
        unsupported += 1
    line_values = [amount for line in budget.get("lines", []) or [] for amount in _numbers(line.get("amount", ""))]
    total_values = _numbers(total)
    if line_values and total_values and abs(sum(line_values) - total_values[0]) > max(0.02, abs(total_values[0]) * 0.02):
        budget["unverified"] = True
        budget.setdefault("assumptions", []).append("Budget total does not equal the sum of its listed parts.")
        unsupported += 1

    if unsupported:
        note = "Some prices or travel-provider facts could not be verified against the available research."
        for key in ("chat_message", "trip_summary"):
            if result.get(key) and note not in result[key]:
                result[key] = f"{result[key].rstrip()} {note}"
        assumptions = list(result.get("assumptions") or [])
        if note not in assumptions:
            assumptions.append(note)
        result["assumptions"] = assumptions

    report = {"unsupported_count": unsupported, "evidence_items": len(evidence)}
    result["grounding"] = report
    return result, report

