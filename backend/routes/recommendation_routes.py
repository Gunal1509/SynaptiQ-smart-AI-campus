import logging
import threading
from typing import Any, Dict, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from models.recommendation_models import (
    RecommendationResponse,
    InteractionRequest,
    AssessmentResultRequest,
)
from services.auth_service import get_current_user
from services.recommendation_service import RecommendationService
from services.youtube_service import YouTubeService

logger = logging.getLogger(__name__)

recommendation_router = APIRouter(prefix="/recommendations", tags=["Recommendations"])

_rec_service: Optional[RecommendationService] = None
_rec_lock = threading.Lock()


def get_recommendation_service() -> RecommendationService:
    global _rec_service
    if _rec_service is None:
        with _rec_lock:
            if _rec_service is None:
                _rec_service = RecommendationService()
    return _rec_service


def _resolve_student_email(current_user: Dict[str, Any], requested_email: Optional[str]) -> str:
    if requested_email and requested_email.strip() and current_user.get("role") == "admin":
        return requested_email.strip()
    return current_user["email"]


@recommendation_router.get("", response_model=RecommendationResponse)
def get_personalized_recommendations(
    topic: Optional[str] = Query(None, description="Optional subject or topic filter"),
    email: Optional[str] = Query(None, description="Optional student email override (admin only)"),
    limit: int = Query(5, ge=1, le=20, description="Max number of recommendations"),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Generate transparent, AI-ranked personalized YouTube learning recommendations
    based on student quiz weaknesses, uploaded notes (RAG), and vector similarity.
    """
    student_email = _resolve_student_email(current_user, email)
    service = get_recommendation_service()

    try:
        return service.get_recommendations_for_student(
            email=student_email,
            topic=topic,
            limit=limit,
        )
    except Exception as ex:
        logger.error(f"Error generating recommendations: {ex}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to generate recommendations. Please try again later.",
        )


@recommendation_router.get("/youtube")
def get_youtube_raw_candidates(
    topic: str = Query(..., min_length=2, description="Topic to search on YouTube"),
    limit: int = Query(5, ge=1, le=20),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Direct candidate retrieval from YouTube Data API (with caching & graceful fallback).
    """
    yt = YouTubeService()
    try:
        candidates = yt.search(query=topic, limit=limit)
        return {
            "topic": topic,
            "count": len(candidates),
            "candidates": candidates,
        }
    except Exception as ex:
        logger.error(f"YouTube search error: {ex}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="YouTube search failed.",
        )


@recommendation_router.post("/interaction", status_code=status.HTTP_201_CREATED)
def record_recommendation_interaction(
    payload: InteractionRequest,
    email: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Record user action on a video: 'recommended', 'clicked', 'watched', 'completed', 'skipped'.
    """
    student_email = _resolve_student_email(current_user, email)
    service = get_recommendation_service()

    try:
        service.record_interaction(
            email=student_email,
            video_id=payload.video_id,
            topic=payload.topic,
            action=payload.action,
            watch_time=payload.watch_time_seconds or 0,
        )
        return {"status": "success", "message": f"Recorded action '{payload.action}'"}
    except Exception as ex:
        logger.error(f"Failed to record interaction: {ex}")
        raise HTTPException(status_code=500, detail="Database write failure.")


@recommendation_router.post("/assessment-result", status_code=status.HTTP_201_CREATED)
def record_quiz_assessment(
    payload: AssessmentResultRequest,
    email: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Record an exam or quiz score to dynamically trigger personalized learning gap detection.
    """
    student_email = _resolve_student_email(current_user, email)
    service = get_recommendation_service()

    try:
        service.learning_gap_service.record_assessment(
            email=student_email,
            subject=payload.subject,
            topic=payload.topic,
            score_pct=payload.score_percentage,
            total=payload.total_questions,
            correct=payload.correct_answers,
            missed=payload.missed_topics or [],
        )
        return {
            "status": "success",
            "message": f"Assessment recorded. Learning gaps updated for {payload.topic}.",
        }
    except Exception as ex:
        logger.error(f"Failed to record assessment result: {ex}")
        raise HTTPException(status_code=500, detail="Database write failure.")
