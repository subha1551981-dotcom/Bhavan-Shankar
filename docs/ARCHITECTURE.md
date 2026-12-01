# RESQVISION AI — Architecture Documentation

## 1. System Topology

```text
Browser (React 19 + TypeScript + Tailwind v4 + Leaflet + Recharts)
   │  Authorization: Bearer <HMAC-SHA256 token held in JS memory>
   ▼
Express Gateway (server.ts, Port 3000)
   ├── /api/services/status         -> Honest Gemini / Maps / Earth Engine status
   ├── /api/resq-ai/chat            -> Fetches live bundle from FastAPI -> @google/genai (gemini-4-hydrogen)
   ├── /api/gemini/explain-agents   -> Fetches live bundle from FastAPI -> @google/genai structured brief
   └── /api/v1/*                    -> Reverse-proxied stream to Python FastAPI (127.0.0.1:8000)
                                          │
                                          ├── security.py   (scrypt, RBAC, rate limiter, magic-byte & path checks)
                                          ├── vision.py     (OpenCV + optional YOLOv8n, resize <=1280px, FPS video sampling)
                                          ├── georef.py     (Pinhole ray projection, uncertainty_m, Haversine 10m eval)
                                          ├── geospatial.py (Shapely & GeoPandas spatial joins, road passability)
                                          ├── agents.py     (5-agent structured pipeline + hypothetical simulator)
                                          └── database.py   (SQLite WAL with parameterized queries)
```

## 2. Deterministic Vision & Georeferencing Separation
- **Computer Vision (`backend/vision.py`)**: Never delegated to an LLM. Resizes frames to max `1280px`, computes SHA-256 hashes for `inference_cache` deduplication, samples video at `sample_fps`, draws bounding boxes/damage classes (`no_visible_damage`, `minor`, `moderate`, `severe`, `unknown`), and records actual `perf_counter` runtime and `psutil` RSS memory.
- **Georeferencing (`backend/georef.py`)**: Projects `(pixel_x, pixel_y)` through camera intrinsics (`focal_length_mm`, `sensor_width_mm`, `sensor_height_mm`) and attitude (`yaw_deg`, `pitch_deg`, `roll_deg`) from `altitude_m` onto the local ENU ground plane relative to `(gnss_lat, gnss_lng)`. Missing GNSS/altitude metadata returns `georef_status: "missing_gps"` with `null` coordinates—never fabricated coordinates.

## 3. Five-Agent Pipeline (`backend/agents.py`)
1. **Image Intelligence Agent**: Consolidates detections, class counts, provenance, and georeference coverage.
2. **Damage Assessment Agent**: Aggregates damage severity distribution and computes weighted hazard index.
3. **Geospatial Intelligence Agent**: Uses Shapely/GeoPandas to assess flooded area, detections inside flood polygons, and road disruption proximity to hospitals/shelters.
4. **Emergency Prioritisation Agent**: Computes deterministic `0–100` zone priority scores combining road cut-off penalty, population exposure, flood %, and severe damage counts.
5. **Emergency Response Agent**: Recommends rescue resources (`boat`, `rescue_team`, `ambulance`, `medical_kit`, `water_liter`, etc.) into a human approval queue (`recommended` status). Units are deducted from inventory only when an authenticated `commander` or `responder` explicitly approves dispatch.

## 4. Security Boundaries
- `GEMINI_API_KEY` is read only by `server/gemini.ts`.
- All SQLite queries use `?` parameter binding.
- Uploaded files undergo extension allowlist, size limit (`25 MB` image / `150 MB` video / `20 MB` GIS dataset), empty-file rejection, magic-byte signature validation, filename sanitization, and `Path.resolve()` directory confinement.
- Auth tokens are held strictly in JavaScript memory on the client (never `localStorage` or `sessionStorage`).
