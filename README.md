# RESQVISION AI

Agentic Disaster Assessment & Emergency Response Platform combining satellite imagery, UAV/drone photos and video, deterministic computer vision and camera-model georeferencing, Shapely/GeoPandas geospatial analysis, five cooperating AI agents, and the bilingual (English & Tamil) **RESQ AI** operational assistant.

---

## Architecture Overview

- **Frontend (`src/`)**: React 19, TypeScript, Tailwind CSS v4 (dark navy command-centre design), Leaflet interactive geospatial maps, and Recharts analytics.
- **Express Gateway (`server.ts`, `server/gemini.ts`)**: Runs on Port `3000`, serves Vite/React, supervises the local FastAPI process, proxies `/api/v1/*`, and executes all `@google/genai` (`gemini-4-hydrogen`) calls strictly server-side.
- **Python FastAPI Backend (`backend/`)**: Runs on `127.0.0.1:8000` with SQLite (`WAL` mode), scrypt + HMAC-SHA256 RBAC, magic-byte/path-confined upload handling, OpenCV + optional YOLOv8n CPU/GPU inference with SHA-256 caching, deterministic pinhole-camera georeferencing, Shapely/GeoPandas spatial analysis, and 5-agent orchestration.

---

## Installation & Setup

### 1. Node.js Dependencies
```bash
npm install
```

### 2. Python Environment
```bash
python3 -m venv .venv
.venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch torchvision
.venv/bin/pip install -r backend/requirements.txt
```

### 3. Environment Configuration
Copy `.env.example` to `.env` (never commit `.env`):
```bash
cp .env.example .env
```
Key variables:
- `GEMINI_API_KEY`: Server-side Gemini API key (configured via Secrets panel or `.env`).
- `VITE_GOOGLE_MAPS_API_KEY`: Optional browser-scoped Google Maps key (restrict by HTTP referrer & enabled APIs). When omitted or declined, the app automatically operates with Leaflet + local GIS layers.
- `RESQ_ADMIN_PASSCODE`: Optional commander passcode (if unset, use the first-run **Claim Commander Setup** form in Operator Sign In).
- `ALLOWED_ORIGINS`: Comma-separated CORS allowlist for production.

---

## Running the Application

### Development
```bash
npm run dev
```
Starts the Express gateway on `http://localhost:3000`, spawns `uvicorn backend.main:app` on `127.0.0.1:8000`, and mounts Vite HMR/middleware.

### Production Build & Start
```bash
npm run build
npm start
```

### Production HTTPS & API Key Security Requirements
- Terminate TLS (`HTTPS`) at your reverse proxy or Cloud Run ingress; never serve operator credentials or Bearer tokens over plain HTTP in production.
- Keep `GEMINI_API_KEY`, `RESQ_SESSION_SECRET`, `RESQ_ADMIN_PASSCODE`, and `GEE_SERVICE_ACCOUNT_JSON` strictly on the server.
- Restrict any optional browser `VITE_GOOGLE_MAPS_API_KEY` by HTTP referrer (`https://your-domain/*`) and specific APIs (Maps JavaScript, Places New, Routes, Geocoding).

---

## Running Tests

### Backend Integration & Unit Tests (Pytest)
```bash
.venv/bin/pytest -v tests/backend
```

### Frontend & Gemini Gateway Tests (Vitest + React Testing Library)
```bash
npm run test:frontend
```

### TypeScript Check & Production Build Check
```bash
npm run lint
npm run build
```

---

## Measured Performance Baseline (CPU Host)
Measured directly on the project's CPU-only Linux container (`OpenCV-DisasterCV-CPU`):
- **Image Resize Normalization**: `2400×1600` input automatically downscaled to `1280×853` prior to inference.
- **Cold Inference + Annotation + Georeferencing**: `2277.64 ms`
- **SHA-256 Cached Inference Hit**: `76.09 ms` (~30× faster on identical media)
- **Backend Process RSS Memory**: `475.36 MB`

---

## Provenance Labeling
Seeded baseline incident records are explicitly marked **`DEMO DATA`** throughout the database, API payloads, map popups, and UI tables. Newly uploaded imagery/datasets processed by the CV and GIS pipeline are marked **`real_inference`**, and stress tests in the Sandbox Simulator are marked **`hypothetical_simulation`**.
