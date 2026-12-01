"""Tests for CV detection, resizing, SHA-256 caching, video sampling, georeferencing math, and exports."""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient

from backend.georef import evaluate_ground_truth, haversine_m, project_pixel_to_wgs84
from backend.schemas import CameraMetadata, GroundTruthPoint


def _make_synthetic_disaster_png(width: int = 1600, height: int = 1000) -> bytes:
    """Create a synthetic image with flood-colored water and high-texture debris regions."""
    img = np.full((height, width, 3), (85, 95, 80), dtype=np.uint8)
    # Flooded blue/silt region
    cv2.rectangle(
        img,
        (int(width * 0.08), int(height * 0.18)),
        (int(width * 0.48), int(height * 0.74)),
        (165, 110, 45),
        -1,
    )
    # High-texture rubble/damaged structure
    y1, y2 = int(height * 0.22), int(height * 0.50)
    x1, x2 = int(width * 0.58), int(width * 0.80)
    rng = np.random.default_rng(42)
    noise = rng.integers(0, 255, size=(y2 - y1, x2 - x1, 3), dtype=np.uint8)
    img[y1:y2, x1:x2] = noise
    ok, buf = cv2.imencode(".png", img)
    assert ok
    return buf.tobytes()


def _make_synthetic_mp4(tmp_path: Path, frames: int = 10) -> bytes:
    vid_path = tmp_path / "uav_sample.mp4"
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(vid_path), fourcc, 5.0, (640, 480))
    for i in range(frames):
        frame = np.full((480, 640, 3), (70, 80, 75), dtype=np.uint8)
        cv2.rectangle(frame, (50 + i * 5, 100), (300 + i * 5, 340), (170, 105, 40), -1)
        writer.write(frame)
    writer.release()
    return vid_path.read_bytes()


def test_georeferencing_math_and_missing_gps() -> None:
    # Missing GPS must not fabricate coordinates
    no_gps = CameraMetadata(gnss_lat=None, gnss_lng=None, altitude_m=120.0)
    res_missing = project_pixel_to_wgs84(640, 360, 1280, 720, no_gps)
    assert res_missing["georef_status"] == "missing_gps"
    assert res_missing["lat"] is None
    assert res_missing["lng"] is None

    # Nadir center pixel must project directly to UAV GNSS coordinate
    cam = CameraMetadata(
        gnss_lat=13.0,
        gnss_lng=80.2,
        altitude_m=100.0,
        yaw_deg=0.0,
        pitch_deg=-90.0,
        roll_deg=0.0,
        focal_length_mm=24.0,
        sensor_width_mm=36.0,
        sensor_height_mm=24.0,
        horizontal_accuracy_m=2.0,
    )
    center = project_pixel_to_wgs84(640, 360, 1280, 720, cam)
    assert center["georef_status"] == "georeferenced"
    assert abs(center["lat"] - 13.0) < 1e-6
    assert abs(center["lng"] - 80.2) < 1e-6
    assert center["uncertainty_m"] > 0

    # Right-side pixel at yaw=0 (North) must project East (higher longitude)
    right_pt = project_pixel_to_wgs84(1280, 360, 1280, 720, cam)
    assert right_pt["lng"] > 80.2
    dist = haversine_m(13.0, 80.2, right_pt["lat"], right_pt["lng"])
    # At 100m altitude, half-width = 100 * (18/24) = 75m
    assert abs(dist - 75.0) < 2.0

    # Ground truth evaluation under 10m benchmark
    eval_res = evaluate_ground_truth(
        cam,
        1280,
        720,
        [
            GroundTruthPoint(pixel_x=640, pixel_y=360, true_lat=13.00001, true_lng=80.20001),
            GroundTruthPoint(pixel_x=1280, pixel_y=360, true_lat=right_pt["lat"], true_lng=right_pt["lng"]),
        ],
    )
    assert eval_res["meets_10m_target"] is True
    assert eval_res["mean_error_m"] < 2.0


def test_image_upload_resize_cache_and_exports(client: TestClient) -> None:
    analyst = client.post("/api/v1/auth/demo-session?role=analyst").json()["access_token"]
    headers = {"Authorization": f"Bearer {analyst}"}
    inc = "inc-chennai-flood-demo"

    png_bytes = _make_synthetic_disaster_png(1600, 1000)
    cam_json = json.dumps({"gnss_lat": 12.985, "gnss_lng": 80.225, "altitude_m": 120.0})

    # First upload: resized to <= 1280px, real inference, cache_hit=False
    r1 = client.post(
        f"/api/v1/incidents/{inc}/upload-media",
        headers=headers,
        data={"camera_json": cam_json},
        files={"file": ("../../evil_path/uav_frame.png", png_bytes, "image/png")},
    )
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["asset"]["width"] == 1280
    assert body1["asset"]["cache_hit"] is False
    assert body1["asset"]["provenance"] == "real_inference"
    assert len(body1["detections"]) >= 1
    det = body1["detections"][0]
    assert det["damage_class"] in {"no_visible_damage", "minor", "moderate", "severe", "unknown"}
    assert det["georef_status"] == "georeferenced"

    # Annotated image must be served cleanly
    ann_res = client.get(body1["asset"]["annotated_url"])
    assert ann_res.status_code == 200

    # Second identical upload must hit SHA-256 inference cache
    r2 = client.post(
        f"/api/v1/incidents/{inc}/upload-media",
        headers=headers,
        data={"camera_json": cam_json},
        files={"file": ("uav_frame_dup.png", png_bytes, "image/png")},
    )
    assert r2.status_code == 200
    assert r2.json()["asset"]["cache_hit"] is True

    # Paginated detections endpoint
    page_res = client.get(f"/api/v1/incidents/{inc}/detections?page=1&page_size=3")
    assert page_res.status_code == 200
    assert len(page_res.json()["items"]) <= 3

    # GeoJSON & CSV exports
    gj = client.get(f"/api/v1/incidents/{inc}/export/geojson")
    assert gj.status_code == 200
    assert gj.json()["type"] == "FeatureCollection"
    assert len(gj.json()["features"]) >= 1

    csv_res = client.get(f"/api/v1/incidents/{inc}/export/csv")
    assert csv_res.status_code == 200
    rows = list(csv.reader(io.StringIO(csv_res.text)))
    assert rows[0][0] == "id"
    assert len(rows) >= 2


def test_video_sampling_and_before_after_comparison(client: TestClient, tmp_path: Path) -> None:
    analyst = client.post("/api/v1/auth/demo-session?role=analyst").json()["access_token"]
    headers = {"Authorization": f"Bearer {analyst}"}
    inc = "inc-chennai-flood-demo"

    # Video upload (missing GPS should mark detections missing_gps, never fabricate)
    mp4_bytes = _make_synthetic_mp4(tmp_path)
    vid_res = client.post(
        f"/api/v1/incidents/{inc}/upload-media",
        headers=headers,
        data={"sample_fps": "2.0"},
        files={"file": ("uav_clip.mp4", mp4_bytes, "video/mp4")},
    )
    assert vid_res.status_code == 200
    assert vid_res.json()["queued"] is True

    # Verify video asset processed in background and marked missing_gps honestly
    ov = client.get(f"/api/v1/incidents/{inc}/overview").json()
    vid_asset = next(a for a in ov["media_assets"] if a["id"] == vid_res.json()["asset"]["id"])
    assert vid_asset["status"] == "completed"
    assert vid_asset["frame_count"] >= 2
    assert vid_asset["has_gps"] is False

    # Before / After comparison
    before_png = _make_synthetic_disaster_png(640, 480)
    img_after = np.full((480, 640, 3), (30, 30, 200), dtype=np.uint8)
    _, buf = cv2.imencode(".png", img_after)
    cmp_res = client.post(
        f"/api/v1/incidents/{inc}/compare",
        headers=headers,
        files={
            "before_file": ("before.png", before_png, "image/png"),
            "after_file": ("after.png", buf.tobytes(), "image/png"),
        },
    )
    assert cmp_res.status_code == 200
    assert cmp_res.json()["changed_area_pct"] > 50.0
