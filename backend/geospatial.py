"""Geospatial intelligence engine using Shapely and GeoPandas for facility access, flood overlap, and dataset ingestion."""

from __future__ import annotations

import csv
import io
import json
import secrets
from typing import Any

import geopandas as gpd
from shapely.geometry import LineString, Point, Polygon

from .georef import haversine_m


def _to_shapely_polygon(coords_lat_lng: list[list[float]]) -> Polygon | None:
    if len(coords_lat_lng) < 3:
        return None
    # Shapely uses (x=lng, y=lat)
    pts = [(float(pt[1]), float(pt[0])) for pt in coords_lat_lng]
    poly = Polygon(pts)
    if not poly.is_valid:
        poly = poly.buffer(0)
    return poly if not poly.is_empty else None


def _to_shapely_line(coords_lat_lng: list[list[float]]) -> LineString | None:
    if len(coords_lat_lng) < 2:
        return None
    pts = [(float(pt[1]), float(pt[0])) for pt in coords_lat_lng]
    return LineString(pts)


def analyze_geospatial_context(
    facilities: list[dict[str, Any]],
    roads: list[dict[str, Any]],
    flood_zones: list[dict[str, Any]],
    detections: list[dict[str, Any]],
) -> dict[str, Any]:
    """Compute spatial relationships across facilities, blocked roads, flood polygons, and detections."""
    blocked_lines: list[tuple[dict[str, Any], LineString]] = []
    disrupted_lines: list[tuple[dict[str, Any], LineString]] = []
    accessible_roads = 0
    partial_roads = 0
    blocked_road_count = 0

    for road in roads:
        status = road["status"]
        if status == "accessible":
            accessible_roads += 1
        elif status == "partially_blocked":
            partial_roads += 1
            line = _to_shapely_line(road["coordinates"])
            if line is not None:
                disrupted_lines.append((road, line))
        else:
            blocked_road_count += 1
            line = _to_shapely_line(road["coordinates"])
            if line is not None:
                blocked_lines.append((road, line))
                disrupted_lines.append((road, line))

    flood_polys: list[tuple[dict[str, Any], Polygon]] = []
    total_flood_sq_km = 0.0
    for fz in flood_zones:
        total_flood_sq_km += float(fz.get("area_sq_km", 0.0))
        poly = _to_shapely_polygon(fz["polygon"])
        if poly is not None:
            flood_polys.append((fz, poly))

    # Build GeoPandas GeoDataFrame of georeferenced detections
    geo_rows = [d for d in detections if d.get("lat") is not None and d.get("lng") is not None]
    detections_inside_flood = 0
    if geo_rows:
        gdf = gpd.GeoDataFrame(
            geo_rows,
            geometry=[Point(float(d["lng"]), float(d["lat"])) for d in geo_rows],
            crs="EPSG:4326",
        )
        for pt in gdf.geometry:
            if any(poly.contains(pt) for _, poly in flood_polys):
                detections_inside_flood += 1

    facility_assessments: list[dict[str, Any]] = []
    for fac in facilities:
        f_pt = Point(float(fac["lng"]), float(fac["lat"]))
        in_flood = any(poly.contains(f_pt) for _, poly in flood_polys)

        min_blocked_m: float | None = None
        for _, line in blocked_lines:
            nearest_pt = line.interpolate(line.project(f_pt))
            dist_m = haversine_m(fac["lat"], fac["lng"], nearest_pt.y, nearest_pt.x)
            if min_blocked_m is None or dist_m < min_blocked_m:
                min_blocked_m = round(dist_m, 1)

        min_disrupted_m: float | None = None
        for _, line in disrupted_lines:
            nearest_pt = line.interpolate(line.project(f_pt))
            dist_m = haversine_m(fac["lat"], fac["lng"], nearest_pt.y, nearest_pt.x)
            if min_disrupted_m is None or dist_m < min_disrupted_m:
                min_disrupted_m = round(dist_m, 1)

        is_accessible = (
            fac["operational_status"] != "offline"
            and not in_flood
            and (min_blocked_m is None or min_blocked_m > 220.0)
            and not (fac["operational_status"] == "limited" and min_disrupted_m is not None and min_disrupted_m <= 250.0)
        )
        facility_assessments.append(
            {
                **fac,
                "accessible": is_accessible,
                "in_flood_zone": in_flood,
                "nearest_blocked_road_m": min_disrupted_m if not is_accessible else min_blocked_m,
            }
        )

    return {
        "total_facilities": len(facility_assessments),
        "accessible_facilities": sum(1 for f in facility_assessments if f["accessible"]),
        "isolated_facilities": sum(1 for f in facility_assessments if not f["accessible"]),
        "road_summary": {
            "accessible": accessible_roads,
            "partially_blocked": partial_roads,
            "blocked": blocked_road_count,
        },
        "total_flood_area_sq_km": round(total_flood_sq_km, 2),
        "detections_inside_flood_polygons": detections_inside_flood,
        "facilities": facility_assessments,
    }


def nearest_accessible_facility(
    lat: float,
    lng: float,
    facilities: list[dict[str, Any]],
    facility_type: str,
) -> tuple[str | None, float | None]:
    """Find nearest operational & accessible facility of a requested type."""
    best_name: str | None = None
    best_km: float | None = None
    for fac in facilities:
        if fac["facility_type"] != facility_type:
            continue
        if not fac.get("accessible", True) or fac.get("operational_status") == "offline":
            continue
        dist_km = round(haversine_m(lat, lng, fac["lat"], fac["lng"]) / 1000.0, 2)
        if best_km is None or dist_km < best_km:
            best_km = dist_km
            best_name = fac["name"]
    return best_name, best_km


def parse_gis_dataset_bytes(
    payload: bytes,
    filename: str,
    incident_id: str,
) -> dict[str, list[dict[str, Any]]]:
    """Parse uploaded GeoJSON or CSV into validated facility, road, or flood zone records."""
    text = payload.decode("utf-8")
    lower = filename.lower()
    facilities: list[dict[str, Any]] = []
    roads: list[dict[str, Any]] = []
    flood_zones: list[dict[str, Any]] = []

    if lower.endswith((".geojson", ".json")):
        data = json.loads(text)
        features = data.get("features") if isinstance(data, dict) else None
        if not isinstance(features, list):
            raise ValueError("GeoJSON must contain a 'features' array.")
        for feat in features[:200]:
            geom = feat.get("geometry") or {}
            props = feat.get("properties") or {}
            gtype = geom.get("type")
            coords = geom.get("coordinates")
            if gtype == "Point" and isinstance(coords, list) and len(coords) >= 2:
                lng, lat = float(coords[0]), float(coords[1])
                if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
                    continue
                ftype = str(props.get("facility_type", "shelter"))
                if ftype not in {"hospital", "shelter", "fire_station", "water_plant", "helipad"}:
                    ftype = "shelter"
                facilities.append(
                    {
                        "id": f"fac-{secrets.token_hex(4)}",
                        "incident_id": incident_id,
                        "name": str(props.get("name", "Uploaded Facility"))[:120],
                        "facility_type": ftype,
                        "lat": lat,
                        "lng": lng,
                        "capacity": max(1, int(props.get("capacity", 100))),
                        "available_beds_or_slots": max(0, int(props.get("available_beds_or_slots", 50))),
                        "operational_status": str(props.get("operational_status", "operational"))
                        if props.get("operational_status") in {"operational", "limited", "offline"}
                        else "operational",
                        "accessible": 1,
                        "nearest_blocked_road_m": None,
                        "provenance": "real_inference",
                    }
                )
            elif gtype == "LineString" and isinstance(coords, list) and len(coords) >= 2:
                lat_lngs = [[float(c[1]), float(c[0])] for c in coords if len(c) >= 2]
                rstatus = str(props.get("status", "accessible"))
                if rstatus not in {"accessible", "partially_blocked", "blocked"}:
                    rstatus = "accessible"
                roads.append(
                    {
                        "id": f"road-{secrets.token_hex(4)}",
                        "incident_id": incident_id,
                        "name": str(props.get("name", "Uploaded Road Segment"))[:120],
                        "status": rstatus,
                        "reason": str(props.get("reason", "Imported via GIS dataset"))[:200],
                        "coordinates": lat_lngs,
                        "provenance": "real_inference",
                    }
                )
            elif gtype == "Polygon" and isinstance(coords, list) and coords:
                ring = coords[0]
                lat_lngs = [[float(c[1]), float(c[0])] for c in ring if len(c) >= 2]
                sev = str(props.get("severity", "moderate"))
                if sev not in {"no_visible_damage", "minor", "moderate", "severe", "unknown"}:
                    sev = "moderate"
                flood_zones.append(
                    {
                        "id": f"flood-{secrets.token_hex(4)}",
                        "incident_id": incident_id,
                        "name": str(props.get("name", "Uploaded Flood Polygon"))[:120],
                        "depth_estimate_m": float(props.get("depth_estimate_m", 0.8)),
                        "severity": sev,
                        "area_sq_km": float(props.get("area_sq_km", 0.75)),
                        "polygon": lat_lngs,
                        "provenance": "real_inference",
                    }
                )
    else:
        reader = csv.DictReader(io.StringIO(text))
        for row in reader:
            try:
                lat = float(row.get("lat") or row.get("latitude") or "")
                lng = float(row.get("lng") or row.get("longitude") or "")
            except ValueError:
                continue
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
                continue
            ftype = str(row.get("facility_type", "shelter")).strip().lower()
            if ftype not in {"hospital", "shelter", "fire_station", "water_plant", "helipad"}:
                ftype = "shelter"
            facilities.append(
                {
                    "id": f"fac-{secrets.token_hex(4)}",
                    "incident_id": incident_id,
                    "name": str(row.get("name", "CSV Facility"))[:120],
                    "facility_type": ftype,
                    "lat": lat,
                    "lng": lng,
                    "capacity": max(1, int(float(row.get("capacity", 100) or 100))),
                    "available_beds_or_slots": max(0, int(float(row.get("available_beds_or_slots", 50) or 50))),
                    "operational_status": "operational",
                    "accessible": 1,
                    "nearest_blocked_road_m": None,
                    "provenance": "real_inference",
                }
            )

    if not facilities and not roads and not flood_zones:
        raise ValueError("Dataset contained no valid geospatial records.")
    return {"facilities": facilities, "roads": roads, "flood_zones": flood_zones}
