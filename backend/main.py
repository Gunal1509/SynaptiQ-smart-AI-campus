import os
import re
import uuid
import datetime
from typing import Any, Dict
from dotenv import load_dotenv

load_dotenv()

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware

from routes.recommendation_routes import recommendation_router
from routes.rag_routes import rag_router, _extract_text_from_file
from services.auth_service import get_current_user
from services.db_service import get_mongo_database
from services.llm_service import llm_service

if not os.getenv("JWT_SECRET", "").strip():
    raise RuntimeError("FATAL: JWT_SECRET environment variable is required.")

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".pptx", ".txt", ".md", ".csv"}
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB

cors_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost").split(",")
    if origin.strip()
]
cors_origin_regex = os.getenv(
    "CORS_ORIGIN_REGEX",
    r"^https://[a-z0-9-]+\.(trycloudflare\.com|vercel\.app)$|^https?://(\d{1,3}\.){3}\d{1,3}(:\d+)?$|^https?://localhost(:\d+)?$"
)

app = FastAPI(title="SYNAPTIQ AI Services", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_origin_regex=cors_origin_regex,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(recommendation_router)
app.include_router(rag_router)

db = get_mongo_database()
collection = db["uploads"]


@app.get("/health")
def health():
    return {"ok": True, "service": "synaptiq-fastapi"}


@app.get("/llm/status")
def llm_status():
    return llm_service.get_status()


@app.post("/ask")
def ask(
    question: str = Form(...),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    q_clean = question.strip()
    if not q_clean:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Question cannot be empty.")

    try:
        answer_text, provider, model = llm_service.chat_completion(
            messages=[
                {
                    "role": "user",
                    "content": q_clean,
                }
            ],
            max_tokens=900,
            temperature=0.4,
        )
        return {
            "answer": answer_text,
            "provider": provider,
            "model": model,
        }
    except Exception as exc:
        if llm_service.provider == "groq":
            return {
                "answer": f"Cloud AI service could not respond ({exc}). Please verify GROQ_API_KEY and GROQ_MODEL.",
                "offline": True,
            }
        return {
            "answer": (
                f"Free local Ollama model is not ready yet ({exc}).\n\n"
                "To enable free local AI inference:\n"
                "1. Install Ollama from https://ollama.com/download\n"
                "2. Pull a free model: `ollama pull llama3.2:1b`\n"
                "3. Ensure Ollama is running (`ollama serve`) on `http://localhost:11434`."
            ),
            "offline": True,
        }


@app.post("/upload")
def upload(
    fileName: str = Form(...),
    email: str = Form(""),
    userId: str = Form(""),
    fileType: str = Form("pdf"),
    file: UploadFile = File(...),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    raw_name = os.path.basename((file.filename or "").strip())
    if not raw_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded filename is missing.")

    _, ext = os.path.splitext(raw_name.lower())
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file extension '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", raw_name)
    unique_name = f"{uuid.uuid4().hex[:12]}_{safe_name}"
    upload_dir = os.getenv("UPLOAD_DIR", "/tmp/uploads" if os.getenv("VERCEL") else "uploads")
    os.makedirs(upload_dir, exist_ok=True)
    file_path = os.path.join(upload_dir, unique_name)

    total_bytes = 0
    try:
        with open(file_path, "wb") as f:
            while True:
                chunk = file.file.read(1024 * 1024)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > MAX_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail="Uploaded file exceeds the 25 MB maximum size limit.",
                    )
                f.write(chunk)
    except HTTPException:
        if os.path.exists(file_path):
            os.remove(file_path)
        raise
    except OSError as exc:
        if os.path.exists(file_path):
            os.remove(file_path)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to store uploaded file: {exc}",
        )

    extracted_text = ""
    try:
        extracted_text = (_extract_text_from_file(file_path) or "").strip()[:4000000]
    except Exception:
        extracted_text = ""

    owner_email = current_user["email"]
    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M")

    try:
        result = collection.insert_one({
            "fileName": fileName.strip() or raw_name,
            "email": owner_email,
            "userId": userId.strip() or owner_email,
            "fileType": (fileType or ext.lstrip(".")).strip().lower(),
            "filePath": file_path,
            "fileSize": total_bytes,
            "extractedText": extracted_text,
            "uploadedAt": now_iso,
        })
    except Exception as exc:
        if os.path.exists(file_path):
            os.remove(file_path)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to catalog uploaded file: {exc}",
        )

    return {
        "message": "File uploaded successfully",
        "fileId": str(result.inserted_id),
        "fileName": fileName.strip() or raw_name,
        "filePath": file_path,
    }
