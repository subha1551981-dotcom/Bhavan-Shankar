"""Tests for Shapely geospatial analysis, 5-agent communication, GIS ingestion, and simulation isolation."""

from __future__ import annotations

import json
from fastapi.testclient import TestClient


def test_five_agent_pipeline_and_geospatial_analysis(client: TestClient) -> None:
    analyst = client.post("/api/v1/auth/demo-session?role=analyst").json()["access_token"]
    headers = {"Authorization": f"Bearer {analyst}"}
    inc = "inc-chennai-flood-demo"

    run_res = client.post(f"/api/v1/incidents/{inc}/agents/run", headers=headers)
    assert run_res.status_code == 200
    body = run_res.json()
    msgs = body["messages"]
    assert len(msgs) == 5
    assert [m["agent_name"] for m in msgs] == [
        "Image Intelligence Agent",
        "Damage Assessment Agent",
        "Geospatial Intelligence Agent",
        "Emergency Prioritisation Agent",
        "Emergency Response Agent",
    ]
    assert msgs[4]["payload"]["human_approval_required"] is True

    # Overview verifies Adyar hospital near blocked road is flagged isolated/inaccessible
    ov = client.get(f"/api/v1/incidents/{inc}/overview").json()
    adyar = next(f for f in ov["facilities"] if "Adyar" in f["name"])
    assert adyar["accessible"] is False
    assert ov["geospatial_summary"]["road_summary"]["blocked"] >= 1


def test_geojson_dataset_upload_and_hypothetical_simulation(client: TestClient) -> None:
    analyst = client.post("/api/v1/auth/demo-session?role=analyst").json()["access_token"]
    headers = {"Authorization": f"Bearer {analyst}"}
    inc = "inc-chennai-flood-demo"

    geojson_payload = json.dumps(
        {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "geometry": {"type": "Point", "coordinates": [80.241, 12.995]},
                    "properties": {"name": "IIT Madras Relief Helipad", "facility_type": "helipad", "capacity": 12},
                },
                {
                    "type": "Feature",
                    "geometry": {"type": "LineString", "coordinates": [[80.23, 12.99], [80.24, 12.995]]},
                    "properties": {"name": "Canal Bridge Link", "status": "blocked", "reason": "Bridge scour"},
                },
            ],
        }
    ).encode("utf-8")

    ds_res = client.post(
        f"/api/v1/incidents/{inc}/upload-dataset",
        headers=headers,
        files={"file": ("layers.geojson", geojson_payload, "application/geo+json")},
    )
    assert ds_res.status_code == 200
    assert ds_res.json()["facilities_added"] == 1
    assert ds_res.json()["roads_added"] == 1

    # Capture baseline priority score before simulation
    before_ov = client.get(f"/api/v1/incidents/{inc}/overview").json()
    baseline_score = before_ov["priority_zones"][0]["priority_score"]

    # Run hypothetical simulation (must NOT mutate live SQLite records)
    sim_res = client.post(
        "/api/v1/simulate",
        json={
            "incident_id": inc,
            "rainfall_mm_hr": 240.0,
            "flood_expansion_factor": 2.2,
            "blocked_road_ids": ["road-3"],
            "population_surge_pct": 40.0,
        },
    )
    assert sim_res.status_code == 200
    assert sim_res.json()["provenance"] == "hypothetical_simulation"
    assert sim_res.json()["zones"][0]["simulated_score"] >= baseline_score

    after_ov = client.get(f"/api/v1/incidents/{inc}/overview").json()
    assert after_ov["priority_zones"][0]["priority_score"] == baseline_score
