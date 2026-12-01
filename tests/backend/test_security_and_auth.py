"""Tests for authentication, RBAC access control, upload validation, and error safety."""

from __future__ import annotations

import io
from fastapi.testclient import TestClient


def test_health_endpoint(client: TestClient) -> None:
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["device"] in {"cpu", "cuda"}
    assert body["db_ready"] is True


def test_bootstrap_commander_and_rbac_enforcement(client: TestClient) -> None:
    status_res = client.get("/api/v1/auth/status")
    assert status_res.status_code == 200
    assert status_res.json()["bootstrap_required"] is True

    # Bootstrap commander once
    boot = client.post(
        "/api/v1/auth/bootstrap-admin",
        json={"username": "chief_ops", "passcode": "StrongPasscode123"},
    )
    assert boot.status_code == 200
    commander_token = boot.json()["access_token"]
    assert boot.json()["user"]["role"] == "commander"

    # Second bootstrap attempt must fail (409)
    boot2 = client.post(
        "/api/v1/auth/bootstrap-admin",
        json={"username": "attacker", "passcode": "StrongPasscode123"},
    )
    assert boot2.status_code == 409

    # Demo viewer cannot upload or approve allocations
    viewer = client.post("/api/v1/auth/demo-session?role=viewer")
    assert viewer.status_code == 200
    viewer_token = viewer.json()["access_token"]

    denied_agent = client.post(
        "/api/v1/incidents/inc-chennai-flood-demo/agents/run",
        headers={"Authorization": f"Bearer {viewer_token}"},
    )
    assert denied_agent.status_code == 403

    # Demo analyst can run agents, but cannot approve rescue dispatch
    analyst = client.post("/api/v1/auth/demo-session?role=analyst")
    analyst_token = analyst.json()["access_token"]

    allowed_agent = client.post(
        "/api/v1/incidents/inc-chennai-flood-demo/agents/run",
        headers={"Authorization": f"Bearer {analyst_token}"},
    )
    assert allowed_agent.status_code == 200

    denied_approve = client.post(
        "/api/v1/allocations/alloc-1/decision",
        headers={"Authorization": f"Bearer {analyst_token}"},
        json={"decision": "approved"},
    )
    assert denied_approve.status_code == 403

    # Commander approves allocation & deducts inventory
    approved = client.post(
        "/api/v1/allocations/alloc-1/decision",
        headers={"Authorization": f"Bearer {commander_token}"},
        json={"decision": "approved"},
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "approved"
    assert approved.json()["approved_by"] == "chief_ops"

    # Unauthenticated request rejected
    unauth = client.post("/api/v1/allocations/alloc-2/decision", json={"decision": "approved"})
    assert unauth.status_code == 401


def test_upload_validation_edge_cases(client: TestClient) -> None:
    analyst = client.post("/api/v1/auth/demo-session?role=analyst").json()["access_token"]
    headers = {"Authorization": f"Bearer {analyst}"}
    inc = "inc-chennai-flood-demo"

    # 1. Empty upload rejected
    res_empty = client.post(
        f"/api/v1/incidents/{inc}/upload-media",
        headers=headers,
        files={"file": ("empty.jpg", b"", "image/jpeg")},
    )
    assert res_empty.status_code == 400

    # 2. Unsupported extension rejected
    res_ext = client.post(
        f"/api/v1/incidents/{inc}/upload-media",
        headers=headers,
        files={"file": ("malware.exe", b"MZ\x90\x00", "application/octet-stream")},
    )
    assert res_ext.status_code == 400

    # 3. Spoofed JPEG (text inside .jpg) rejected by magic-byte check
    res_spoof = client.post(
        f"/api/v1/incidents/{inc}/upload-media",
        headers=headers,
        files={"file": ("fake.jpg", b"not actually a jpeg image payload", "image/jpeg")},
    )
    assert res_spoof.status_code == 400

    # 4. Invalid camera coordinates rejected
    res_coords = client.post(
        f"/api/v1/incidents/{inc}/upload-media",
        headers=headers,
        data={"camera_json": '{"gnss_lat": 145.0, "gnss_lng": 80.2}'},
        files={"file": ("valid.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 20, "image/png")},
    )
    assert res_coords.status_code == 400
