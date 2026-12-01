"""FastAPI application entrypoint for RESQVISION AI."""

from __future__ import annotations

import json
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import (
    BackgroundTasks,
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse

from .agents import run_five_agent_pipeline, run_hypothetical_simulation
from .config import (
    ADMIN_PASSCODE_ENV,
    ALLOWED_ORIGINS,
    ANNOTATED_DIR,
    DB_PATH,
    DEFAULT_VIDEO_SAMPLE_FPS,
    RATE_LIMIT_API_MAX,
    RATE_LIMIT_AUTH_MAX,
    RATE_LIMIT_UPLOAD_MAX,
    UPLOAD_DIR,
)
from .database import get_db, init_db, utc_now_iso
from .georef import (
    evaluate_ground_truth,
    export_detections_csv,
    export_detections_geojson,
)
from .geospatial import analyze_geospatial_context, parse_gis_dataset_bytes
from .schemas import (
    AllocationDecisionRequest,
    AuthBootstrapRequest,
    AuthLoginRequest,
    AuthStatusResponse,
    AuthTokenResponse,
    AuthUserOut,
    CameraMetadata,
    GeorefEvaluateRequest,
    IncidentCreateRequest,
    PaginatedDetectionsResponse,
    SimulationRequest,
    UserRole,
)
from .security import (
    client_rate_key,
    confine_path,
    create_access_token,
    get_current_user,
    hash_passcode,
    rate_limiter,
    require_roles,
    validate_and_store_upload,
    verify_passcode,
)
from .vision import (
    compute_before_after_diff,
    compute_sha256,
    extract_exif_gps,
    get_device_name,
    get_memory_rss_mb,
    get_yolo_model,
    process_image_asset,
    process_video_asset,
)


def _get_db_path(request: Request) -> Path:
    return getattr(request.app.state, "db_path", DB_PATH)


@asynccontextmanager
async def lifespan(app: FastAPI):
    db_path = getattr(app.state, "db_path", DB_PATH)
    init_db(db_path)
    yield


app = FastAPI(
    title="RESQVISION AI API",
    version="1.0.0",
    docs_url="/api/v1/docs",
    openapi_url="/api/v1/openapi.json",
    lifespan=lifespan,
)
app.state.db_path = DB_PATH

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(Exception)
async def generic_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    if isinstance(exc, HTTPException):
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An unexpected server error occurred."},
    )


def _row_to_detection(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "incident_id": row["incident_id"],
        "asset_id": row["asset_id"],
        "label": row["label"],
        "damage_class": row["damage_class"],
        "confidence": row["confidence"],
        "bbox": {"x1": row["x1"], "y1": row["y1"], "x2": row["x2"], "y2": row["y2"]},
        "frame_index": row["frame_index"],
        "timestamp_sec": row["timestamp_sec"],
        "lat": row["lat"],
        "lng": row["lng"],
        "uncertainty_m": row["uncertainty_m"],
        "georef_status": row["georef_status"],
        "provenance": row["provenance"],
        "model_name": row["model_name"],
        "created_at": row["created_at"],
    }


def _row_to_asset(row: Any) -> dict[str, Any]:
    ann_name = Path(row["annotated_path"]).name if row["annotated_path"] else None
    orig_name = Path(row["file_path"]).name if row["file_path"] and not str(row["file_path"]).startswith("demo://") else None
    return {
        "id": row["id"],
        "incident_id": row["incident_id"],
        "filename": row["filename"],
        "media_type": row["media_type"],
        "role": row["role"],
        "status": row["status"],
        "width": row["width"],
        "height": row["height"],
        "frame_count": row["frame_count"],
        "sample_fps": row["sample_fps"],
        "has_gps": bool(row["has_gps"]),
        "gnss_lat": row["gnss_lat"],
        "gnss_lng": row["gnss_lng"],
        "annotated_url": f"/api/v1/media/annotated/{ann_name}" if ann_name else None,
        "original_url": f"/api/v1/media/original/{orig_name}" if orig_name else None,
        "inference_ms": row["inference_ms"],
        "memory_rss_mb": row["memory_rss_mb"],
        "cache_hit": bool(row["cache_hit"]),
        "provenance": row["provenance"],
        "error_message": row["error_message"],
        "created_at": row["created_at"],
    }


def _fetch_incident_bundle(conn: Any, incident_id: str) -> dict[str, Any]:
    inc = conn.execute("SELECT * FROM incidents WHERE id = ?", (incident_id,)).fetchone()
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found.")

    fac_rows = conn.execute("SELECT * FROM facilities WHERE incident_id = ?", (incident_id,)).fetchall()
    road_rows = conn.execute("SELECT * FROM road_segments WHERE incident_id = ?", (incident_id,)).fetchall()
    flood_rows = conn.execute("SELECT * FROM flood_zones WHERE incident_id = ?", (incident_id,)).fetchall()
    zone_rows = conn.execute(
        "SELECT * FROM priority_zones WHERE incident_id = ? ORDER BY priority_score DESC", (incident_id,)
    ).fetchall()
    res_rows = conn.execute("SELECT * FROM resources WHERE incident_id = ?", (incident_id,)).fetchall()
    alloc_rows = conn.execute(
        "SELECT * FROM resource_allocations WHERE incident_id = ? ORDER BY rowid DESC", (incident_id,)
    ).fetchall()
    det_rows = conn.execute(
        "SELECT * FROM detections WHERE incident_id = ? ORDER BY created_at DESC", (incident_id,)
    ).fetchall()
    asset_rows = conn.execute(
        "SELECT * FROM media_assets WHERE incident_id = ? ORDER BY created_at DESC", (incident_id,)
    ).fetchall()
    msg_rows = conn.execute(
        "SELECT * FROM agent_messages WHERE incident_id = ? ORDER BY created_at DESC, step_order ASC LIMIT 25",
        (incident_id,),
    ).fetchall()
    bench_rows = conn.execute(
        "SELECT * FROM georef_benchmarks WHERE incident_id = ? ORDER BY created_at DESC LIMIT 10",
        (incident_id,),
    ).fetchall()

    facilities = [
        {
            "id": r["id"],
            "incident_id": r["incident_id"],
            "name": r["name"],
            "facility_type": r["facility_type"],
            "lat": r["lat"],
            "lng": r["lng"],
            "capacity": r["capacity"],
            "available_beds_or_slots": r["available_beds_or_slots"],
            "operational_status": r["operational_status"],
            "accessible": bool(r["accessible"]),
            "nearest_blocked_road_m": r["nearest_blocked_road_m"],
            "provenance": r["provenance"],
        }
        for r in fac_rows
    ]
    roads = [
        {
            "id": r["id"],
            "incident_id": r["incident_id"],
            "name": r["name"],
            "status": r["status"],
            "reason": r["reason"],
            "coordinates": json.loads(r["coordinates_json"]),
            "provenance": r["provenance"],
        }
        for r in road_rows
    ]
    flood_zones = [
        {
            "id": r["id"],
            "incident_id": r["incident_id"],
            "name": r["name"],
            "depth_estimate_m": r["depth_estimate_m"],
            "severity": r["severity"],
            "area_sq_km": r["area_sq_km"],
            "polygon": json.loads(r["polygon_json"]),
            "provenance": r["provenance"],
        }
        for r in flood_rows
    ]
    detections = [_row_to_detection(r) for r in det_rows]
    geo_summary = analyze_geospatial_context(facilities, roads, flood_zones, detections)

    priority_zones = [
        {
            "id": r["id"],
            "incident_id": r["incident_id"],
            "name": r["name"],
            "priority_level": r["priority_level"],
            "priority_score": r["priority_score"],
            "estimated_population": r["estimated_population"],
            "severe_damage_count": r["severe_damage_count"],
            "flooded_area_pct": r["flooded_area_pct"],
            "road_accessibility": r["road_accessibility"],
            "nearest_hospital_name": r["nearest_hospital_name"],
            "nearest_hospital_km": r["nearest_hospital_km"],
            "nearest_shelter_name": r["nearest_shelter_name"],
            "nearest_shelter_km": r["nearest_shelter_km"],
            "centroid_lat": r["centroid_lat"],
            "centroid_lng": r["centroid_lng"],
            "polygon": json.loads(r["polygon_json"]),
            "rationale": r["rationale"],
            "recommended_actions": json.loads(r["recommended_actions_json"]),
            "provenance": r["provenance"],
        }
        for r in zone_rows
    ]
    resources = [dict(r) for r in res_rows]
    allocations = [dict(r) for r in alloc_rows]
    assets = [_row_to_asset(r) for r in asset_rows]
    agent_messages = [
        {
            "id": r["id"],
            "run_id": r["run_id"],
            "incident_id": r["incident_id"],
            "step_order": r["step_order"],
            "agent_name": r["agent_name"],
            "target_agent": r["target_agent"],
            "summary": r["summary"],
            "payload": json.loads(r["payload_json"]),
            "duration_ms": r["duration_ms"],
            "provenance": r["provenance"],
            "created_at": r["created_at"],
        }
        for r in reversed(msg_rows)
    ]
    benchmarks = [
        {
            **dict(r),
            "meets_10m_target": bool(r["meets_10m_target"]),
        }
        for r in bench_rows
    ]

    return {
        "incident": dict(inc),
        "facilities": geo_summary["facilities"],
        "roads": roads,
        "flood_zones": flood_zones,
        "priority_zones": priority_zones,
        "resources": resources,
        "allocations": allocations,
        "media_assets": assets,
        "detections_summary": {
            "total": len(detections),
            "severe": sum(1 for d in detections if d["damage_class"] == "severe"),
            "moderate": sum(1 for d in detections if d["damage_class"] == "moderate"),
            "minor": sum(1 for d in detections if d["damage_class"] == "minor"),
            "georeferenced": sum(1 for d in detections if d["georef_status"] == "georeferenced"),
            "missing_gps": sum(1 for d in detections if d["georef_status"] != "georeferenced"),
            "real_inference_count": sum(1 for d in detections if d["provenance"] == "real_inference"),
            "demo_data_count": sum(1 for d in detections if d["provenance"] == "demo_data"),
        },
        "geospatial_summary": {
            "accessible_facilities": geo_summary["accessible_facilities"],
            "isolated_facilities": geo_summary["isolated_facilities"],
            "road_summary": geo_summary["road_summary"],
            "total_flood_area_sq_km": geo_summary["total_flood_area_sq_km"],
            "detections_inside_flood_polygons": geo_summary["detections_inside_flood_polygons"],
        },
        "agent_messages": agent_messages,
        "georef_benchmarks": benchmarks,
        "detections_sample": detections[:40],
    }


@app.get("/api/v1/health")
def health(request: Request) -> dict[str, Any]:
    _, model_name = get_yolo_model()
    return {
        "status": "ok",
        "service": "resqvision-backend",
        "device": get_device_name(),
        "cv_model": model_name,
        "memory_rss_mb": get_memory_rss_mb(),
        "db_ready": _get_db_path(request).exists(),
    }


@app.get("/api/v1/auth/status", response_model=AuthStatusResponse)
def auth_status(request: Request) -> AuthStatusResponse:
    with get_db(_get_db_path(request)) as conn:
        commander_exists = (
            conn.execute("SELECT COUNT(*) FROM users WHERE role = ?", (UserRole.COMMANDER.value,)).fetchone()[0] > 0
        )
    return AuthStatusResponse(
        bootstrap_required=(not commander_exists and not ADMIN_PASSCODE_ENV),
        env_passcode_configured=bool(ADMIN_PASSCODE_ENV),
        roles_available=[r.value for r in UserRole],
    )


@app.post("/api/v1/auth/bootstrap-admin", response_model=AuthTokenResponse)
def bootstrap_admin(req: AuthBootstrapRequest, request: Request) -> AuthTokenResponse:
    rate_limiter.check(client_rate_key(request, "auth"), RATE_LIMIT_AUTH_MAX)
    if ADMIN_PASSCODE_ENV:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Commander passcode is already managed by environment configuration.",
        )
    with get_db(_get_db_path(request)) as conn:
        commander_exists = (
            conn.execute("SELECT COUNT(*) FROM users WHERE role = ?", (UserRole.COMMANDER.value,)).fetchone()[0] > 0
        )
        if commander_exists:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Commander account has already been initialized.",
            )
        username = req.username.strip().lower()
        conn.execute(
            "INSERT INTO users (username, display_name, role, passcode_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            (username, f"Commander ({username})", UserRole.COMMANDER.value, hash_passcode(req.passcode), utc_now_iso()),
        )
        user = AuthUserOut(username=username, role=UserRole.COMMANDER, display_name=f"Commander ({username})")
        token, ttl = create_access_token(user)
        return AuthTokenResponse(access_token=token, expires_in=ttl, user=user)


@app.post("/api/v1/auth/login", response_model=AuthTokenResponse)
def login(req: AuthLoginRequest, request: Request) -> AuthTokenResponse:
    rate_limiter.check(client_rate_key(request, "auth"), RATE_LIMIT_AUTH_MAX)
    username = req.username.strip().lower()

    # Environment-configured commander passcode always takes precedence when present
    if ADMIN_PASSCODE_ENV and username in {"commander", "admin"} and req.passcode == ADMIN_PASSCODE_ENV:
        user = AuthUserOut(username=username, role=UserRole.COMMANDER, display_name="Incident Commander")
        token, ttl = create_access_token(user)
        return AuthTokenResponse(access_token=token, expires_in=ttl, user=user)

    with get_db(_get_db_path(request)) as conn:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        if not row or not verify_passcode(req.passcode, row["passcode_hash"]):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials.")
        user = AuthUserOut(
            username=row["username"],
            role=UserRole(row["role"]),
            display_name=row["display_name"],
        )
        token, ttl = create_access_token(user)
        return AuthTokenResponse(access_token=token, expires_in=ttl, user=user)


@app.post("/api/v1/auth/demo-session", response_model=AuthTokenResponse)
def create_demo_session(
    request: Request,
    role: Literal["viewer", "analyst", "responder"] = Query(default="analyst"),
) -> AuthTokenResponse:
    """Issue a bounded non-commander demo session token for evaluation."""
    rate_limiter.check(client_rate_key(request, "auth"), RATE_LIMIT_AUTH_MAX)
    username = f"{role}_demo"
    with get_db(_get_db_path(request)) as conn:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Demo role not available.")
        user = AuthUserOut(
            username=row["username"],
            role=UserRole(row["role"]),
            display_name=row["display_name"],
        )
        token, ttl = create_access_token(user)
        return AuthTokenResponse(access_token=token, expires_in=ttl, user=user)


@app.get("/api/v1/auth/me", response_model=AuthUserOut)
def auth_me(user: AuthUserOut = Depends(get_current_user)) -> AuthUserOut:
    return user


@app.get("/api/v1/incidents")
def list_incidents(request: Request) -> list[dict[str, Any]]:
    rate_limiter.check(client_rate_key(request, "api"), RATE_LIMIT_API_MAX)
    with get_db(_get_db_path(request)) as conn:
        rows = conn.execute("SELECT * FROM incidents ORDER BY created_at DESC").fetchall()
        return [dict(r) for r in rows]


@app.post("/api/v1/incidents", status_code=status.HTTP_201_CREATED)
def create_incident(
    req: IncidentCreateRequest,
    request: Request,
    _user: AuthUserOut = Depends(require_roles(UserRole.COMMANDER, UserRole.ANALYST)),
) -> dict[str, Any]:
    inc_id = f"inc-{secrets.token_hex(4)}"
    now = utc_now_iso()
    with get_db(_get_db_path(request)) as conn:
        conn.execute(
            """
            INSERT INTO incidents (id, title, disaster_type, region_name, center_lat, center_lng, status, provenance, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                inc_id,
                req.title,
                req.disaster_type,
                req.region_name,
                req.center_lat,
                req.center_lng,
                "active",
                "real_inference",
                now,
            ),
        )
        row = conn.execute("SELECT * FROM incidents WHERE id = ?", (inc_id,)).fetchone()
        return dict(row)


@app.get("/api/v1/incidents/{incident_id}/overview")
def get_incident_overview(incident_id: str, request: Request) -> dict[str, Any]:
    rate_limiter.check(client_rate_key(request, "api"), RATE_LIMIT_API_MAX)
    with get_db(_get_db_path(request)) as conn:
        return _fetch_incident_bundle(conn, incident_id)


@app.get("/api/v1/incidents/{incident_id}/context-bundle")
def get_context_bundle(incident_id: str, request: Request) -> dict[str, Any]:
    """Structured incident context consumed by the server-side RESQ AI / Gemini layer."""
    with get_db(_get_db_path(request)) as conn:
        bundle = _fetch_incident_bundle(conn, incident_id)
        _, cv_model = get_yolo_model()
        bundle["system_telemetry"] = {
            "cv_model": cv_model,
            "device": get_device_name(),
            "memory_rss_mb": get_memory_rss_mb(),
        }
        return bundle


@app.get("/api/v1/incidents/{incident_id}/detections", response_model=PaginatedDetectionsResponse)
def list_detections(
    incident_id: str,
    request: Request,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    damage_class: Optional[str] = Query(default=None),
    label: Optional[str] = Query(default=None),
    provenance: Optional[str] = Query(default=None),
) -> PaginatedDetectionsResponse:
    rate_limiter.check(client_rate_key(request, "api"), RATE_LIMIT_API_MAX)
    clauses = ["incident_id = ?"]
    params: list[Any] = [incident_id]
    if damage_class:
        clauses.append("damage_class = ?")
        params.append(damage_class)
    if label:
        clauses.append("label = ?")
        params.append(label)
    if provenance:
        clauses.append("provenance = ?")
        params.append(provenance)

    where_sql = " AND ".join(clauses)
    offset = (page - 1) * page_size
    with get_db(_get_db_path(request)) as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM detections WHERE {where_sql}", params).fetchone()[0]
        rows = conn.execute(
            f"SELECT * FROM detections WHERE {where_sql} ORDER BY created_at DESC LIMIT ? OFFSET ?",
            [*params, page_size, offset],
        ).fetchall()
        total_pages = max(1, (total + page_size - 1) // page_size)
        return PaginatedDetectionsResponse(
            items=[_row_to_detection(r) for r in rows],
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )


def _run_video_background_job(
    db_path: Path,
    asset_id: str,
    incident_id: str,
    video_path: Path,
    camera: CameraMetadata,
    sample_fps: float,
) -> None:
    try:
        res = process_video_asset(video_path, camera, sample_fps=sample_fps)
        now = utc_now_iso()
        with get_db(db_path) as conn:
            conn.execute(
                """
                UPDATE media_assets SET
                    status = ?, annotated_path = ?, width = ?, height = ?,
                    frame_count = ?, sample_fps = ?, inference_ms = ?, memory_rss_mb = ?
                WHERE id = ?
                """,
                (
                    "completed",
                    res["annotated_path"],
                    res["width"],
                    res["height"],
                    res["frame_count"],
                    sample_fps,
                    res["inference_ms"],
                    res["memory_rss_mb"],
                    asset_id,
                ),
            )
            for d in res["detections"]:
                conn.execute(
                    """
                    INSERT INTO detections (
                        id, incident_id, asset_id, label, damage_class, confidence,
                        x1, y1, x2, y2, frame_index, timestamp_sec, lat, lng,
                        uncertainty_m, georef_status, provenance, model_name, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        f"det-{secrets.token_hex(5)}",
                        incident_id,
                        asset_id,
                        d["label"],
                        d["damage_class"],
                        d["confidence"],
                        d["x1"],
                        d["y1"],
                        d["x2"],
                        d["y2"],
                        d["frame_index"],
                        d["timestamp_sec"],
                        d["lat"],
                        d["lng"],
                        d["uncertainty_m"],
                        d["georef_status"],
                        "real_inference",
                        d["model_name"],
                        now,
                    ),
                )
    except Exception:
        with get_db(db_path) as conn:
            conn.execute(
                "UPDATE media_assets SET status = ?, error_message = ? WHERE id = ?",
                ("failed", "Video decoding or inference failed.", asset_id),
            )


@app.post("/api/v1/incidents/{incident_id}/upload-media")
async def upload_media(
    incident_id: str,
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    camera_json: Optional[str] = Form(default=None),
    sample_fps: float = Form(default=DEFAULT_VIDEO_SAMPLE_FPS, ge=0.2, le=5.0),
    role: Literal["primary", "before", "after"] = Form(default="primary"),
    _user: AuthUserOut = Depends(require_roles(UserRole.COMMANDER, UserRole.ANALYST, UserRole.RESPONDER)),
) -> dict[str, Any]:
    rate_limiter.check(client_rate_key(request, "upload"), RATE_LIMIT_UPLOAD_MAX)
    db_path = _get_db_path(request)

    with get_db(db_path) as conn:
        if not conn.execute("SELECT 1 FROM incidents WHERE id = ?", (incident_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Incident not found.")

    camera = CameraMetadata()
    if camera_json:
        try:
            camera = CameraMetadata.model_validate_json(camera_json)
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid camera metadata JSON.") from exc

    saved_path, safe_name, media_kind, payload = await validate_and_store_upload(file)
    if media_kind == "dataset":
        saved_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="Use /upload-dataset for GeoJSON or CSV files.")

    # Attempt EXIF GPS extraction if camera coordinates were omitted
    if media_kind == "image" and (camera.gnss_lat is None or camera.gnss_lng is None):
        exif_gps = extract_exif_gps(saved_path)
        if exif_gps:
            camera.gnss_lat = exif_gps["gnss_lat"]
            camera.gnss_lng = exif_gps["gnss_lng"]
            camera.altitude_m = exif_gps["altitude_m"]

    sha = compute_sha256(payload)
    asset_id = f"asset-{secrets.token_hex(5)}"
    now = utc_now_iso()
    has_gps = camera.gnss_lat is not None and camera.gnss_lng is not None and camera.altitude_m is not None

    if media_kind == "video":
        with get_db(db_path) as conn:
            conn.execute(
                """
                INSERT INTO media_assets (
                    id, incident_id, filename, file_path, sha256, media_type, role,
                    status, sample_fps, has_gps, gnss_lat, gnss_lng, camera_json,
                    provenance, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    asset_id,
                    incident_id,
                    safe_name,
                    str(saved_path),
                    sha,
                    "video",
                    role,
                    "processing",
                    sample_fps,
                    int(has_gps),
                    camera.gnss_lat,
                    camera.gnss_lng,
                    camera.model_dump_json(),
                    "real_inference",
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM media_assets WHERE id = ?", (asset_id,)).fetchone()
        background_tasks.add_task(_run_video_background_job, db_path, asset_id, incident_id, saved_path, camera, sample_fps)
        return {"asset": _row_to_asset(row), "detections": [], "queued": True}

    # Image processing with SHA-256 inference cache
    cached_raw: list[dict[str, Any]] | None = None
    with get_db(db_path) as conn:
        cache_row = conn.execute("SELECT * FROM inference_cache WHERE cache_key = ?", (sha,)).fetchone()
        if cache_row:
            cached_raw = json.loads(cache_row["detections_json"])

    try:
        res = process_image_asset(saved_path, camera, cached_detections=cached_raw)
    except ValueError as exc:
        saved_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with get_db(db_path) as conn:
        if not res["cache_hit"]:
            conn.execute(
                "INSERT OR REPLACE INTO inference_cache (cache_key, model_name, detections_json, inference_ms, created_at) VALUES (?, ?, ?, ?, ?)",
                (sha, res["model_name"], json.dumps(res["raw_detections"]), res["inference_ms"], now),
            )
        conn.execute(
            """
            INSERT INTO media_assets (
                id, incident_id, filename, file_path, annotated_path, sha256, media_type, role,
                status, width, height, frame_count, has_gps, gnss_lat, gnss_lng, camera_json,
                inference_ms, memory_rss_mb, cache_hit, provenance, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                asset_id,
                incident_id,
                safe_name,
                str(saved_path),
                res["annotated_path"],
                sha,
                "image",
                role,
                "completed",
                res["width"],
                res["height"],
                1,
                int(has_gps),
                camera.gnss_lat,
                camera.gnss_lng,
                camera.model_dump_json(),
                res["inference_ms"],
                res["memory_rss_mb"],
                int(res["cache_hit"]),
                "real_inference",
                now,
            ),
        )
        inserted_dets: list[dict[str, Any]] = []
        for d in res["detections"]:
            det_id = f"det-{secrets.token_hex(5)}"
            conn.execute(
                """
                INSERT INTO detections (
                    id, incident_id, asset_id, label, damage_class, confidence,
                    x1, y1, x2, y2, frame_index, timestamp_sec, lat, lng,
                    uncertainty_m, georef_status, provenance, model_name, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    det_id,
                    incident_id,
                    asset_id,
                    d["label"],
                    d["damage_class"],
                    d["confidence"],
                    d["x1"],
                    d["y1"],
                    d["x2"],
                    d["y2"],
                    0,
                    0.0,
                    d["lat"],
                    d["lng"],
                    d["uncertainty_m"],
                    d["georef_status"],
                    "real_inference",
                    d["model_name"],
                    now,
                ),
            )
            det_row = conn.execute("SELECT * FROM detections WHERE id = ?", (det_id,)).fetchone()
            inserted_dets.append(_row_to_detection(det_row))
        asset_row = conn.execute("SELECT * FROM media_assets WHERE id = ?", (asset_id,)).fetchone()
        return {"asset": _row_to_asset(asset_row), "detections": inserted_dets, "queued": False}


@app.post("/api/v1/incidents/{incident_id}/compare")
async def compare_before_after(
    incident_id: str,
    request: Request,
    before_file: UploadFile = File(...),
    after_file: UploadFile = File(...),
    _user: AuthUserOut = Depends(require_roles(UserRole.COMMANDER, UserRole.ANALYST, UserRole.RESPONDER)),
) -> dict[str, Any]:
    rate_limiter.check(client_rate_key(request, "upload"), RATE_LIMIT_UPLOAD_MAX)
    with get_db(_get_db_path(request)) as conn:
        if not conn.execute("SELECT 1 FROM incidents WHERE id = ?", (incident_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Incident not found.")

    before_path, _, _, _ = await validate_and_store_upload(before_file, expected_kind="image")
    after_path, _, _, _ = await validate_and_store_upload(after_file, expected_kind="image")
    try:
        result = compute_before_after_diff(before_path, after_path)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "incident_id": incident_id,
        "before_url": f"/api/v1/media/original/{before_path.name}",
        "after_url": f"/api/v1/media/original/{after_path.name}",
        **result,
    }


@app.post("/api/v1/incidents/{incident_id}/upload-dataset")
async def upload_gis_dataset(
    incident_id: str,
    request: Request,
    file: UploadFile = File(...),
    _user: AuthUserOut = Depends(require_roles(UserRole.COMMANDER, UserRole.ANALYST)),
) -> dict[str, Any]:
    rate_limiter.check(client_rate_key(request, "upload"), RATE_LIMIT_UPLOAD_MAX)
    db_path = _get_db_path(request)
    with get_db(db_path) as conn:
        if not conn.execute("SELECT 1 FROM incidents WHERE id = ?", (incident_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Incident not found.")

    saved_path, safe_name, _, payload = await validate_and_store_upload(file, expected_kind="dataset")
    try:
        parsed = parse_gis_dataset_bytes(payload, safe_name, incident_id)
    except ValueError as exc:
        saved_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with get_db(db_path) as conn:
        for fac in parsed["facilities"]:
            conn.execute(
                """
                INSERT INTO facilities (
                    id, incident_id, name, facility_type, lat, lng, capacity,
                    available_beds_or_slots, operational_status, accessible, nearest_blocked_road_m, provenance
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    fac["id"],
                    fac["incident_id"],
                    fac["name"],
                    fac["facility_type"],
                    fac["lat"],
                    fac["lng"],
                    fac["capacity"],
                    fac["available_beds_or_slots"],
                    fac["operational_status"],
                    fac["accessible"],
                    fac["nearest_blocked_road_m"],
                    fac["provenance"],
                ),
            )
        for rd in parsed["roads"]:
            conn.execute(
                "INSERT INTO road_segments (id, incident_id, name, status, reason, coordinates_json, provenance) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (rd["id"], rd["incident_id"], rd["name"], rd["status"], rd["reason"], json.dumps(rd["coordinates"]), rd["provenance"]),
            )
        for fz in parsed["flood_zones"]:
            conn.execute(
                "INSERT INTO flood_zones (id, incident_id, name, depth_estimate_m, severity, area_sq_km, polygon_json, provenance) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (fz["id"], fz["incident_id"], fz["name"], fz["depth_estimate_m"], fz["severity"], fz["area_sq_km"], json.dumps(fz["polygon"]), fz["provenance"]),
            )

    return {
        "filename": safe_name,
        "facilities_added": len(parsed["facilities"]),
        "roads_added": len(parsed["roads"]),
        "flood_zones_added": len(parsed["flood_zones"]),
    }


@app.get("/api/v1/media/annotated/{filename}")
def serve_annotated_media(filename: str) -> FileResponse:
    target = confine_path(ANNOTATED_DIR, Path(filename).name)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Annotated media not found.")
    return FileResponse(target)


@app.get("/api/v1/media/original/{filename}")
def serve_original_media(filename: str) -> FileResponse:
    target = confine_path(UPLOAD_DIR, Path(filename).name)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found.")
    return FileResponse(target)


@app.post("/api/v1/georef/evaluate")
def evaluate_georef(req: GeorefEvaluateRequest, request: Request) -> dict[str, Any]:
    rate_limiter.check(client_rate_key(request, "api"), RATE_LIMIT_API_MAX)
    try:
        result = evaluate_ground_truth(req.camera, req.image_width, req.image_height, req.ground_truth)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    db_path = _get_db_path(request)
    with get_db(db_path) as conn:
        if not conn.execute("SELECT 1 FROM incidents WHERE id = ?", (req.incident_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Incident not found.")
        conn.execute(
            """
            INSERT INTO georef_benchmarks (
                id, incident_id, sample_count, mean_error_m, max_error_m, rmse_m,
                within_10m_pct, meets_10m_target, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                f"bench-{secrets.token_hex(4)}",
                req.incident_id,
                result["sample_count"],
                result["mean_error_m"],
                result["max_error_m"],
                result["rmse_m"],
                result["within_10m_pct"],
                int(result["meets_10m_target"]),
                utc_now_iso(),
            ),
        )
    return result


@app.post("/api/v1/incidents/{incident_id}/agents/run")
def trigger_agent_pipeline(
    incident_id: str,
    request: Request,
    _user: AuthUserOut = Depends(require_roles(UserRole.COMMANDER, UserRole.ANALYST, UserRole.RESPONDER)),
) -> dict[str, Any]:
    rate_limiter.check(client_rate_key(request, "api"), RATE_LIMIT_API_MAX)
    db_path = _get_db_path(request)
    with get_db(db_path) as conn:
        bundle = _fetch_incident_bundle(conn, incident_id)
        all_dets = [
            _row_to_detection(r)
            for r in conn.execute("SELECT * FROM detections WHERE incident_id = ?", (incident_id,)).fetchall()
        ]
        result = run_five_agent_pipeline(
            incident=bundle["incident"],
            detections=all_dets,
            facilities=bundle["facilities"],
            roads=bundle["roads"],
            flood_zones=bundle["flood_zones"],
            zones=bundle["priority_zones"],
            resources=bundle["resources"],
        )
        now = utc_now_iso()
        for msg in result["messages"]:
            conn.execute(
                """
                INSERT INTO agent_messages (
                    id, run_id, incident_id, step_order, agent_name, target_agent,
                    summary, payload_json, duration_ms, provenance, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    msg["id"],
                    msg["run_id"],
                    msg["incident_id"],
                    msg["step_order"],
                    msg["agent_name"],
                    msg["target_agent"],
                    msg["summary"],
                    json.dumps(msg["payload"]),
                    msg["duration_ms"],
                    msg["provenance"],
                    now,
                ),
            )
        for z in result["updated_zones"]:
            conn.execute(
                """
                UPDATE priority_zones SET
                    priority_level = ?, priority_score = ?, severe_damage_count = ?,
                    nearest_hospital_name = ?, nearest_hospital_km = ?,
                    nearest_shelter_name = ?, nearest_shelter_km = ?
                WHERE id = ?
                """,
                (
                    z["priority_level"],
                    z["priority_score"],
                    z["severe_damage_count"],
                    z["nearest_hospital_name"],
                    z["nearest_hospital_km"],
                    z["nearest_shelter_name"],
                    z["nearest_shelter_km"],
                    z["id"],
                ),
            )
        for fac in result["facility_assessments"]:
            conn.execute(
                "UPDATE facilities SET accessible = ?, nearest_blocked_road_m = ? WHERE id = ?",
                (int(fac["accessible"]), fac["nearest_blocked_road_m"], fac["id"]),
            )
        for alloc in result["proposed_allocations"]:
            conn.execute(
                """
                INSERT INTO resource_allocations (
                    id, incident_id, zone_id, zone_name, resource_id, resource_name, resource_type,
                    quantity, priority_level, status, rationale, approved_by, approved_at, provenance
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    alloc["id"],
                    alloc["incident_id"],
                    alloc["zone_id"],
                    alloc["zone_name"],
                    alloc["resource_id"],
                    alloc["resource_name"],
                    alloc["resource_type"],
                    alloc["quantity"],
                    alloc["priority_level"],
                    alloc["status"],
                    alloc["rationale"],
                    None,
                    None,
                    alloc["provenance"],
                ),
            )
    return {
        "run_id": result["run_id"],
        "messages": result["messages"],
        "proposed_allocations_count": len(result["proposed_allocations"]),
    }


@app.post("/api/v1/allocations/{allocation_id}/decision")
def decide_allocation(
    allocation_id: str,
    req: AllocationDecisionRequest,
    request: Request,
    user: AuthUserOut = Depends(require_roles(UserRole.COMMANDER, UserRole.RESPONDER)),
) -> dict[str, Any]:
    """Human-in-the-loop authorization gate for rescue resource dispatch."""
    db_path = _get_db_path(request)
    with get_db(db_path) as conn:
        alloc = conn.execute("SELECT * FROM resource_allocations WHERE id = ?", (allocation_id,)).fetchone()
        if not alloc:
            raise HTTPException(status_code=404, detail="Allocation recommendation not found.")

        if alloc["status"] in {"approved", "deployed"} and req.decision == "approved":
            raise HTTPException(status_code=409, detail="Allocation has already been approved.")

        if req.decision in {"approved", "deployed"} and alloc["status"] == "recommended":
            res = conn.execute("SELECT * FROM resources WHERE id = ?", (alloc["resource_id"],)).fetchone()
            if not res or res["available_units"] < alloc["quantity"]:
                raise HTTPException(status_code=409, detail="Insufficient available resource units to approve.")
            conn.execute(
                "UPDATE resources SET available_units = available_units - ? WHERE id = ?",
                (alloc["quantity"], alloc["resource_id"]),
            )

        now = utc_now_iso()
        conn.execute(
            "UPDATE resource_allocations SET status = ?, approved_by = ?, approved_at = ? WHERE id = ?",
            (req.decision, user.username, now, allocation_id),
        )
        updated = conn.execute("SELECT * FROM resource_allocations WHERE id = ?", (allocation_id,)).fetchone()
        return dict(updated)


@app.post("/api/v1/simulate")
def simulate_disaster(req: SimulationRequest, request: Request) -> dict[str, Any]:
    rate_limiter.check(client_rate_key(request, "api"), RATE_LIMIT_API_MAX)
    with get_db(_get_db_path(request)) as conn:
        bundle = _fetch_incident_bundle(conn, req.incident_id)
    return run_hypothetical_simulation(
        req=req,
        zones=bundle["priority_zones"],
        roads=bundle["roads"],
        flood_zones=bundle["flood_zones"],
    )


@app.get("/api/v1/incidents/{incident_id}/export/geojson")
def export_geojson(incident_id: str, request: Request) -> JSONResponse:
    with get_db(_get_db_path(request)) as conn:
        if not conn.execute("SELECT 1 FROM incidents WHERE id = ?", (incident_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Incident not found.")
        rows = conn.execute("SELECT * FROM detections WHERE incident_id = ?", (incident_id,)).fetchall()
        dets = [_row_to_detection(r) for r in rows]
    payload = export_detections_geojson(dets)
    return JSONResponse(
        content=payload,
        headers={"Content-Disposition": f'attachment; filename="resqvision_{incident_id}.geojson"'},
    )


@app.get("/api/v1/incidents/{incident_id}/export/csv")
def export_csv(incident_id: str, request: Request) -> Response:
    with get_db(_get_db_path(request)) as conn:
        if not conn.execute("SELECT 1 FROM incidents WHERE id = ?", (incident_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Incident not found.")
        rows = conn.execute("SELECT * FROM detections WHERE incident_id = ?", (incident_id,)).fetchall()
        dets = [_row_to_detection(r) for r in rows]
    csv_text = export_detections_csv(dets)
    return PlainTextResponse(
        content=csv_text,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="resqvision_{incident_id}.csv"'},
    )
