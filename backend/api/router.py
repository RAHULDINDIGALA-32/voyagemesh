from fastapi import APIRouter

from api.routes import conversations, feedback, health, trips


api_router = APIRouter()

api_router.include_router(health.router)
api_router.include_router(conversations.router)
api_router.include_router(trips.router)
api_router.include_router(feedback.router)
