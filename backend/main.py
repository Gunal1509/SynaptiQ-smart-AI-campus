import os
from dotenv import load_dotenv
load_dotenv()

from fastapi import FastAPI, File, UploadFile, Form
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from pymongo import MongoClient
import datetime

from routes.recommendation_routes import recommendation_router
from routes.rag_routes import rag_router
from services.llm_service import llm_service

SECRET_KEY = os.getenv("JWT_SECRET", "synaptiqsecret2026")
ALGORITHM = "HS256"

app = FastAPI(title="SYNAPTIQ AI Services", version="2.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
app.include_router(recommendation_router)
app.include_router(rag_router)

mongo_uri = os.getenv("MONGODB_URI", "mongodb://localhost:27017/")
mongo_db_name = os.getenv("MONGODB_DB", "ai_campus")
mongo_client = MongoClient(mongo_uri)
db = mongo_client[mongo_db_name]
collection = db['uploads']

@app.get("/llm/status")
async def llm_status():
    return llm_service.get_status()


@app.post("/ask")
async def ask(question: str = Form(...)):
    try:
        answer_text, provider, model = llm_service.chat_completion(
            messages=[
                {
                    "role": "user",
                    "content": question,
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
        return {
            "answer": (
                f"Free local Ollama model is not ready yet ({exc}).\n\n"
                "To enable free local AI inference:\n"
                "1. Install Ollama from https://ollama.com/download (or `winget install Ollama.Ollama`)\n"
                "2. Pull a free model: `ollama pull llama3.2`\n"
                "3. Ensure Ollama is running (`ollama serve`) on `http://localhost:11434`."
            ),
            "offline": True,
        }
@app.post('/upload')
async def upload(
fileName:str=Form(...),
email:str=Form(...),
userId:str=Form(...),
fileType:str=Form(...),
file:UploadFile=File(...)
):
    os.makedirs("uploads", exist_ok=True)
    file_path=f"uploads/{file.filename}"
    with open(file_path,"wb") as f:
        f.write(
           await file.read()
        )

    file_size = os.path.getsize(file_path) if os.path.exists(file_path) else 0
    now_iso = datetime.datetime.utcnow().strftime("%Y-%m-%d %H:%M")

    result = collection.insert_one({
       "fileName":fileName,
       "email":email,
       "userId":userId,
       "fileType":fileType,
       "filePath":file_path,
       "fileSize":file_size,
       "uploadedAt":now_iso
    })

    return{
      "message":"File uploaded successfully",
      "fileId": str(result.inserted_id),
      "fileName": fileName,
      "filePath": file_path
    }
