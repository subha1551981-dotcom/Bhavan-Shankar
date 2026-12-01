"""Deterministic computer vision inference (YOLO + OpenCV), video frame sampling, caching, and before/after comparison."""

from __future__ import annotations

import hashlib
import os
import secrets
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import psutil
from PIL import ExifTags, Image

from .config import (
    ANNOTATED_DIR,
    DEFAULT_VIDEO_SAMPLE_FPS,
    INFERENCE_MAX_DIMENSION,
    MAX_VIDEO_SAMPLED_FRAMES,
)
from .georef import project_pixel_to_wgs84
from .schemas import CameraMetadata, DamageClass

# COCO class mapping to disaster-relevant labels
_YOLO_DISASTER_MAP: dict[str, str] = {
    "person": "person",
    "car": "vehicle",
    "truck": "vehicle",
    "bus": "vehicle",
    "motorcycle": "vehicle",
    "bicycle": "vehicle",
    "boat": "boat",
    "airplane": "aircraft",
}

_DAMAGE_COLORS_BGR: dict[str, tuple[int, int, int]] = {
    DamageClass.SEVERE.value: (38, 38, 220),
    DamageClass.MODERATE.value: (6, 119, 217),
    DamageClass.MINOR.value: (199, 132, 2),
    DamageClass.NO_VISIBLE_DAMAGE.value: (74, 163, 22),
    DamageClass.UNKNOWN.value: (148, 163, 184),
}

_MODEL_SINGLETON: Any = None
_MODEL_LOAD_ATTEMPTED: bool = False
_MODEL_NAME: str = "OpenCV-DisasterCV-CPU"


def get_device_name() -> str:
    try:
        import torch

        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:
        return "cpu"


def get_yolo_model() -> tuple[Any | None, str]:
    """Load YOLOv8n once if weights exist locally or ultralytics succeeds; otherwise return OpenCV detector."""
    global _MODEL_SINGLETON, _MODEL_LOAD_ATTEMPTED, _MODEL_NAME
    if _MODEL_LOAD_ATTEMPTED:
        return _MODEL_SINGLETON, _MODEL_NAME

    _MODEL_LOAD_ATTEMPTED = True
    weights_path = Path(__file__).resolve().parent.parent / "yolov8n.pt"
    allow_download = os.getenv("RESQ_ALLOW_YOLO_DOWNLOAD", "false").lower() == "true"
    if not weights_path.exists() and not allow_download:
        _MODEL_NAME = f"OpenCV-DisasterCV-{get_device_name().upper()}"
        return None, _MODEL_NAME

    try:
        from ultralytics import YOLO

        device = get_device_name()
        model = YOLO(str(weights_path) if weights_path.exists() else "yolov8n.pt")
        model.to(device)
        _MODEL_SINGLETON = model
        _MODEL_NAME = f"YOLOv8n+OpenCV-{device.upper()}"
    except Exception:
        _MODEL_SINGLETON = None
        _MODEL_NAME = f"OpenCV-DisasterCV-{get_device_name().upper()}"
    return _MODEL_SINGLETON, _MODEL_NAME


def get_memory_rss_mb() -> float:
    rss = psutil.Process(os.getpid()).memory_info().rss
    return round(rss / (1024.0 * 1024.0), 2)


def compute_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def extract_exif_gps(image_path: Path) -> dict[str, float] | None:
    """Extract GPS latitude/longitude/altitude from image EXIF metadata if present."""
    try:
        with Image.open(image_path) as img:
            exif = img.getexif()
            if not exif:
                return None
            gps_ifd = exif.get_ifd(ExifTags.IFD.GPSInfo)
            if not gps_ifd:
                return None

            def _to_deg(vals: Any) -> float:
                d = float(vals[0])
                m = float(vals[1])
                s = float(vals[2])
                return d + m / 60.0 + s / 3600.0

            lat_vals = gps_ifd.get(2)
            lat_ref = gps_ifd.get(1, "N")
            lng_vals = gps_ifd.get(4)
            lng_ref = gps_ifd.get(3, "E")
            if not lat_vals or not lng_vals:
                return None
            lat = _to_deg(lat_vals) * (-1 if str(lat_ref).upper() == "S" else 1)
            lng = _to_deg(lng_vals) * (-1 if str(lng_ref).upper() == "W" else 1)
            alt_val = gps_ifd.get(6)
            alt = float(alt_val) if alt_val is not None else 120.0
            return {"gnss_lat": round(lat, 7), "gnss_lng": round(lng, 7), "altitude_m": max(5.0, alt)}
    except Exception:
        return None


def resize_for_inference(frame: np.ndarray, max_dim: int = INFERENCE_MAX_DIMENSION) -> tuple[np.ndarray, float]:
    """Resize image proportionally so max(width, height) <= max_dim."""
    h, w = frame.shape[:2]
    longest = max(h, w)
    if longest <= max_dim:
        return frame, 1.0
    scale = max_dim / float(longest)
    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))
    resized = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)
    return resized, scale


def _classify_roi_damage(roi: np.ndarray, label: str) -> DamageClass:
    """Deterministic OpenCV damage severity heuristic based on edge density, water saturation, and variance."""
    if roi.size == 0:
        return DamageClass.UNKNOWN

    hsv = cv2.cvtColor(roi, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)

    # Water / flood hue-saturation signature (murky brown/blue/teal)
    water_mask = cv2.inRange(hsv, np.array([10, 25, 25]), np.array([125, 220, 210]))
    water_ratio = float(np.count_nonzero(water_mask)) / float(roi.shape[0] * roi.shape[1])

    # Edge fragmentation (debris / collapsed roof / cracked road)
    edges = cv2.Canny(gray, 60, 160)
    edge_ratio = float(np.count_nonzero(edges)) / float(roi.shape[0] * roi.shape[1])

    if label == "flooded_area":
        if water_ratio > 0.55:
            return DamageClass.SEVERE
        if water_ratio > 0.3:
            return DamageClass.MODERATE
        return DamageClass.MINOR

    if label in {"damaged_building", "blocked_road"}:
        if edge_ratio > 0.22 or water_ratio > 0.45:
            return DamageClass.SEVERE
        if edge_ratio > 0.14 or water_ratio > 0.25:
            return DamageClass.MODERATE
        return DamageClass.MINOR

    if label in {"building", "road"}:
        if edge_ratio > 0.24 and water_ratio > 0.35:
            return DamageClass.SEVERE
        if water_ratio > 0.28:
            return DamageClass.MODERATE
        if edge_ratio > 0.19:
            return DamageClass.MINOR
        return DamageClass.NO_VISIBLE_DAMAGE

    if label in {"person", "vehicle", "boat"}:
        if water_ratio > 0.35:
            return DamageClass.MODERATE
        return DamageClass.MINOR

    return DamageClass.UNKNOWN


def _detect_disaster_regions_opencv(frame: np.ndarray) -> list[dict[str, Any]]:
    """Deterministic OpenCV segmentation for flooded zones, damaged structures, and road corridors."""
    h, w = frame.shape[:2]
    total_area = float(h * w)
    results: list[dict[str, Any]] = []

    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)

    # 1. Flooded water regions (muddy floodwater or standing water hues)
    flood_mask_blue = cv2.inRange(hsv, np.array([85, 35, 30]), np.array([130, 255, 220]))
    flood_mask_silt = cv2.inRange(hsv, np.array([12, 40, 35]), np.array([32, 180, 175]))
    flood_mask = cv2.bitwise_or(flood_mask_blue, flood_mask_silt)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7))
    flood_clean = cv2.morphologyEx(flood_mask, cv2.MORPH_CLOSE, kernel)
    contours, _ = cv2.findContours(flood_clean, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    for cnt in sorted(contours, key=cv2.contourArea, reverse=True)[:4]:
        area = cv2.contourArea(cnt)
        if area < total_area * 0.015:
            continue
        x, y, bw, bh = cv2.boundingRect(cnt)
        conf = min(0.95, 0.62 + (area / total_area) * 0.8)
        roi = frame[y : y + bh, x : x + bw]
        dmg = _classify_roi_damage(roi, "flooded_area")
        results.append(
            {
                "label": "flooded_area",
                "damage_class": dmg.value,
                "confidence": round(conf, 3),
                "x1": float(x),
                "y1": float(y),
                "x2": float(x + bw),
                "y2": float(y + bh),
            }
        )

    # 2. High-texture rubble / damaged structural clusters
    lap = np.abs(cv2.Laplacian(gray, cv2.CV_64F))
    lap_norm = np.uint8(np.clip(lap, 0, 255))
    _, rubble_mask = cv2.threshold(lap_norm, 42, 255, cv2.THRESH_BINARY)
    rubble_dilated = cv2.dilate(rubble_mask, cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9)))
    r_contours, _ = cv2.findContours(rubble_dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    for cnt in sorted(r_contours, key=cv2.contourArea, reverse=True)[:5]:
        area = cv2.contourArea(cnt)
        if area < total_area * 0.01 or area > total_area * 0.6:
            continue
        x, y, bw, bh = cv2.boundingRect(cnt)
        aspect = bw / max(1.0, float(bh))
        roi = frame[y : y + bh, x : x + bw]
        if aspect > 2.8 or aspect < 0.35:
            label = "blocked_road"
        else:
            label = "damaged_building"
        dmg = _classify_roi_damage(roi, label)
        conf = min(0.91, 0.58 + (area / total_area) * 1.1)
        results.append(
            {
                "label": label,
                "damage_class": dmg.value,
                "confidence": round(conf, 3),
                "x1": float(x),
                "y1": float(y),
                "x2": float(x + bw),
                "y2": float(y + bh),
            }
        )

    return results


def run_frame_inference(frame: np.ndarray) -> tuple[list[dict[str, Any]], str]:
    """Run YOLO (if available) + OpenCV disaster detector on a resized frame."""
    model, model_name = get_yolo_model()
    detections: list[dict[str, Any]] = []

    if model is not None:
        try:
            preds = model.predict(frame, verbose=False, conf=0.25)
            for pred in preds:
                names = pred.names
                for box in pred.boxes:
                    cls_idx = int(box.cls[0])
                    raw_name = str(names.get(cls_idx, "object"))
                    mapped = _YOLO_DISASTER_MAP.get(raw_name, raw_name)
                    x1, y1, x2, y2 = [float(v) for v in box.xyxy[0].tolist()]
                    conf = float(box.conf[0])
                    ix1, iy1 = max(0, int(x1)), max(0, int(y1))
                    ix2, iy2 = min(frame.shape[1], int(x2)), min(frame.shape[0], int(y2))
                    roi = frame[iy1:iy2, ix1:ix2]
                    dmg = _classify_roi_damage(roi, mapped)
                    detections.append(
                        {
                            "label": mapped,
                            "damage_class": dmg.value,
                            "confidence": round(conf, 3),
                            "x1": round(x1, 1),
                            "y1": round(y1, 1),
                            "x2": round(x2, 1),
                            "y2": round(y2, 1),
                        }
                    )
        except Exception:
            pass

    detections.extend(_detect_disaster_regions_opencv(frame))
    return detections, model_name


def draw_annotated_frame(frame: np.ndarray, detections: list[dict[str, Any]], output_path: Path) -> None:
    """Render deterministic bounding boxes and severity labels onto an output image."""
    annotated = frame.copy()
    for det in detections:
        x1, y1, x2, y2 = int(det["x1"]), int(det["y1"]), int(det["x2"]), int(det["y2"])
        color = _DAMAGE_COLORS_BGR.get(det["damage_class"], (148, 163, 184))
        cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2)
        text = f"{det['label']} [{det['damage_class']}] {det['confidence']:.2f}"
        ty = max(18, y1 - 6)
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, 0.48, 1)
        cv2.rectangle(annotated, (x1, ty - th - 6), (x1 + tw + 8, ty + 4), color, -1)
        cv2.putText(
            annotated,
            text,
            (x1 + 4, ty - 2),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.48,
            (255, 255, 255),
            1,
            cv2.LINE_AA,
        )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(output_path), annotated)


def process_image_asset(
    image_path: Path,
    camera: CameraMetadata,
    cached_detections: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Process an image asset with resizing, detection, annotation, and georeferencing."""
    start = time.perf_counter()
    raw = cv2.imread(str(image_path))
    if raw is None:
        raise ValueError("Unable to decode image file.")

    resized, _ = resize_for_inference(raw)
    h, w = resized.shape[:2]

    cache_hit = cached_detections is not None
    if cached_detections is not None:
        raw_dets = cached_detections
        _, model_name = get_yolo_model()
    else:
        raw_dets, model_name = run_frame_inference(resized)

    annotated_filename = f"ann_{secrets.token_hex(6)}.jpg"
    annotated_path = ANNOTATED_DIR / annotated_filename
    draw_annotated_frame(resized, raw_dets, annotated_path)

    georef_dets: list[dict[str, Any]] = []
    for d in raw_dets:
        cx = (d["x1"] + d["x2"]) / 2.0
        cy = (d["y1"] + d["y2"]) / 2.0
        geo = project_pixel_to_wgs84(cx, cy, w, h, camera)
        georef_dets.append(
            {
                **d,
                "frame_index": 0,
                "timestamp_sec": 0.0,
                "lat": geo["lat"],
                "lng": geo["lng"],
                "uncertainty_m": geo["uncertainty_m"],
                "georef_status": geo["georef_status"],
                "model_name": model_name,
            }
        )

    elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
    return {
        "width": w,
        "height": h,
        "frame_count": 1,
        "annotated_path": str(annotated_path),
        "annotated_filename": annotated_filename,
        "detections": georef_dets,
        "raw_detections": raw_dets,
        "model_name": model_name,
        "inference_ms": elapsed_ms,
        "memory_rss_mb": get_memory_rss_mb(),
        "cache_hit": cache_hit,
    }


def process_video_asset(
    video_path: Path,
    camera: CameraMetadata,
    sample_fps: float = DEFAULT_VIDEO_SAMPLE_FPS,
    max_frames: int = MAX_VIDEO_SAMPLED_FRAMES,
) -> dict[str, Any]:
    """Sample frames from a video at configurable FPS, run CV, annotate keyframe, and georeference."""
    start = time.perf_counter()
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError("Unable to decode video stream.")

    native_fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    if native_fps <= 0:
        native_fps = 25.0
    stride = max(1, int(round(native_fps / max(0.1, sample_fps))))

    sampled_count = 0
    frame_idx = 0
    all_detections: list[dict[str, Any]] = []
    model_name = _MODEL_NAME
    best_frame: np.ndarray | None = None
    best_frame_dets: list[dict[str, Any]] = []
    width, height = 0, 0

    try:
        while sampled_count < max_frames:
            ok, frame = cap.read()
            if not ok:
                break
            if frame_idx % stride == 0:
                resized, _ = resize_for_inference(frame)
                height, width = resized.shape[:2]
                dets, model_name = run_frame_inference(resized)
                ts_sec = round(frame_idx / native_fps, 2)
                if best_frame is None or len(dets) > len(best_frame_dets):
                    best_frame = resized.copy()
                    best_frame_dets = dets
                for d in dets:
                    cx = (d["x1"] + d["x2"]) / 2.0
                    cy = (d["y1"] + d["y2"]) / 2.0
                    geo = project_pixel_to_wgs84(cx, cy, width, height, camera)
                    all_detections.append(
                        {
                            **d,
                            "frame_index": frame_idx,
                            "timestamp_sec": ts_sec,
                            "lat": geo["lat"],
                            "lng": geo["lng"],
                            "uncertainty_m": geo["uncertainty_m"],
                            "georef_status": geo["georef_status"],
                            "model_name": model_name,
                        }
                    )
                sampled_count += 1
            frame_idx += 1
    finally:
        cap.release()

    if sampled_count == 0 or best_frame is None:
        raise ValueError("Video contained no readable frames.")

    annotated_filename = f"ann_vid_{secrets.token_hex(6)}.jpg"
    annotated_path = ANNOTATED_DIR / annotated_filename
    draw_annotated_frame(best_frame, best_frame_dets, annotated_path)

    elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
    return {
        "width": width,
        "height": height,
        "frame_count": sampled_count,
        "sample_fps": sample_fps,
        "annotated_path": str(annotated_path),
        "annotated_filename": annotated_filename,
        "detections": all_detections,
        "model_name": model_name,
        "inference_ms": elapsed_ms,
        "memory_rss_mb": get_memory_rss_mb(),
        "cache_hit": False,
    }


def compute_before_after_diff(before_path: Path, after_path: Path) -> dict[str, Any]:
    """Compute deterministic pixel-level change map between before and after disaster imagery."""
    start = time.perf_counter()
    img_a = cv2.imread(str(before_path))
    img_b = cv2.imread(str(after_path))
    if img_a is None or img_b is None:
        raise ValueError("Unable to decode before/after image pair.")

    res_a, _ = resize_for_inference(img_a, 960)
    h, w = res_a.shape[:2]
    res_b = cv2.resize(img_b, (w, h), interpolation=cv2.INTER_AREA)

    blur_a = cv2.GaussianBlur(res_a, (5, 5), 0)
    blur_b = cv2.GaussianBlur(res_b, (5, 5), 0)
    diff_bgr = cv2.absdiff(blur_a, blur_b)
    diff_max = np.max(diff_bgr, axis=2)
    _, thresh = cv2.threshold(diff_max, 36, 255, cv2.THRESH_BINARY)
    thresh = cv2.morphologyEx(thresh, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))

    changed_pixels = int(np.count_nonzero(thresh))
    changed_pct = round((changed_pixels / float(h * w)) * 100.0, 2)

    # Highlight changes in crimson overlay on after image
    overlay = res_b.copy()
    overlay[thresh > 0] = (45, 45, 225)
    blended = cv2.addWeighted(res_b, 0.65, overlay, 0.35, 0)

    diff_filename = f"diff_{secrets.token_hex(6)}.jpg"
    diff_path = ANNOTATED_DIR / diff_filename
    diff_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(diff_path), blended)

    contours, _ = cv2.findContours(thresh, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    major_regions = sum(1 for c in contours if cv2.contourArea(c) > (h * w * 0.005))

    return {
        "width": w,
        "height": h,
        "changed_area_pct": changed_pct,
        "major_change_clusters": major_regions,
        "diff_image_url": f"/api/v1/media/annotated/{diff_filename}",
        "processing_ms": round((time.perf_counter() - start) * 1000.0, 2),
    }
