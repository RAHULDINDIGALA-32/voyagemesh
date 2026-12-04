"""Best-effort user feedback delivery to LangSmith."""

from __future__ import annotations

import asyncio
import logging

from observability.langsmith import tracing_enabled
from observability.redact import redact

log = logging.getLogger(__name__)


async def record_user_feedback(
    *, trace_id: str, value: str, comment: str | None = None
) -> bool:
    if value not in {"up", "down"} or not trace_id:
        return False

    def send() -> bool:
        try:
            from langsmith import Client

            client = Client()
            client.create_feedback(
                trace_id=trace_id,
                key="user_rating",
                score=1 if value == "up" else 0,
                value=value,
                comment=redact((comment or "")[:500]) or None,
            )
            return True
        except Exception:
            log.warning("Unable to record LangSmith user feedback", exc_info=True)
            return False

    if not tracing_enabled():
        # Keep local/dev feedback endpoint deterministic when tracing is off.
        return False
    return await asyncio.to_thread(send)


async def record_grounding_feedback(*, trace_id: str, unsupported_count: int) -> bool:
    if not tracing_enabled() or not trace_id:
        return False

    def send() -> bool:
        try:
            from langsmith import Client

            Client().create_feedback(
                trace_id=trace_id,
                key="grounding_unsupported_count",
                score=float(unsupported_count),
                value=unsupported_count,
            )
            return True
        except Exception:
            log.warning("Unable to record LangSmith grounding feedback", exc_info=True)
            return False

    return await asyncio.to_thread(send)
