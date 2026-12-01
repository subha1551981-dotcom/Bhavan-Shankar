"""Shared Pytest fixtures using isolated temporary SQLite databases."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.database import init_db
from backend.main import app
from backend.security import rate_limiter


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_resq.db"
    upload_dir = tmp_path / "uploads"
    annotated_dir = tmp_path / "annotated"
    upload_dir.mkdir()
    annotated_dir.mkdir()

    monkeypatch.setattr("backend.main.UPLOAD_DIR", upload_dir)
    monkeypatch.setattr("backend.main.ANNOTATED_DIR", annotated_dir)
    monkeypatch.setattr("backend.security.UPLOAD_DIR", upload_dir)
    monkeypatch.setattr("backend.vision.ANNOTATED_DIR", annotated_dir)

    app.state.db_path = db_file
    init_db(db_file)
    rate_limiter.reset()

    with TestClient(app) as tc:
        yield tc
