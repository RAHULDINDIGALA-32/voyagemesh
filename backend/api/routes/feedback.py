from fastapi import APIRouter, Depends, HTTPException

from api.auth import AuthUser, get_current_user
from api.dependencies import get_travel_service
from api.schemas import FeedbackRequest
from hitl.errors import HitlError
from observability.feedback import record_user_feedback
from rate_limit.limits import enforce_ip_rate_limit
from services.travel_service import TravelService

router = APIRouter(prefix="/feedback", tags=["Feedback"])


@router.post("")
async def submit_feedback(
    payload: FeedbackRequest,
    user: AuthUser = Depends(get_current_user),
    service: TravelService = Depends(get_travel_service),
    _: None = Depends(enforce_ip_rate_limit),
):
    try:
        record = await service._product().require_thread(payload.workflow_id, str(user.id))
    except HitlError as exc:
        raise HTTPException(status_code=exc.http_status, detail={"code": exc.code, "detail": exc.detail}) from exc
    if record.get("status") not in {"ready", "completed"}:
        raise HTTPException(status_code=409, detail="Feedback is available after the plan is complete")
    trace_id = str(record.get("trace_id") or (record.get("latest_payload") or {}).get("trace_id") or "") or None
    inserted = await service._product().record_feedback(
        workflow_id=payload.workflow_id,
        user_id=str(user.id),
        value=payload.value,
        comment=payload.comment,
        trace_id=trace_id,
    )
    if not inserted:
        return {"status": "already_recorded", "workflow_id": payload.workflow_id}
    recorded = await record_user_feedback(
        trace_id=trace_id or "", value=payload.value, comment=payload.comment
    )
    return {"status": "recorded" if recorded else "accepted", "workflow_id": payload.workflow_id}
