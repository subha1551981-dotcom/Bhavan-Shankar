# RESQVISION AI — API Reference

## Express Gateway Routes (Port 3000)

- `GET /api/services/status` — Returns real configuration state (`configured`, `fallback`, `message`) for Gemini API, Google Maps Platform, and Google Earth Engine.
- `POST /api/resq-ai/chat` — Body: `{ incident_id, question, language: "en" | "ta", mode }`. Grounds Gemini `gemini-4-hydrogen` in live FastAPI context bundle and returns validated JSON (`answer`, `critical_areas`, `recommended_resources`, `citations`, `missing_data_notices`). Returns `503` if `GEMINI_API_KEY` is unconfigured.
- `POST /api/gemini/explain-agents` — Body: `{ incident_id }`. Generates validated structured JSON brief over the 5-agent outputs.

## FastAPI Core Routes (`/api/v1/*`, proxied via Port 3000)

### Health & Authentication
- `GET /api/v1/health` — Returns compute device (`cpu`/`cuda`), active CV model name, process memory (`memory_rss_mb`), and DB readiness.
- `GET /api/v1/auth/status` — Reports whether first-run commander bootstrap is required.
- `POST /api/v1/auth/bootstrap-admin` — One-time creation of initial `commander` account when `RESQ_ADMIN_PASSCODE` is unset (`409` once claimed).
- `POST /api/v1/auth/login` — Authenticates operator credentials and issues HMAC-SHA256 Bearer token.
- `POST /api/v1/auth/demo-session?role=viewer|analyst|responder` — Issues non-commander demo evaluation token.

### Incidents, Media Intake & GIS
- `GET /api/v1/incidents` — Lists active incidents.
- `POST /api/v1/incidents` (`commander`, `analyst`) — Creates a new incident record.
- `GET /api/v1/incidents/{incident_id}/overview` — Returns full operational bundle (facilities, roads, flood zones, priority zones, resources, allocations, media assets, geospatial summary, agent messages).
- `GET /api/v1/incidents/{incident_id}/detections?page=1&page_size=10&damage_class=&provenance=` — Paginated detections endpoint.
- `POST /api/v1/incidents/{incident_id}/upload-media` (`commander`, `analyst`, `responder`) — Multipart upload for images (synchronous with SHA-256 cache) or videos (background frame sampling at `sample_fps`). Optional `camera_json` (`gnss_lat`, `gnss_lng`, `altitude_m`, `yaw_deg`, `pitch_deg`, `roll_deg`).
- `POST /api/v1/incidents/{incident_id}/compare` (`commander`, `analyst`, `responder`) — Computes deterministic before/after pixel & color inundation diff image.
- `POST /api/v1/incidents/{incident_id}/upload-dataset` (`commander`, `analyst`) — Ingests validated GeoJSON `FeatureCollection` or CSV facility/road/flood layers.

### Georeferencing, Agents, Operations & Exports
- `POST /api/v1/georef/evaluate` — Compares deterministic camera projection against supplied ground-truth points (`mean_error_m`, `rmse_m`, `within_10m_pct`, `meets_10m_target`).
- `POST /api/v1/incidents/{incident_id}/agents/run` (`commander`, `analyst`, `responder`) — Executes the 5-agent pipeline and persists structured handoffs and pending resource recommendations.
- `POST /api/v1/allocations/{allocation_id}/decision` (`commander`, `responder`) — Human approval gate (`approved` | `rejected` | `deployed`). Deducts inventory atomically only on approval.
- `POST /api/v1/simulate` — Non-destructive hypothetical stress-test sandbox.
- `GET /api/v1/incidents/{incident_id}/export/geojson` — Downloads georeferenced detections as GeoJSON `FeatureCollection`.
- `GET /api/v1/incidents/{incident_id}/export/csv` — Downloads detections and metadata as CSV.
