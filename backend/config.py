"""Application configuration and security/efficiency constants."""

from __future__ import annotations

import os
import secrets
from pathlib import Path

BASE_DIR: Path = Path(__file__).resolve().parent.parent
DATA_DIR: Path = Path(os.getenv("RESQ_DATA_DIR", str(BASE_DIR / "data"))).resolve()
UPLOAD_DIR: Path = Path(os.getenv("RESQ_UPLOAD_DIR", str(BASE_DIR / "uploads"))).resolve()
ANNOTATED_DIR: Path = Path(os.getenv("RESQ_ANNOTATED_DIR", str(BASE_DIR / "annotated"))).resolve()
DB_PATH: Path = DATA_DIR / "resqvision.db"

for _d in (DATA_DIR, UPLOAD_DIR, ANNOTATED_DIR):
    _d.mkdir(parents=True, exist_ok=True)

# Security: session signing secret from env, or ephemeral CSPRNG key in memory
_env_secret = os.getenv("RESQ_SESSION_SECRET", "").strip()
SESSION_SECRET: bytes = (
    _env_secret.encode("utf-8") if _env_secret else secrets.token_bytes(32)
)

ADMIN_PASSCODE_ENV: str = os.getenv("RESQ_ADMIN_PASSCODE", "").strip()

ALLOWED_ORIGINS: list[str] = [
    origin.strip()
    for origin in os.getenv(
        "ALLOWED_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000",
    ).split(",")
    if origin.strip()
]

# Upload limits and allowed formats
MAX_IMAGE_BYTES: int = 25 * 1024 * 1024  # 25 MB
MAX_VIDEO_BYTES: int = 150 * 1024 * 1024  # 150 MB
MAX_DATASET_BYTES: int = 20 * 1024 * 1024  # 20 MB

ALLOWED_IMAGE_EXTS: set[str] = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff"}
ALLOWED_VIDEO_EXTS: set[str] = {".mp4", ".mov", ".avi", ".mkv"}
ALLOWED_DATASET_EXTS: set[str] = {".geojson", ".json", ".csv"}

# Efficiency settings
INFERENCE_MAX_DIMENSION: int = int(os.getenv("RESQ_MAX_IMAGE_DIM", "1280"))
DEFAULT_VIDEO_SAMPLE_FPS: float = float(os.getenv("RESQ_VIDEO_SAMPLE_FPS", "1.0"))
MAX_VIDEO_SAMPLED_FRAMES: int = int(os.getenv("RESQ_MAX_VIDEO_FRAMES", "24"))
TOKEN_TTL_SECONDS: int = 60 * 60 * 8  # 8 hours

# Rate limiting (requests per window)
RATE_LIMIT_WINDOW_SEC: int = 60
RATE_LIMIT_AUTH_MAX: int = 20
RATE_LIMIT_UPLOAD_MAX: int = 30
RATE_LIMIT_API_MAX: int = 180
