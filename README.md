<div align="center">

# SYNAPTIQ
### AI Campus Copilot, Academic Intelligence & College Operations Platform

[![Docker](https://img.shields.io/badge/Docker-Compose%20Ready-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![Kubernetes](https://img.shields.io/badge/Kubernetes-Kustomize-326CE5?logo=kubernetes&logoColor=white)](https://kubernetes.io/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-20%20%2F%20Express%205-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![MySQL](https://img.shields.io/badge/MySQL-8.0-4479A1?logo=mysql&logoColor=white)](https://www.mysql.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-6.0-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Ollama](https://img.shields.io/badge/LLM-Ollama%20llama3.2%3A1b-000000?logo=ollama&logoColor=white)](https://ollama.com/)

*A containerized, microservices-based smart campus platform combining local/cloud LLM inference, syllabus & lecture-note Retrieval-Augmented Generation (RAG), personalized YouTube video recommendations, interactive ExamSprint quizzes, student leave & campus issue workflows, and a unified College Governance Portal.*

---

[Features](#-key-features) •
[Architecture](#-architecture) •
[Quick Start (Docker)](#-quick-start-with-docker-recommended) •
[Cloudflare Tunnel](#-public-https-access-via-cloudflare-tunnel) •
[Kubernetes](#-kubernetes-deployment) •
[Local Dev](#-manual-local-development) •
[API Reference](#-api-endpoints) •
[Project Structure](#-project-structure)

</div>

---

## 🌟 Key Features

### 🤖 1. AI Campus Assistant (Free Local Ollama + Optional Groq Cloud)
- Defaults to free, local LLM inference via containerized **Ollama** (`llama3.2:1b` auto-pulled on startup by `synaptiq-ollama-pull`), requiring no paid API key.
- Configurable provider routing (`LLM_PROVIDER=ollama`, `auto`, or `groq`) via `backend/services/llm_service.py` with live status diagnostics at `GET /api/py/llm/status`.

### 📚 2. Syllabus & Lecture Notes RAG Engine
- Upload course syllabi and lecture PDFs (`pypdf` extraction) into MongoDB.
- Semantic chunk embeddings powered by `sentence-transformers/all-MiniLM-L6-v2` (384-dimensional vectors) indexed in **FAISS**.
- Grounded Q&A (`POST /api/py/rag/ask`) and AI-generated practice quizzes (`POST /api/py/rag/generate-quiz`) tied directly to uploaded course documents.

### 📺 3. Personalized Video Recommendations & ExamSprint
- Recommends educational YouTube lectures ranked against quiz performance, learning gaps, and uploaded notes (`backend/services/recommendation_service.py`).
- Supports YouTube Data API v3 (`YOUTUBE_API_KEY`) with automatic graceful fallback to a curated computer science video catalog when unconfigured or rate-limited.
- Tracks user video interactions (`clicked`, `watched`, `completed`, `skipped`) and quiz assessment scores (`ExamSprint.jsx`).

### 🎓 4. Dual Login Portals (Student & College Admin)
- **Student Portal**: Sign in using **Email or Roll Number** + password, or register with a roll number on `/signup`.
- **College / Admin Portal (`/admin` / `/college`)**: Role-gated administrative console with portal-type separation on `/login`.

### 📝 5. Leave Request & Campus Issue Portals
- **Student Leave Portal (`/leaves`)**: Submit structured leave requests (type, start/end dates, reason), track approval status, and delete pending requests.
- **Campus Issue Tracker (`/issues`)**: Submit campus facility, IT, hostel, or academic issues with category and priority tracking.
- **College Review Workflows**: Administrators review, approve/reject leaves, and update/resolve reported campus issues from the College Portal.

### 🛡️ 6. College Governance, Announcements & Identity Management
- **Announcements & Notifications**: Publish and manage campus-wide announcements plus targeted or broadcast user notifications.
- **User & Security Governance**: Approve/suspend accounts, manage roles, inspect MySQL tables & MongoDB collections (`/admin/database-data`), view login audit trails, and toggle system settings (`maintenance_mode`, `allow_signups`, `require_admin_approval`, `announcement_banner_enabled`).
- **Student Profile & Avatar Upload**: Update academic details (registration number, department, year, phone) and upload profile photos with client-side HTML5 Canvas resizing/compression.

---

## 🏛️ Architecture

```mermaid
graph TD
    Client["Client (Browser / Mobile)"] -->|HTTP :80| Proxy["synaptiq-frontend (Nginx :80)"]
    Client -.->|HTTPS| Tunnel["synaptiq-tunnel (cloudflared)"]
    Tunnel -.->|http://synaptiq-frontend:80| Proxy

    subgraph "SYNAPTIQ Docker / K8s Network"
        Proxy -->|"/"| SPA["React 19 SPA (Vite Build)"]
        Proxy -->|"/api/node/*"| NodeApp["synaptiq-node (Express 5 :5000)"]
        Proxy -->|"/api/py/*"| FastApp["synaptiq-fastapi (FastAPI :8000)"]

        NodeApp -->|"Users, Profiles, Leaves, Issues, Admin Logs"| MySQL[("synaptiq-mysql (MySQL 8.0 :3307->3306)")]
        NodeApp -->|"Admin Database Viewer"| Mongo[("synaptiq-mongodb (MongoDB 6.0 :27018->27017)")]

        FastApp -->|"PDFs, Chunks, Assessments, Interactions"| Mongo
        FastApp -->|"384-dim Vector Search"| FAISS["FAISS Index"]
        FastApp -->|"Local LLM Inference"| Ollama["synaptiq-ollama (:11434 · llama3.2:1b)"]
        FastApp -.->|"Optional Fallback (LLM_PROVIDER=auto/groq)"| GroqAPI["Groq Cloud API"]
    end
```

---

## 🚀 Quick Start with Docker (Recommended)

Run the entire stack (React/Nginx frontend, Express gateway, FastAPI AI engine, MySQL, MongoDB, and Ollama with `llama3.2:1b`) without installing Node.js, Python, MySQL, MongoDB, or Ollama on your host.

### Prerequisites
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (with Docker Compose v2)

### 1. Clone the Repository
```bash
git clone https://github.com/Gunal1509/SynaptiQ-smart-campus-.git
cd SynaptiQ-smart-campus-
```

### 2. Configure `.env`
Create a `.env` file in the repository root (see [`backend/.env.example`](backend/.env.example) for all options):
```env
# Database & Auth Secrets (Required)
MYSQL_PASSWORD=<your_strong_mysql_password>
JWT_SECRET=<your_long_random_jwt_secret>

# Local Free AI via Ollama (Default)
LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://synaptiq-ollama:11434
OLLAMA_MODEL=llama3.2:1b

# CORS Allowed Origins (comma-separated for additional origins)
CORS_ORIGINS=http://localhost

# Optional External API Keys
GROQ_API_KEY=
YOUTUBE_API_KEY=
```

### 3. Build and Start All Containers
```bash
docker compose up -d --build
```
*(First startup pulls `ollama/ollama:latest`, builds the FastAPI/PyTorch image, and runs `synaptiq-ollama-pull` to download `llama3.2:1b` into the persistent `ollama_data` volume.)*

Check service status and confirm `synaptiq-ollama-pull` exited with code `0`:
```bash
docker compose ps -a
```

### 4. Access the Application
| Service | URL / Port | Purpose |
| :--- | :--- | :--- |
| **Web Portal (Nginx)** | [http://localhost](http://localhost) | React frontend & single-origin reverse proxy |
| **Node.js System Health** | [http://localhost/api/node/system-status](http://localhost/api/node/system-status) | System settings & gateway status |
| **FastAPI LLM Status** | [http://localhost/api/py/llm/status](http://localhost/api/py/llm/status) | Active LLM provider & pulled Ollama models |
| **FastAPI OpenAPI Docs** | [http://localhost/api/py/docs](http://localhost/api/py/docs) | Interactive Swagger UI |
| **MySQL (Host Port)** | `localhost:3307` | Container port `3306` mapped to `3307` |
| **MongoDB (Host Port)** | `localhost:27018` | Container port `27017` mapped to `27018` (avoids collision with host `27017`) |
| **Ollama API** | `localhost:11434` | Local Ollama HTTP API |

---

## 🌐 Public HTTPS Access via Cloudflare Tunnel

Expose your running Docker Compose deployment over HTTPS without opening router ports or configuring DNS:

```bash
docker run -d --name synaptiq-tunnel --network aicampus_synaptiq-network cloudflare/cloudflared:latest tunnel --no-autoupdate --url http://synaptiq-frontend:80
```

Retrieve the generated `https://*.trycloudflare.com` URL:
```bash
docker logs synaptiq-tunnel
```

*(Note: verify the Compose bridge network name with `docker network ls --filter "name=synaptiq"` if your project directory name differs from `aicampus`.)*

---

## ☸️ Kubernetes Deployment

Declarative Kustomize manifests live in [`k8s/`](k8s/), including the Ollama Deployment/PVC/Service (`k8s/ollama-deployment.yaml`) and synced database schema initialization (`k8s/mysql-init-configmap.yaml`).

1. Update secrets/config in `k8s/secrets.yaml` and `k8s/configmap.yaml` before deploying to a cluster.
2. Apply all resources into the `synaptiq` namespace:
   ```bash
   kubectl apply -k k8s
   ```
3. Verify pods:
   ```bash
   kubectl get pods -n synaptiq
   ```
4. Port-forward the frontend proxy:
   ```bash
   kubectl port-forward -n synaptiq svc/synaptiq-frontend 8080:80
   ```
   Open [http://localhost:8080](http://localhost:8080).

---

## 💻 Manual Local Development

Run databases and Ollama via Docker (or natively), and start each app locally:

```bash
# 1. Start backing services (or ensure MySQL, MongoDB, and Ollama are running locally)
docker compose up -d synaptiq-mysql synaptiq-mongodb synaptiq-ollama

# 2. Node.js Express Gateway (http://localhost:5000)
cd backend
npm install
node server.js

# 3. Python FastAPI AI Engine (http://localhost:8000)
cd backend
python -m venv venv
# Windows: .\venv\Scripts\activate   |   Linux/macOS: source venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000 --reload

# 4. React Vite Frontend (http://localhost:5173)
cd frontend
npm install
npm run dev
```

*(Windows helper scripts `synaptiq-start.bat` and `synaptiq-stop.bat` are also included in the repository root for managing local Docker/app processes.)*

---

## 🧪 Verification & Tests

```bash
# Frontend lint & production bundle
cd frontend
npm run lint
npm run build

# Backend recommendation & gap-detection test suite (8 scenarios)
cd backend
python tests/test_recommendations.py
```

---

## 📡 API Endpoints

### Node.js Gateway (`/api/node`)
| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `GET` | `/system-status` | Public maintenance/signup governance flags | Public |
| `POST` | `/signup` | Register student account (supports `roll_no`) | Public |
| `POST` | `/login` | Sign in with email or roll number (`student` / `college`) | Public |
| `GET` | `/verify-token` | Validate active JWT session | Bearer JWT |
| `GET` / `POST` | `/profile/:email` / `/profile` | Fetch or update profile details & avatar | Bearer JWT |
| `GET` / `PUT` | `/notifications`, `/notifications/:id/read`, `/notifications/read-all` | Read & acknowledge user notifications | Bearer JWT |
| `GET` | `/announcements` | Fetch active campus announcements | Public |
| `GET` / `POST` / `DELETE` | `/leaves`, `/leaves/:id` | Student leave requests | Bearer JWT |
| `GET` / `POST` | `/issues` | Student campus issue submissions | Bearer JWT |
| `GET` | `/admin/stats` | Campus portal dashboard statistics | Admin Only |
| `GET` / `PUT` / `DELETE` | `/admin/users`, `/admin/users/:id/status`, `/admin/users/:id/role`, `/admin/users/:id` | Approve, role-manage, or delete users | Admin Only |
| `GET` / `DELETE` | `/admin/login-activity`, `/admin/login-activity/clear` | Inspect or clear login audit logs | Admin Only |
| `GET` | `/admin/database-data` | Inspect MySQL tables & MongoDB collections | Admin Only |
| `GET` / `POST` / `PUT` / `DELETE` | `/admin/announcements`, `/admin/notifications` | Manage announcements and notifications | Admin Only |
| `GET` / `PUT` | `/admin/settings`, `/admin/leaves/:id`, `/admin/issues`, `/admin/issues/:id` | Update settings, leaves, and reported issues | Admin Only |

### FastAPI AI & RAG Engine (`/api/py`)
| Method | Endpoint | Description | Auth |
| :--- | :--- | :--- | :--- |
| `GET` | `/llm/status` | Active LLM provider & Ollama model status | Public |
| `POST` | `/ask` | Direct conversational Q&A via Ollama / Groq | Bearer JWT |
| `POST` | `/upload` | Upload and parse course PDF documents | Bearer JWT |
| `GET` / `DELETE` | `/files`, `/files/{file_id}` | List or delete uploaded PDF files | Bearer JWT |
| `GET` / `POST` | `/rag/active-file`, `/rag/index-file` | Select and FAISS-index course notes | Bearer JWT |
| `POST` | `/rag/ask` | Grounded RAG Q&A over indexed notes | Bearer JWT |
| `POST` | `/rag/generate-quiz` | Generate practice quiz questions from indexed notes | Bearer JWT |
| `GET` | `/recommendations` | Ranked personalized YouTube recommendations | Bearer JWT |
| `GET` | `/recommendations/youtube` | Topic-based YouTube search with fallback pool | Bearer JWT |
| `POST` | `/recommendations/interaction` | Log video watch/completion/skip actions | Bearer JWT |
| `POST` | `/recommendations/assessment-result` | Record quiz results & update topic gaps | Bearer JWT |
| `GET` | `/docs` | OpenAPI / Swagger UI | Public |

---

## 📂 Project Structure

```text
ai-campus/
├── backend/
│   ├── models/
│   │   └── recommendation_models.py   # Pydantic request/response schemas
│   ├── routes/
│   │   ├── rag_routes.py              # PDF listing, FAISS indexing, RAG Q&A, quiz gen
│   │   └── recommendation_routes.py   # Video recommendations & quiz gap tracking
│   ├── services/
│   │   ├── auth_service.py            # JWT verification dependencies
│   │   ├── db_service.py              # MongoDB client & collections
│   │   ├── embedding_service.py       # SentenceTransformer & FAISS helpers
│   │   ├── learning_gap_service.py    # Weak-topic analysis from assessments
│   │   ├── llm_service.py             # Ollama & Groq completion router
│   │   ├── provider_base.py           # Provider abstraction
│   │   ├── recommendation_service.py  # Hybrid video scoring engine
│   │   └── youtube_service.py         # YouTube API v3 + curated fallback pool
│   ├── tests/
│   │   └── test_recommendations.py    # 8-scenario unit/integration test suite
│   ├── Dockerfile.fastapi             # Python 3.11 + CPU PyTorch + FastAPI image
│   ├── Dockerfile.node                # Node 20 + Express gateway image
│   ├── init_db.sql                    # MySQL schema & seed data
│   ├── main.py                        # FastAPI entry point
│   ├── setup_admin_tables.js          # Schema bootstrapper for admin/leaves/issues tables
│   ├── server.js                      # Express auth, profiles, portals & admin APIs
│   ├── requirements.txt               # Python dependencies
│   └── package.json                   # Node backend dependencies
│
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── AIAssisstant.jsx       # Direct AI chat interface
│   │   │   ├── AdminPortal.jsx        # College governance, issues, leaves, announcements, DB viewer
│   │   │   ├── AdminRoute.jsx         # Admin role route guard
│   │   │   ├── ExamSprint.jsx         # Interactive quiz & gap assessment page
│   │   │   ├── Layout.jsx             # Navigation shell, notifications & announcement banner
│   │   │   ├── LeavePortal.jsx        # Student leave requests & campus issue submission
│   │   │   ├── Profiles.jsx           # Student academic profile & photo compression uploader
│   │   │   ├── ProtectedRoute.jsx     # Authenticated route guard
│   │   │   ├── Rag.jsx                # Document Q&A workspace
│   │   │   ├── TimeTable.jsx          # Schedule & timetable view
│   │   │   ├── Uploads.jsx            # Course PDF upload & indexing manager
│   │   │   ├── YouTubeRecommendations.jsx # Personalized video recommendations widget
│   │   │   ├── dashboard.jsx          # Student dashboard
│   │   │   ├── login.jsx              # Student (Email/Roll No) & College login portal
│   │   │   └── signup.jsx             # Student registration with roll number
│   │   ├── services/api.js            # Axios clients for Node & Python backends
│   │   ├── App.jsx                    # Route definitions
│   │   └── main.jsx                   # React entrypoint
│   ├── Dockerfile                     # Multi-stage Vite build + Nginx Alpine runtime
│   ├── nginx.conf                     # Reverse proxy (/api/node, /api/py, 100M upload limit)
│   └── package.json                   # React 19 + Vite 8 + Bootstrap 5 dependencies
│
├── k8s/                               # Kubernetes Kustomize manifests (incl. ollama-deployment.yaml)
├── docker-compose.yml                 # Local multi-container stack (MySQL, MongoDB, Ollama, Node, FastAPI, Nginx)
├── synaptiq-start.bat                 # Windows helper script to start stack
├── synaptiq-stop.bat                  # Windows helper script to stop stack
└── README.md                          # Project documentation
```

---

## 📄 License

Distributed under the MIT License. See `LICENSE` for more information.
