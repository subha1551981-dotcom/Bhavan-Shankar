"""Five-agent structured orchestration pipeline and hypothetical disaster simulator."""

from __future__ import annotations

import json
import secrets
import time
from collections import Counter
from typing import Any

from shapely.geometry import Point, Polygon

from .geospatial import analyze_geospatial_context, nearest_accessible_facility
from .schemas import DamageClass, PriorityLevel, SimulationRequest


def _score_to_priority(score: float) -> PriorityLevel:
    if score >= 75.0:
        return PriorityLevel.CRITICAL
    if score >= 55.0:
        return PriorityLevel.HIGH
    if score >= 35.0:
        return PriorityLevel.MEDIUM
    return PriorityLevel.LOW


def run_five_agent_pipeline(
    incident: dict[str, Any],
    detections: list[dict[str, Any]],
    facilities: list[dict[str, Any]],
    roads: list[dict[str, Any]],
    flood_zones: list[dict[str, Any]],
    zones: list[dict[str, Any]],
    resources: list[dict[str, Any]],
) -> dict[str, Any]:
    """Execute all 5 cooperating agents sequentially with structured JSON handoffs."""
    run_id = f"run-{secrets.token_hex(5)}"
    messages: list[dict[str, Any]] = []
    provenance = "real_inference" if any(d["provenance"] == "real_inference" for d in detections) else "demo_data"

    # 1. Image Intelligence Agent
    t0 = time.perf_counter()
    class_counts = Counter(d["label"] for d in detections)
    georef_count = sum(1 for d in detections if d["georef_status"] == "georeferenced")
    missing_gps_count = sum(1 for d in detections if d["georef_status"] != "georeferenced")
    img_payload = {
        "total_detections": len(detections),
        "class_breakdown": dict(class_counts),
        "georeferenced_count": georef_count,
        "missing_gps_count": missing_gps_count,
        "provenance": provenance,
    }
    messages.append(
        {
            "id": f"amsg-{secrets.token_hex(5)}",
            "run_id": run_id,
            "incident_id": incident["id"],
            "step_order": 1,
            "agent_name": "Image Intelligence Agent",
            "target_agent": "Damage Assessment Agent",
            "summary": (
                f"Consolidated {len(detections)} detections across {len(class_counts)} object classes "
                f"({georef_count} georeferenced, {missing_gps_count} awaiting GPS)."
            ),
            "payload": img_payload,
            "duration_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            "provenance": provenance,
        }
    )

    # 2. Damage Assessment Agent
    t1 = time.perf_counter()
    sev_counts = Counter(d["damage_class"] for d in detections)
    severe_count = sev_counts.get(DamageClass.SEVERE.value, 0)
    moderate_count = sev_counts.get(DamageClass.MODERATE.value, 0)
    minor_count = sev_counts.get(DamageClass.MINOR.value, 0)
    dmg_payload = {
        "severity_counts": {
            "no_visible_damage": sev_counts.get(DamageClass.NO_VISIBLE_DAMAGE.value, 0),
            "minor": minor_count,
            "moderate": moderate_count,
            "severe": severe_count,
            "unknown": sev_counts.get(DamageClass.UNKNOWN.value, 0),
        },
        "weighted_damage_index": round(severe_count * 12.0 + moderate_count * 6.0 + minor_count * 2.0, 1),
    }
    messages.append(
        {
            "id": f"amsg-{secrets.token_hex(5)}",
            "run_id": run_id,
            "incident_id": incident["id"],
            "step_order": 2,
            "agent_name": "Damage Assessment Agent",
            "target_agent": "Geospatial Intelligence Agent",
            "summary": (
                f"Assessed {severe_count} severe, {moderate_count} moderate, and {minor_count} minor impact detections."
            ),
            "payload": dmg_payload,
            "duration_ms": round((time.perf_counter() - t1) * 1000.0, 2),
            "provenance": provenance,
        }
    )

    # 3. Geospatial Intelligence Agent
    t2 = time.perf_counter()
    geo_ctx = analyze_geospatial_context(facilities, roads, flood_zones, detections)
    geo_payload = {
        "accessible_facilities": geo_ctx["accessible_facilities"],
        "isolated_facilities": geo_ctx["isolated_facilities"],
        "road_summary": geo_ctx["road_summary"],
        "total_flood_area_sq_km": geo_ctx["total_flood_area_sq_km"],
        "detections_inside_flood_polygons": geo_ctx["detections_inside_flood_polygons"],
    }
    messages.append(
        {
            "id": f"amsg-{secrets.token_hex(5)}",
            "run_id": run_id,
            "incident_id": incident["id"],
            "step_order": 3,
            "agent_name": "Geospatial Intelligence Agent",
            "target_agent": "Emergency Prioritisation Agent",
            "summary": (
                f"Mapped {geo_ctx['accessible_facilities']} accessible and {geo_ctx['isolated_facilities']} isolated facilities; "
                f"{geo_ctx['road_summary']['blocked']} blocked roads and {geo_ctx['total_flood_area_sq_km']} sq km flooded."
            ),
            "payload": geo_payload,
            "duration_ms": round((time.perf_counter() - t2) * 1000.0, 2),
            "provenance": provenance,
        }
    )

    # 4. Emergency Prioritisation Agent
    t3 = time.perf_counter()
    updated_zones: list[dict[str, Any]] = []
    for zone in zones:
        poly = Polygon([(pt[1], pt[0]) for pt in zone["polygon"]]) if len(zone["polygon"]) >= 3 else None
        zone_severe = 0
        for d in detections:
            if d.get("lat") is not None and d.get("lng") is not None and poly is not None:
                if poly.contains(Point(float(d["lng"]), float(d["lat"]))) and d["damage_class"] == "severe":
                    zone_severe += 1
        effective_severe = max(zone_severe, zone["severe_damage_count"])

        # Deterministic multi-factor score (0 - 100)
        access_penalty = 25.0 if zone["road_accessibility"] == "cut_off" else 14.0 if zone["road_accessibility"] == "restricted" else 0.0
        pop_factor = min(25.0, (zone["estimated_population"] / 15000.0) * 25.0)
        flood_factor = min(30.0, (zone["flooded_area_pct"] / 100.0) * 35.0)
        sev_factor = min(20.0, effective_severe * 8.0)
        score = round(min(100.0, access_penalty + pop_factor + flood_factor + sev_factor), 1)
        level = _score_to_priority(score)

        hosp_name, hosp_km = nearest_accessible_facility(
            zone["centroid_lat"], zone["centroid_lng"], geo_ctx["facilities"], "hospital"
        )
        shelt_name, shelt_km = nearest_accessible_facility(
            zone["centroid_lat"], zone["centroid_lng"], geo_ctx["facilities"], "shelter"
        )
        updated_zones.append(
            {
                **zone,
                "priority_level": level.value,
                "priority_score": score,
                "severe_damage_count": effective_severe,
                "nearest_hospital_name": hosp_name or zone.get("nearest_hospital_name"),
                "nearest_hospital_km": hosp_km if hosp_km is not None else zone.get("nearest_hospital_km"),
                "nearest_shelter_name": shelt_name or zone.get("nearest_shelter_name"),
                "nearest_shelter_km": shelt_km if shelt_km is not None else zone.get("nearest_shelter_km"),
            }
        )

    updated_zones.sort(key=lambda z: z["priority_score"], reverse=True)
    prio_payload = {
        "ranked_zones": [
            {
                "id": z["id"],
                "name": z["name"],
                "priority_level": z["priority_level"],
                "priority_score": z["priority_score"],
                "road_accessibility": z["road_accessibility"],
            }
            for z in updated_zones
        ]
    }
    top_z = updated_zones[0] if updated_zones else None
    messages.append(
        {
            "id": f"amsg-{secrets.token_hex(5)}",
            "run_id": run_id,
            "incident_id": incident["id"],
            "step_order": 4,
            "agent_name": "Emergency Prioritisation Agent",
            "target_agent": "Emergency Response Agent",
            "summary": (
                f"Prioritized {len(updated_zones)} sectors; highest urgency is {top_z['name']} ({top_z['priority_score']}/100)."
                if top_z
                else "No priority zones available to rank."
            ),
            "payload": prio_payload,
            "duration_ms": round((time.perf_counter() - t3) * 1000.0, 2),
            "provenance": provenance,
        }
    )

    # 5. Emergency Response Agent (Drafts human-approvable allocations)
    t4 = time.perf_counter()
    proposed_allocations: list[dict[str, Any]] = []
    remaining = {r["id"]: r["available_units"] for r in resources}

    for zone in updated_zones:
        if zone["priority_level"] not in {"critical", "high"}:
            continue
        needed_types = (
            ["boat", "medical_kit", "water_liter"]
            if zone["road_accessibility"] == "cut_off"
            else ["rescue_team", "ambulance"]
        )
        for rtype in needed_types:
            matching = [r for r in resources if r["resource_type"] == rtype and remaining.get(r["id"], 0) > 0]
            if not matching:
                continue
            res = matching[0]
            avail = remaining[res["id"]]
            qty = min(avail, 2 if rtype in {"boat", "ambulance", "rescue_team"} else 30 if rtype == "medical_kit" else 2000)
            if qty <= 0:
                continue
            remaining[res["id"]] -= qty
            proposed_allocations.append(
                {
                    "id": f"alloc-{secrets.token_hex(4)}",
                    "incident_id": incident["id"],
                    "zone_id": zone["id"],
                    "zone_name": zone["name"],
                    "resource_id": res["id"],
                    "resource_name": res["name"],
                    "resource_type": res["resource_type"],
                    "quantity": qty,
                    "priority_level": zone["priority_level"],
                    "status": "recommended",
                    "rationale": (
                        f"Zone priority {zone['priority_score']}/100 ({zone['road_accessibility']} access, "
                        f"pop. {zone['estimated_population']:,}); {qty} {res['unit_label']} recommended pending commander approval."
                    ),
                    "approved_by": None,
                    "approved_at": None,
                    "provenance": provenance,
                }
            )

    resp_payload = {
        "proposed_allocations_count": len(proposed_allocations),
        "human_approval_required": True,
        "allocations": [
            {
                "zone_name": a["zone_name"],
                "resource_name": a["resource_name"],
                "quantity": a["quantity"],
                "status": a["status"],
            }
            for a in proposed_allocations
        ],
    }
    messages.append(
        {
            "id": f"amsg-{secrets.token_hex(5)}",
            "run_id": run_id,
            "incident_id": incident["id"],
            "step_order": 5,
            "agent_name": "Emergency Response Agent",
            "target_agent": "Human Commander Approval Queue",
            "summary": (
                f"Drafted {len(proposed_allocations)} resource deployment recommendations. "
                "Human authorization required before unit dispatch."
            ),
            "payload": resp_payload,
            "duration_ms": round((time.perf_counter() - t4) * 1000.0, 2),
            "provenance": provenance,
        }
    )

    return {
        "run_id": run_id,
        "messages": messages,
        "updated_zones": updated_zones,
        "facility_assessments": geo_ctx["facilities"],
        "proposed_allocations": proposed_allocations,
    }


def run_hypothetical_simulation(
    req: SimulationRequest,
    zones: list[dict[str, Any]],
    roads: list[dict[str, Any]],
    flood_zones: list[dict[str, Any]],
) -> dict[str, Any]:
    """Run a non-destructive hypothetical disaster stress test (never mutates live incident records)."""
    blocked_set = set(req.blocked_road_ids)
    simulated_blocked = sum(1 for r in roads if r["status"] == "blocked" or r["id"] in blocked_set)
    simulated_flood_sq_km = round(
        sum(float(f["area_sq_km"]) for f in flood_zones) * req.flood_expansion_factor, 2
    )
    rain_boost = (req.rainfall_mm_hr / 300.0) * 15.0

    sim_zones: list[dict[str, Any]] = []
    for z in zones:
        new_flood_pct = min(100.0, round(z["flooded_area_pct"] * req.flood_expansion_factor, 1))
        new_pop = int(round(z["estimated_population"] * (1.0 + req.population_surge_pct / 100.0)))
        new_access = "cut_off" if (len(blocked_set) > 0 or req.flood_expansion_factor >= 1.6) else z["road_accessibility"]
        access_pen = 25.0 if new_access == "cut_off" else 14.0 if new_access == "restricted" else 0.0
        new_score = round(
            min(
                100.0,
                access_pen
                + min(25.0, (new_pop / 15000.0) * 25.0)
                + min(30.0, (new_flood_pct / 100.0) * 35.0)
                + min(20.0, z["severe_damage_count"] * 8.0)
                + rain_boost,
            ),
            1,
        )
        sim_zones.append(
            {
                "zone_id": z["id"],
                "zone_name": z["name"],
                "baseline_score": z["priority_score"],
                "simulated_score": new_score,
                "simulated_priority": _score_to_priority(new_score).value,
                "simulated_flood_pct": new_flood_pct,
                "simulated_population": new_pop,
                "simulated_accessibility": new_access,
            }
        )

    return {
        "provenance": "hypothetical_simulation",
        "warning": "HYPOTHETICAL SIMULATION ONLY — live incident records were not modified.",
        "parameters": req.model_dump(),
        "simulated_blocked_roads": simulated_blocked,
        "simulated_flood_area_sq_km": simulated_flood_sq_km,
        "zones": sim_zones,
    }
