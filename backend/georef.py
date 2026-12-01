"""Deterministic pinhole-camera georeferencing, Haversine evaluation, and GeoJSON/CSV exports."""

from __future__ import annotations

import csv
import io
import json
import math
from typing import Any

from .schemas import CameraMetadata, GroundTruthPoint

EARTH_RADIUS_M = 6_371_000.0


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Calculate great-circle distance in meters between two WGS84 points."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlng / 2.0) ** 2
    return 2.0 * EARTH_RADIUS_M * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _rotate_cam_to_enu(
    vx: float, vy: float, vz: float, yaw_deg: float, pitch_deg: float, roll_deg: float
) -> tuple[float, float, float]:
    """Rotate camera-frame ray (x right, y down, z forward) into ENU (East, North, Up).

    Convention:
    - At yaw=0 (North), pitch=-90 (nadir), roll=0:
      camera +z (optical axis) points straight down (ENU: 0, 0, -1),
      camera +x (image right) points East (1, 0, 0),
      camera -y (image up) points North (0, 1, 0).
    """
    # Convert from image-camera frame (x right, y down, z forward) to nadir-aligned body frame
    # first apply pitch relative to horizon (-90 is nadir), roll around forward, yaw clockwise from North.
    pitch_rad = math.radians(pitch_deg + 90.0)  # 0 at nadir, + tilts forward toward horizon
    roll_rad = math.radians(roll_deg)
    yaw_rad = math.radians(yaw_deg)

    # Start with nadir-aligned axes: x=right, y_up_img=-vy (forward when nadir), z_cam=-vz (down)
    bx = vx
    by = -vy
    bz = -vz

    # Roll around forward axis (by)
    cr, sr = math.cos(roll_rad), math.sin(roll_rad)
    rx = bx * cr + bz * sr
    ry = by
    rz = -bx * sr + bz * cr

    # Pitch tilt around right axis (rx): positive pitch_rad tilts optical axis (-z) forward (+y)
    cp, sp = math.cos(pitch_rad), math.sin(pitch_rad)
    px = rx
    py = ry * cp - rz * sp
    pz = ry * sp + rz * cp

    # Yaw clockwise from North (rotation in horizontal East-North plane)
    cy, sy = math.cos(yaw_rad), math.sin(yaw_rad)
    east = px * cy + py * sy
    north = -px * sy + py * cy
    up = pz
    return east, north, up


def project_pixel_to_wgs84(
    pixel_x: float,
    pixel_y: float,
    image_width: int,
    image_height: int,
    camera: CameraMetadata,
) -> dict[str, Any]:
    """Deterministically project an image pixel to WGS84 coordinates and uncertainty radius."""
    if (
        camera.gnss_lat is None
        or camera.gnss_lng is None
        or camera.altitude_m is None
    ):
        return {
            "lat": None,
            "lng": None,
            "uncertainty_m": None,
            "georef_status": "missing_gps",
        }

    if (
        image_width <= 0
        or image_height <= 0
        or not (-90.0 <= camera.gnss_lat <= 90.0)
        or not (-180.0 <= camera.gnss_lng <= 180.0)
        or camera.altitude_m <= 0.0
    ):
        return {
            "lat": None,
            "lng": None,
            "uncertainty_m": None,
            "georef_status": "invalid_metadata",
        }

    # Focal length in pixels
    fx = (camera.focal_length_mm / camera.sensor_width_mm) * float(image_width)
    fy = (camera.focal_length_mm / camera.sensor_height_mm) * float(image_height)
    cx = image_width / 2.0
    cy = image_height / 2.0

    # Normalized ray in camera coordinates
    ray_x = (pixel_x - cx) / fx
    ray_y = (pixel_y - cy) / fy
    ray_z = 1.0
    norm = math.sqrt(ray_x * ray_x + ray_y * ray_y + ray_z * ray_z)
    ray_x /= norm
    ray_y /= norm
    ray_z /= norm

    east, north, up = _rotate_cam_to_enu(
        ray_x, ray_y, ray_z, camera.yaw_deg, camera.pitch_deg, camera.roll_deg
    )

    # Ray must intersect ground plane below camera (up < -0.05)
    if up >= -0.05:
        return {
            "lat": None,
            "lng": None,
            "uncertainty_m": None,
            "georef_status": "invalid_metadata",
        }

    t = -camera.altitude_m / up
    d_east = east * t
    d_north = north * t

    lat_rad = math.radians(camera.gnss_lat)
    d_lat = (d_north / EARTH_RADIUS_M) * (180.0 / math.pi)
    cos_lat = max(0.01, math.cos(lat_rad))
    d_lng = (d_east / (EARTH_RADIUS_M * cos_lat)) * (180.0 / math.pi)

    est_lat = round(camera.gnss_lat + d_lat, 7)
    est_lng = round(camera.gnss_lng + d_lng, 7)

    if not (-90.0 <= est_lat <= 90.0 and -180.0 <= est_lng <= 180.0):
        return {
            "lat": None,
            "lng": None,
            "uncertainty_m": None,
            "georef_status": "invalid_metadata",
        }

    # Ground Sample Distance (GSD) and oblique propagation uncertainty
    gsd_m = (camera.altitude_m * camera.sensor_width_mm) / (
        camera.focal_length_mm * float(image_width)
    )
    oblique_factor = 1.0 / abs(up)
    attitude_err_m = camera.altitude_m * math.radians(1.2) * oblique_factor
    uncertainty_m = round(
        math.sqrt(
            camera.horizontal_accuracy_m ** 2
            + (gsd_m * 3.0) ** 2
            + attitude_err_m ** 2
        ),
        2,
    )

    return {
        "lat": est_lat,
        "lng": est_lng,
        "uncertainty_m": uncertainty_m,
        "georef_status": "georeferenced",
    }


def evaluate_ground_truth(
    camera: CameraMetadata,
    image_width: int,
    image_height: int,
    ground_truth: list[GroundTruthPoint],
) -> dict[str, Any]:
    """Evaluate georeferencing positional error against supplied ground-truth coordinates."""
    errors_m: list[float] = []
    point_results: list[dict[str, Any]] = []

    for idx, pt in enumerate(ground_truth):
        px = pt.pixel_x if pt.pixel_x is not None else image_width / 2.0
        py = pt.pixel_y if pt.pixel_y is not None else image_height / 2.0
        proj = project_pixel_to_wgs84(px, py, image_width, image_height, camera)
        if proj["georef_status"] != "georeferenced":
            raise ValueError(f"Ground truth point {idx} could not be georeferenced: {proj['georef_status']}")
        err = haversine_m(proj["lat"], proj["lng"], pt.true_lat, pt.true_lng)
        errors_m.append(err)
        point_results.append(
            {
                "index": idx,
                "estimated_lat": proj["lat"],
                "estimated_lng": proj["lng"],
                "true_lat": pt.true_lat,
                "true_lng": pt.true_lng,
                "error_m": round(err, 3),
                "uncertainty_m": proj["uncertainty_m"],
            }
        )

    mean_err = sum(errors_m) / len(errors_m)
    max_err = max(errors_m)
    rmse = math.sqrt(sum(e * e for e in errors_m) / len(errors_m))
    within_10m = (sum(1 for e in errors_m if e <= 10.0) / len(errors_m)) * 100.0

    return {
        "sample_count": len(errors_m),
        "mean_error_m": round(mean_err, 3),
        "max_error_m": round(max_err, 3),
        "rmse_m": round(rmse, 3),
        "within_10m_pct": round(within_10m, 1),
        "meets_10m_target": mean_err <= 10.0,
        "points": point_results,
    }


def export_detections_geojson(detections: list[dict[str, Any]]) -> dict[str, Any]:
    """Convert georeferenced detection rows into a GeoJSON FeatureCollection."""
    features: list[dict[str, Any]] = []
    for det in detections:
        lat = det.get("lat")
        lng = det.get("lng")
        if lat is None or lng is None:
            continue
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [lng, lat]},
                "properties": {
                    "id": det["id"],
                    "incident_id": det["incident_id"],
                    "asset_id": det["asset_id"],
                    "label": det["label"],
                    "damage_class": det["damage_class"],
                    "confidence": det["confidence"],
                    "bbox": det["bbox"],
                    "timestamp_sec": det["timestamp_sec"],
                    "uncertainty_m": det["uncertainty_m"],
                    "provenance": det["provenance"],
                    "model_name": det["model_name"],
                    "created_at": det["created_at"],
                },
            }
        )
    return {"type": "FeatureCollection", "features": features}


def export_detections_csv(detections: list[dict[str, Any]]) -> str:
    """Serialize detection rows into a safe RFC-4180 CSV string."""
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "id",
            "incident_id",
            "asset_id",
            "label",
            "damage_class",
            "confidence",
            "x1",
            "y1",
            "x2",
            "y2",
            "frame_index",
            "timestamp_sec",
            "latitude",
            "longitude",
            "uncertainty_m",
            "georef_status",
            "provenance",
            "model_name",
            "created_at",
        ]
    )
    for det in detections:
        bbox = det["bbox"]
        writer.writerow(
            [
                det["id"],
                det["incident_id"],
                det["asset_id"],
                det["label"],
                det["damage_class"],
                det["confidence"],
                bbox["x1"],
                bbox["y1"],
                bbox["x2"],
                bbox["y2"],
                det["frame_index"],
                det["timestamp_sec"],
                det.get("lat") if det.get("lat") is not None else "",
                det.get("lng") if det.get("lng") is not None else "",
                det.get("uncertainty_m") if det.get("uncertainty_m") is not None else "",
                det["georef_status"],
                det["provenance"],
                det["model_name"],
                det["created_at"],
            ]
        )
    return output.getvalue()
