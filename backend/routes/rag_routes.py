import os
import re
import json
import random
import threading
import zipfile
import xml.etree.ElementTree as ET
import datetime
import logging
from typing import Optional, List, Dict, Any, Tuple
from bson import ObjectId
from fastapi import APIRouter, Depends, Form, HTTPException, status, Query
import numpy as np
try:
    import faiss
except ImportError:
    faiss = None
from pypdf import PdfReader
from dotenv import load_dotenv

load_dotenv()

from services.auth_service import get_current_user
from services.db_service import get_mongo_database
from services.embedding_service import EmbeddingService
from services.llm_service import llm_service

logger = logging.getLogger(__name__)

rag_router = APIRouter(tags=["RAG & Repository"])

# Shared MongoDB connection
db = get_mongo_database()
uploads_collection = db["uploads"]

# Per-file FAISS cache + per-user active file tracking (thread-safe)
_rag_lock = threading.Lock()
_rag_index_cache: Dict[str, Dict[str, Any]] = {}
_active_file_by_user: Dict[str, str] = {}
_file_generations: Dict[str, int] = {}


def _normalize_l2_vectors(arr: np.ndarray) -> np.ndarray:
    if faiss is not None:
        faiss.normalize_L2(arr)
        return arr
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    arr /= norms
    return arr


class _NumpyCosineIndex:
    """Pure-NumPy cosine similarity index fallback when faiss-cpu is omitted (e.g. serverless)."""
    def __init__(self, embeddings: np.ndarray) -> None:
        self._vectors = embeddings

    def search(self, query_arr: np.ndarray, k: int) -> Tuple[np.ndarray, np.ndarray]:
        sims = (self._vectors @ query_arr[0]).astype(np.float32)
        top_k = min(k, len(sims))
        if top_k <= 0:
            return np.zeros((1, 0), dtype=np.float32), np.zeros((1, 0), dtype=np.int64)
        idx = np.argsort(-sims)[:top_k]
        scores = sims[idx]
        return scores.reshape(1, -1), idx.reshape(1, -1)


def recursive_semantic_split(text: str, max_chunk_chars: int = 950, overlap_chars: int = 160) -> List[str]:
    """
    Sentence-aware recursive text splitter.
    Preserves paragraph and sentence integrity, eliminating blind character slicing.
    """
    # 1. Clean up irregular whitespace, tabs, and duplicate empty lines
    clean_text = re.sub(r'\r\n|\r', '\n', text)
    clean_text = re.sub(r'\n{3,}', '\n\n', clean_text)
    clean_text = re.sub(r'[ \t]+', ' ', clean_text)

    # 2. Split by structural paragraph breaks
    paragraphs = clean_text.split('\n\n')
    chunks: List[str] = []
    current_chunk = ""

    for para in paragraphs:
        para = para.strip()
        if not para:
            continue

        # If an individual paragraph exceeds max chunk size, break by sentences
        if len(para) > max_chunk_chars:
            sentences = re.split(r'(?<=[.!?])\s+', para)
            for s in sentences:
                s = s.strip()
                if not s:
                    continue
                if len(current_chunk) + len(s) + 1 <= max_chunk_chars:
                    current_chunk = (current_chunk + " " + s).strip()
                else:
                    if current_chunk and len(current_chunk) >= 60:
                        chunks.append(current_chunk)
                    # Carry forward overlapping tail to maintain semantic continuity
                    tail = current_chunk[-overlap_chars:] if len(current_chunk) > overlap_chars else ""
                    current_chunk = (tail + " " + s).strip()
        else:
            if len(current_chunk) + len(para) + 2 <= max_chunk_chars:
                current_chunk = (current_chunk + "\n\n" + para).strip()
            else:
                if current_chunk and len(current_chunk) >= 60:
                    chunks.append(current_chunk)
                tail = current_chunk[-overlap_chars:] if len(current_chunk) > overlap_chars else ""
                current_chunk = (tail + "\n\n" + para).strip()

    if current_chunk and len(current_chunk) >= 40:
        chunks.append(current_chunk)

    return chunks if chunks else [text[:1000]]


def synthesize_extractive_fallback(question: str, chunks: List[str], file_name: str) -> str:
    """
    High-quality structured synthesis when Groq LLM is offline or unconfigured.
    Scans retrieved chunks, ranks relevant sentences, and formats clear answer points.
    """
    q_words = set(re.findall(r'\b[a-zA-Z0-9_-]{3,}\b', question.lower()))

    ranked_sentences = []
    for chunk in chunks:
        sentences = re.split(r'(?<=[.!?\n])\s+', chunk)
        for s in sentences:
            s_clean = s.strip()
            if len(s_clean) < 30:
                continue
            s_lower = s_clean.lower()
            matches = sum(1 for w in q_words if w in s_lower)
            if matches > 0:
                score = matches / len(q_words)
                ranked_sentences.append((score, s_clean))

    ranked_sentences.sort(key=lambda x: x[0], reverse=True)

    if not ranked_sentences:
        # Fallback to key excerpt
        return (
            f"### Grounded Reference from `{file_name}`\n\n"
            f"{chunks[0]}\n\n"
            f"*(Start local Ollama with `ollama pull llama3.2` for conversational multi-sentence synthesis)*"
        )

    # Pick top unique sentences
    top_points = []
    seen = set()
    for _, sent in ranked_sentences:
        simplified = " ".join(sent.lower().split()[:6])
        if simplified not in seen:
            seen.add(simplified)
            top_points.append(sent)
        if len(top_points) >= 4:
            break

    bullet_list = "\n".join([f"• {pt}" for pt in top_points])
    return (
        f"### Key Findings from `{file_name}`:\n\n"
        f"{bullet_list}\n\n"
        f"--- \n*Extracted via semantic cosine retrieval from your verified course material.*"
    )


def _assert_file_access(doc: Dict[str, Any], current_user: Dict[str, Any]) -> None:
    if current_user.get("role") == "admin":
        return
    if doc.get("email") != current_user.get("email"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access forbidden: you do not own this file.",
        )


def _validate_object_id(file_id: str) -> ObjectId:
    fid = (file_id or "").strip()
    if not ObjectId.is_valid(fid):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file ID format.",
        )
    return ObjectId(fid)


@rag_router.get("/files")
def list_uploaded_files(
    email: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Retrieve course materials and syllabus files belonging to the authenticated user
    (or filtered by email for admins).
    """
    if current_user.get("role") == "admin" and email and email.strip():
        target_email = email.strip()
    else:
        target_email = current_user["email"]

    query = {"email": target_email}

    with _rag_lock:
        user_active_id = _active_file_by_user.get(current_user["email"])
    if not user_active_id:
        active_doc = uploads_collection.find_one({"email": current_user["email"], "ragActive": True}, {"_id": 1})
        if active_doc:
            user_active_id = str(active_doc["_id"])

    try:
        cursor = uploads_collection.find(query).sort("_id", -1)
        files_list = []
        for doc in cursor:
            f_path = doc.get("filePath", "")
            exists = os.path.exists(f_path) if f_path else False
            size = os.path.getsize(f_path) if exists else doc.get("fileSize", 0)

            files_list.append({
                "id": str(doc["_id"]),
                "fileName": doc.get("fileName", "Untitled Document"),
                "fileType": doc.get("fileType", "pdf"),
                "filePath": os.path.basename(f_path) if f_path else "",
                "email": doc.get("email", ""),
                "userId": doc.get("userId", ""),
                "uploadedAt": doc.get("uploadedAt", doc.get("createdAt", datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"))),
                "fileSize": size,
                "isPdf": str(doc.get("fileType", "")).lower() == "pdf" or str(f_path).lower().endswith(".pdf"),
                "isActiveInRag": (str(doc["_id"]) == str(user_active_id)),
            })
        return {"files": files_list, "total": len(files_list)}
    except Exception as e:
        logger.error(f"Error fetching uploaded files: {e}")
        raise HTTPException(status_code=500, detail="Database error retrieving files.")


@rag_router.delete("/files/{file_id}")
def delete_uploaded_file(
    file_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Delete an uploaded document from the student's repository and disk.
    """
    oid = _validate_object_id(file_id)
    try:
        doc = uploads_collection.find_one({"_id": oid})
        if not doc:
            raise HTTPException(status_code=404, detail="File not found in repository.")
        _assert_file_access(doc, current_user)

        file_path = doc.get("filePath")
        if file_path and os.path.exists(file_path):
            try:
                os.remove(file_path)
            except Exception as ex:
                logger.warning(f"Could not remove physical file: {ex}")

        uploads_collection.delete_one({"_id": oid})

        file_id_str = str(oid)
        with _rag_lock:
            _file_generations[file_id_str] = _file_generations.get(file_id_str, 0) + 1
            _rag_index_cache.pop(file_id_str, None)
            for u_email, active_id in list(_active_file_by_user.items()):
                if active_id == file_id_str:
                    del _active_file_by_user[u_email]

        return {"status": "success", "message": "File removed from repository."}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting file: {e}")
        raise HTTPException(status_code=500, detail="Failed to delete file from repository.")


@rag_router.get("/rag/active-file")
def get_active_rag_document(current_user: Dict[str, Any] = Depends(get_current_user)):
    """
    Returns metadata about the current user's active vectorized RAG document.
    """
    with _rag_lock:
        active_id = _active_file_by_user.get(current_user["email"])
        entry = _rag_index_cache.get(active_id) if active_id else None

    if not entry:
        active_doc = uploads_collection.find_one({"email": current_user["email"], "ragActive": True})
        if active_doc:
            return {
                "has_active_file": True,
                "file": {
                    "file_id": str(active_doc["_id"]),
                    "file_name": active_doc.get("fileName", "Document"),
                    "chunk_count": active_doc.get("chunkCount", 0),
                    "indexed_at": active_doc.get("indexedAt", ""),
                },
            }
        return {"has_active_file": False, "file": None}

    return {
        "has_active_file": True,
        "file": {
            "file_id": entry["file_id"],
            "file_name": entry["file_name"],
            "chunk_count": entry["chunk_count"],
            "indexed_at": entry["indexed_at"],
        },
    }


def _extract_text_from_file(file_path: str) -> str:
    """Extract readable text from PDF, TXT/MD, DOCX, or PPTX files."""
    lower = file_path.lower()
    text = ""

    if lower.endswith(".pdf"):
        reader = PdfReader(file_path)
        for page_num, page in enumerate(reader.pages):
            extracted = page.extract_text()
            if extracted and extracted.strip():
                text += f"\n--- Page {page_num + 1} ---\n" + extracted
    elif lower.endswith((".txt", ".md", ".csv")):
        with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
    elif lower.endswith(".docx"):
        with zipfile.ZipFile(file_path, "r") as z:
            if "word/document.xml" in z.namelist():
                xml_data = z.read("word/document.xml")
                root = ET.fromstring(xml_data)
                paragraphs = []
                for elem in root.iter():
                    if elem.tag.endswith("}p"):
                        p_text = "".join(t.text for t in elem.iter() if t.tag.endswith("}t") and t.text)
                        if p_text.strip():
                            paragraphs.append(p_text.strip())
                text = "\n\n".join(paragraphs)
    elif lower.endswith(".pptx"):
        with zipfile.ZipFile(file_path, "r") as z:
            slide_names = sorted(
                n for n in z.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)
            )
            slides_text = []
            for idx, s_name in enumerate(slide_names, start=1):
                root = ET.fromstring(z.read(s_name))
                parts = [t.text.strip() for t in root.iter() if t.tag.endswith("}t") and t.text and t.text.strip()]
                if parts:
                    slides_text.append(f"--- Slide {idx} ---\n" + " ".join(parts))
            text = "\n\n".join(slides_text)
    else:
        try:
            reader = PdfReader(file_path)
            for page in reader.pages:
                text += (page.extract_text() or "") + "\n"
        except Exception:
            with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
                text = f.read()

    return text


def _index_file_into_rag(file_id: str, current_user: Dict[str, Any]) -> Dict[str, Any]:
    """Load an uploaded document from MongoDB/disk, verify access, chunk it, and index into FAISS."""
    oid = _validate_object_id(file_id)
    doc = uploads_collection.find_one({"_id": oid})
    if not doc:
        raise HTTPException(
            status_code=404,
            detail="Selected file does not exist in your repository. Please upload it first."
        )
    _assert_file_access(doc, current_user)

    file_id_str = str(oid)
    with _rag_lock:
        start_generation = _file_generations.get(file_id_str, 0)
        cached = _rag_index_cache.get(file_id_str)
        if cached is not None:
            _active_file_by_user[current_user["email"]] = file_id_str
            return cached

    file_path = doc.get("filePath")
    file_name = doc.get("fileName", os.path.basename(file_path or "Document.pdf"))

    text = (doc.get("extractedText") or "").strip()
    if not text:
        if not file_path or not os.path.exists(file_path):
            raise HTTPException(
                status_code=404,
                detail=f"Document text for '{file_name}' is unavailable. Please re-upload the file."
            )
        text = (_extract_text_from_file(file_path) or "").strip()
        if text:
            uploads_collection.update_one({"_id": oid}, {"$set": {"extractedText": text[:4000000]}})

    if not text:
        raise HTTPException(
            status_code=400,
            detail="Could not extract readable text from document. Ensure it is not an image-only scan."
        )

    chunks = recursive_semantic_split(text, max_chunk_chars=950, overlap_chars=160)
    embed_service = EmbeddingService()
    embeddings = embed_service.encode(chunks)
    embeddings = np.array(embeddings, dtype=np.float32)

    _normalize_l2_vectors(embeddings)
    dim = embeddings.shape[1]

    if faiss is not None:
        faiss_index = faiss.IndexFlatIP(dim)
        faiss_index.add(embeddings)
    else:
        faiss_index = _NumpyCosineIndex(embeddings)

    indexed_at = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M:%S UTC")
    entry = {
        "file_id": file_id_str,
        "file_name": file_name,
        "file_path": file_path,
        "owner_email": doc.get("email", ""),
        "chunks": chunks,
        "index": faiss_index,
        "chunk_count": len(chunks),
        "indexed_at": indexed_at,
    }

    # Re-verify document was not deleted while embeddings were building
    still_exists = uploads_collection.find_one({"_id": oid}, {"_id": 1})
    with _rag_lock:
        if _file_generations.get(file_id_str, 0) != start_generation or still_exists is None:
            raise HTTPException(
                status_code=404,
                detail="Document was deleted while indexing.",
            )
        # Cap in-memory index cache to 20 most recent files
        if len(_rag_index_cache) >= 20:
            oldest_key = next(iter(_rag_index_cache))
            _rag_index_cache.pop(oldest_key, None)
        _rag_index_cache[file_id_str] = entry
        _active_file_by_user[current_user["email"]] = file_id_str

    uploads_collection.update_many({"email": current_user["email"]}, {"$unset": {"ragActive": ""}})
    uploads_collection.update_one(
        {"_id": oid},
        {"$set": {"ragActive": True, "chunkCount": len(chunks), "indexedAt": indexed_at}},
    )

    logger.info(f"RAG successfully indexed '{file_name}': {len(chunks)} recursive chunks in IndexFlatIP (dim={dim})")
    return entry


@rag_router.post("/rag/index-file")
def index_uploaded_file_for_rag(
    file_id: str = Form(...),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Upgraded RAG Ingestion Pipeline:
    1. Extracts full text across pages.
    2. Performs recursive sentence-aware chunking (800-1000 chars, 160-char overlap).
    3. Normalizes dense vectors using all-MiniLM-L6-v2.
    4. Indexes into FAISS IndexFlatIP for true Cosine Similarity.
    """
    try:
        info = _index_file_into_rag(file_id, current_user)
        return {
            "status": "success",
            "message": f"Successfully indexed '{info['file_name']}' into vector space with cosine normalization.",
            "file_id": info["file_id"],
            "file_name": info["file_name"],
            "chunk_count": info["chunk_count"],
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error vectorizing file: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to process document: {str(e)}")


def _resolve_user_rag_entry(file_id: Optional[str], current_user: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    if file_id and file_id.strip():
        return _index_file_into_rag(file_id.strip(), current_user)

    with _rag_lock:
        active_id = _active_file_by_user.get(current_user["email"])
        entry = _rag_index_cache.get(active_id) if active_id else None

    if entry is not None:
        return entry

    if not active_id:
        active_doc = uploads_collection.find_one({"email": current_user["email"], "ragActive": True}, {"_id": 1})
        if active_doc:
            active_id = str(active_doc["_id"])

    # Reload retained active file ID after LRU cache eviction
    if active_id:
        try:
            return _index_file_into_rag(active_id, current_user)
        except HTTPException as exc:
            if exc.status_code in (403, 404):
                with _rag_lock:
                    if _active_file_by_user.get(current_user["email"]) == active_id:
                        del _active_file_by_user[current_user["email"]]
                return None
            raise

    return None


@rag_router.post("/rag/ask")
def query_rag_document(
    question: str = Form(...),
    file_id: Optional[str] = Form(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Upgraded RAG Retrieval & Synthesis Pipeline:
    1. Normalized query embedding.
    2. Cosine Similarity search with FAISS IndexFlatIP (Top 5).
    3. Hybrid Re-ranking (Dense Semantic + Lexical Keyword match).
    4. Structured academic synthesis with citations.
    """
    entry = _resolve_user_rag_entry(file_id, current_user)
    if not entry or not entry.get("index") or not entry.get("chunks"):
        return {
            "answer": "No uploaded document is currently loaded in RAG. Please choose an uploaded file from the left panel and click 'Load & Vectorize Document' first.",
            "has_context": False,
            "context": "",
            "fileName": None
        }

    q_clean = question.strip()
    if not q_clean:
        return {"answer": "Please provide a question."}

    try:
        chunks = entry["chunks"]
        faiss_index = entry["index"]
        file_name = entry["file_name"]

        embed_service = EmbeddingService()
        q_vec = embed_service.encode(q_clean)
        q_arr = np.array([q_vec], dtype=np.float32)
        _normalize_l2_vectors(q_arr)

        # 1. Cosine search for Top-5 passages
        k_search = min(5, len(chunks))
        cos_scores, indices = faiss_index.search(q_arr, k=k_search)

        # 2. Hybrid Keyword & Semantic Re-ranking
        q_keywords = [w.lower() for w in re.findall(r'\b[a-zA-Z0-9_-]{3,}\b', q_clean)]
        hybrid_ranked: List[Tuple[float, str]] = []

        for idx, sim in zip(indices[0], cos_scores[0]):
            if idx >= len(chunks):
                continue
            chunk_text = chunks[idx]
            chunk_lower = chunk_text.lower()

            # Exact keyword match ratio
            matches = sum(1 for kw in q_keywords if kw in chunk_lower)
            lexical_ratio = (matches / len(q_keywords)) if q_keywords else 0.0

            # 75% vector cosine similarity + 25% lexical keyword boost
            combined_score = 0.75 * float(sim) + 0.25 * float(lexical_ratio)
            hybrid_ranked.append((combined_score, chunk_text))

        hybrid_ranked.sort(key=lambda x: x[0], reverse=True)
        retrieved_chunks = [item[1] for item in hybrid_ranked]
        context = "\n\n---\n\n".join(retrieved_chunks)

        # 3. Clean Synthesis (Free local Ollama / configured LLM or Extractive Fallback)
        system_prompt = (
            f"You are an academic university teaching assistant. Answer the student's question clearly, thoroughly, "
            f"and accurately based strictly on the excerpts from their uploaded course document: '{file_name}'.\n\n"
            f"Guidelines:\n"
            f"- Provide a direct, well-structured answer with numbered points or bullet lists where appropriate.\n"
            f"- If key definitions, formulas, or acronyms (like Nova, Keystone, BCNF, 3NF, etc.) appear in the text, explain them clearly.\n"
            f"- Cite specific concepts mentioned in the excerpts.\n"
            f"- If the document excerpt does not contain the answer, state: 'The provided document excerpts do not cover this specific question.'\n\n"
            f"--- DOCUMENT EXCERPTS ---\n{context}\n-------------------------"
        )
        try:
            answer_text, _, _ = llm_service.chat_completion(
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": q_clean},
                ],
                max_tokens=600,
                temperature=0.2,
            )
        except Exception as llm_err:
            logger.warning(f"LLM synthesis unavailable ({llm_err}). Using structured extractive synthesis fallback.")
            answer_text = synthesize_extractive_fallback(q_clean, retrieved_chunks, file_name)

        return {
            "answer": answer_text,
            "has_context": True,
            "context": context,
            "fileName": file_name,
            "retrieved_count": len(retrieved_chunks)
        }

    except Exception as e:
        logger.error(f"Error querying RAG document: {e}", exc_info=True)
        return {
            "answer": f"Error querying document: {str(e)}",
            "has_context": False,
            "context": ""
        }


def _normalize_quiz_items(raw_items: Any, default_topic: str) -> List[Dict[str, Any]]:
    """Validate and normalize LLM-generated MCQ objects."""
    if not isinstance(raw_items, list):
        return []

    cleaned: List[Dict[str, Any]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        q_text = str(item.get("question", "")).strip()
        options = item.get("options")
        if not q_text or not isinstance(options, list) or len(options) < 4:
            continue
        opts = [str(o).strip() for o in options[:4]]
        if any(not o for o in opts):
            continue
        try:
            c_idx = int(item.get("correctIndex", 0))
        except (TypeError, ValueError):
            c_idx = 0
        if c_idx < 0 or c_idx > 3:
            c_idx = 0

        cleaned.append({
            "question": q_text,
            "options": opts,
            "correctIndex": c_idx,
            "explanation": str(item.get("explanation", "Derived directly from the uploaded syllabus excerpts.")).strip(),
            "topic": str(item.get("topic", default_topic)).strip() or default_topic,
        })
    return cleaned


def _build_extractive_rag_quiz(chunks: List[str], num_questions: int, default_topic: str) -> List[Dict[str, Any]]:
    """
    Deterministic extractive MCQ generator from syllabus chunks when Groq LLM is offline.
    """
    candidate_sentences: List[str] = []
    keyword_pool: List[str] = []

    for chunk in chunks:
        for s in re.split(r'(?<=[.!?])\s+', chunk.replace("\n", " ")):
            s_clean = re.sub(r'\s+', ' ', s).strip()
            if 45 <= len(s_clean) <= 210 and not s_clean.startswith("---"):
                candidate_sentences.append(s_clean)
                words = re.findall(r'\b[A-Za-z][A-Za-z0-9_-]{4,}\b', s_clean)
                keyword_pool.extend(words)

    unique_keywords = list(dict.fromkeys(k for k in keyword_pool if k.lower() not in {
        "which", "where", "there", "their", "these", "those", "about", "between", "through", "during", "using"
    }))

    questions: List[Dict[str, Any]] = []
    used_sentences = set()

    for sent in candidate_sentences:
        if len(questions) >= num_questions:
            break
        if sent in used_sentences:
            continue

        terms = [t for t in re.findall(r'\b[A-Za-z][A-Za-z0-9_-]{4,}\b', sent) if t in unique_keywords]
        if not terms:
            continue

        answer_term = max(terms, key=len)
        blanked = re.sub(rf'\b{re.escape(answer_term)}\b', '________', sent, count=1)
        if blanked == sent:
            continue

        distractors = [k for k in unique_keywords if k.lower() != answer_term.lower()]
        if len(distractors) < 3:
            distractors.extend(["Abstraction", "Synchronization", "Encapsulation", "Normalization"])
        sampled_distractors = random.sample(distractors[:25], k=min(3, len(distractors)))
        while len(sampled_distractors) < 3:
            sampled_distractors.append(f"Concept {len(sampled_distractors) + 1}")

        options = [answer_term] + sampled_distractors
        random.shuffle(options)
        correct_idx = options.index(answer_term)

        used_sentences.add(sent)
        questions.append({
            "question": f"According to your syllabus, complete the statement: \"{blanked}\"",
            "options": options,
            "correctIndex": correct_idx,
            "explanation": f"Syllabus excerpt: {sent}",
            "topic": default_topic,
        })

    return questions


@rag_router.post("/rag/generate-quiz")
def generate_rag_quiz(
    file_id: Optional[str] = Form(None),
    focus_topic: str = Form(""),
    difficulty: str = Form("Standard University Assessment"),
    num_questions: int = Form(5),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Generate an exam quiz grounded in an uploaded syllabus document via FAISS RAG + LLM.
    """
    num_q = max(3, min(10, int(num_questions or 5)))

    try:
        entry = _resolve_user_rag_entry(file_id, current_user)
        if not entry or not entry.get("index") or not entry.get("chunks"):
            raise HTTPException(
                status_code=400,
                detail="No syllabus document provided or loaded. Please upload or select a syllabus file first."
            )

        chunks: List[str] = entry["chunks"]
        faiss_index = entry["index"]
        file_name: str = entry["file_name"] or "Uploaded Syllabus"
        active_id: str = entry["file_id"] or ""
        topic_clean = focus_topic.strip()

        # Retrieve relevant RAG excerpts
        retrieved_chunks: List[str] = []
        if topic_clean:
            embed_service = EmbeddingService()
            q_vec = embed_service.encode(topic_clean)
            q_arr = np.array([q_vec], dtype=np.float32)
            _normalize_l2_vectors(q_arr)

            k_search = min(6, len(chunks))
            cos_scores, indices = faiss_index.search(q_arr, k=k_search)
            q_keywords = [w.lower() for w in re.findall(r'\b[a-zA-Z0-9_-]{3,}\b', topic_clean)]
            ranked: List[Tuple[float, str]] = []
            for idx, sim in zip(indices[0], cos_scores[0]):
                if idx < len(chunks):
                    c_text = chunks[idx]
                    c_lower = c_text.lower()
                    matches = sum(1 for kw in q_keywords if kw in c_lower)
                    lex = (matches / len(q_keywords)) if q_keywords else 0.0
                    ranked.append((0.75 * float(sim) + 0.25 * float(lex), c_text))
            ranked.sort(key=lambda x: x[0], reverse=True)
            retrieved_chunks = [r[1] for r in ranked]
        else:
            # Spread across the syllabus + semantic probe for key academic concepts
            max_ctx = min(8, len(chunks))
            if len(chunks) <= max_ctx:
                retrieved_chunks = list(chunks)
            else:
                step = len(chunks) / max_ctx
                sampled_indices = sorted({min(len(chunks) - 1, int(i * step)) for i in range(max_ctx)})
                retrieved_chunks = [chunks[i] for i in sampled_indices]

        context = "\n\n---\n\n".join(retrieved_chunks)[:9000]
        default_topic = topic_clean or os.path.splitext(file_name)[0]

        questions: List[Dict[str, Any]] = []
        source_mode = "extractive_rag"

        focus_clause = f"Focus specifically on: '{topic_clean}'." if topic_clean else "Cover diverse key topics across the provided syllabus excerpts."
        prompt = (
            f"You are an expert university examiner. Generate a JSON object containing a \"questions\" array of exactly {num_q} rigorous multiple-choice questions "
            f"strictly grounded in the uploaded syllabus '{file_name}'.\n"
            f"Difficulty level: {difficulty}.\n"
            f"{focus_clause}\n\n"
            f"Return valid JSON in this exact shape:\n"
            f'{{"questions": [{{"question": "...", "options": ["...", "...", "...", "..."], "correctIndex": 0, "explanation": "...", "topic": "..."}}]}}\n\n'
            f"Rules:\n"
            f'- "options" must have exactly 4 distinct answer strings\n'
            f'- "correctIndex" must be an integer 0, 1, 2, or 3\n'
            f"--- SYLLABUS EXCERPTS ---\n{context}\n-------------------------"
        )
        try:
            raw_text, provider_used, _ = llm_service.chat_completion(
                messages=[
                    {"role": "system", "content": "Output valid JSON only with a top-level 'questions' array."},
                    {"role": "user", "content": prompt},
                ],
                max_tokens=1800,
                temperature=0.3,
                response_format="json",
            )
            parsed_items = None
            raw_clean = (raw_text or "").strip()
            try:
                decoded = json.loads(raw_clean)
                if isinstance(decoded, dict) and isinstance(decoded.get("questions"), list):
                    parsed_items = decoded["questions"]
                elif isinstance(decoded, list):
                    parsed_items = decoded
            except Exception:
                match = re.search(r'\[[\s\S]*\]', raw_clean)
                if match:
                    parsed_items = json.loads(match.group(0))

            if parsed_items:
                questions = _normalize_quiz_items(parsed_items, default_topic)
                if questions:
                    source_mode = f"{provider_used}_rag"
        except Exception as llm_err:
            logger.warning(f"LLM RAG quiz generation unavailable ({llm_err}), using extractive RAG fallback.")

        if not questions:
            questions = _build_extractive_rag_quiz(retrieved_chunks, num_q, default_topic)
            source_mode = "extractive_rag"

        if not questions:
            raise HTTPException(
                status_code=422,
                detail="Could not extract enough structured concepts from this file to build a quiz. Please try another syllabus document."
            )

        return {
            "status": "success",
            "file_id": active_id,
            "file_name": file_name,
            "chunk_count": len(chunks),
            "retrieved_chunks": len(retrieved_chunks),
            "focus_topic": topic_clean,
            "source_mode": source_mode,
            "questions": questions[:num_q],
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error generating RAG quiz: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to generate syllabus quiz: {str(e)}")
