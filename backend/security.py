"""Security utilities: password hashing, HMAC bearer tokens, RBAC, rate limiting, and upload validation."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Callable, Iterable

from fastapi import Depends, Header, HTTPException, Request, UploadFile, status

from .config import (
    ALLOWED_DATASET_EXTS,
    ALLOWED_IMAGE_EXTS,
    ALLOWED_VIDEO_EXTS,
    MAX_DATASET_BYTES,
    MAX_IMAGE_BYTES,
    MAX_VIDEO_BYTES,
    RATE_LIMIT_WINDOW_SEC,
    SESSION_SECRET,
    TOKEN_TTL_SECONDS,
    UPLOAD_DIR,
)
from .schemas import AuthUserOut, UserRole

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


def hash_passcode(passcode: str, salt: bytes | None = None) -> str:
    """Hash a passcode with scrypt and a random 16-byte salt."""
    salt_bytes = salt or secrets.token_bytes(16)
    derived = hashlib.scrypt(
        passcode.encode("utf-8"),
        salt=salt_bytes,
        n=16384,
        r=8,
        p=1,
        dklen=32,
    )
    return f"{salt_bytes.hex()}:{derived.hex()}"


def verify_passcode(passcode: str, stored_hash: str) -> bool:
    """Constant-time verification against a stored scrypt hash."""
    try:
        salt_hex, hash_hex = stored_hash.split(":", 1)
        salt_bytes = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
    except ValueError:
        return False
    derived = hashlib.scrypt(
        passcode.encode("utf-8"),
        salt=salt_bytes,
        n=16384,
        r=8,
        p=1,
        dklen=32,
    )
    return hmac.compare_digest(derived, expected)


def create_access_token(user: AuthUserOut) -> tuple[str, int]:
    """Create a signed HMAC-SHA256 bearer token."""
    now = int(time.time())
    exp = now + TOKEN_TTL_SECONDS
    payload = {
        "sub": user.username,
        "role": user.role.value,
        "name": user.display_name,
        "iat": now,
        "exp": exp,
    }
    raw_payload = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64_payload = base64.urlsafe_b64encode(raw_payload).rstrip(b"=").decode("ascii")
    sig = hmac.new(SESSION_SECRET, b64_payload.encode("ascii"), hashlib.sha256).digest()
    b64_sig = base64.urlsafe_b64encode(sig).rstrip(b"=").decode("ascii")
    return f"{b64_payload}.{b64_sig}", TOKEN_TTL_SECONDS


def decode_access_token(token: str) -> AuthUserOut:
    """Verify signature and expiration of a bearer token."""
    try:
        b64_payload, b64_sig = token.split(".", 1)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
        ) from exc

    expected_sig = hmac.new(
        SESSION_SECRET, b64_payload.encode("ascii"), hashlib.sha256
    ).digest()
    padded_sig = b64_sig + "=" * (-len(b64_sig) % 4)
    try:
        provided_sig = base64.urlsafe_b64decode(padded_sig.encode("ascii"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
        ) from exc

    if not hmac.compare_digest(provided_sig, expected_sig):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token verification failed.",
        )

    padded_payload = b64_payload + "=" * (-len(b64_payload) % 4)
    try:
        payload = json.loads(base64.urlsafe_b64decode(padded_payload.encode("ascii")))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed authentication token.",
        ) from exc

    if int(payload.get("exp", 0)) < int(time.time()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token expired.",
        )

    try:
        role = UserRole(payload["role"])
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid user role in token.",
        ) from exc

    return AuthUserOut(
        username=str(payload["sub"]),
        role=role,
        display_name=str(payload.get("name", payload["sub"])),
    )


def get_current_user(
    authorization: str | None = Header(default=None),
) -> AuthUserOut:
    """Extract and validate Bearer token from Authorization header."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    token = authorization[7:].strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    return decode_access_token(token)


def require_roles(*allowed_roles: UserRole) -> Callable[[AuthUserOut], AuthUserOut]:
    """Dependency enforcing role-based authorization."""
    allowed_set = set(allowed_roles)

    def _checker(user: AuthUserOut = Depends(get_current_user)) -> AuthUserOut:
        if user.role not in allowed_set:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient permissions for this operation.",
            )
        return user

    return _checker


class SlidingWindowRateLimiter:
    """In-memory per-client sliding-window rate limiter."""

    def __init__(self) -> None:
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str, max_requests: int, window_sec: int = RATE_LIMIT_WINDOW_SEC) -> None:
        now = time.monotonic()
        bucket = self._buckets[key]
        cutoff = now - window_sec
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded. Please wait before retrying.",
            )
        bucket.append(now)

    def reset(self) -> None:
        self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()


def client_rate_key(request: Request, scope: str) -> str:
    host = request.client.host if request.client else "unknown"
    return f"{scope}:{host}"


def sanitize_filename(filename: str) -> str:
    """Strip directory traversal components and unsafe characters."""
    base = Path(filename or "upload").name
    cleaned = _SAFE_FILENAME_RE.sub("_", base).strip("._")
    if not cleaned:
        cleaned = f"upload_{secrets.token_hex(4)}"
    return cleaned[:100]


def confine_path(base_dir: Path, relative_name: str) -> Path:
    """Resolve path and verify it stays strictly within base_dir."""
    base_resolved = base_dir.resolve()
    target = (base_resolved / relative_name).resolve()
    if not target.is_relative_to(base_resolved) or target == base_resolved:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid storage path.",
        )
    return target


def _verify_image_magic(data: bytes, ext: str) -> bool:
    if len(data) < 12:
        return False
    if ext in {".jpg", ".jpeg"}:
        return data[:3] == b"\xff\xd8\xff"
    if ext == ".png":
        return data[:8] == b"\x89PNG\r\n\x1a\n"
    if ext == ".webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if ext in {".tif", ".tiff"}:
        return data[:4] in (b"II*\x00", b"MM\x00*")
    return False


def _verify_video_magic(data: bytes, ext: str) -> bool:
    if len(data) < 12:
        return False
    if ext in {".mp4", ".mov"}:
        return data[4:8] == b"ftyp"
    if ext == ".avi":
        return data[:4] == b"RIFF" and data[8:12] == b"AVI "
    if ext == ".mkv":
        return data[:4] == b"\x1a\x45\xdf\xa3"
    return False


def _verify_dataset_payload(data: bytes, ext: str) -> bool:
    if not data or b"\x00" in data:
        return False
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return False
    lowered = text[:4096].lower()
    if "<script" in lowered or "javascript:" in lowered:
        return False
    if ext in {".json", ".geojson"}:
        try:
            parsed = json.loads(text)
            return isinstance(parsed, (dict, list))
        except json.JSONDecodeError:
            return False
    # CSV must have at least a header row and comma/newline
    return "," in text or "\n" in text


async def validate_and_store_upload(
    file: UploadFile,
    expected_kind: str | None = None,
    subdir: str = "",
) -> tuple[Path, str, str, bytes]:
    """Validate uploaded file extension, size, magic bytes, and save safely."""
    safe_name = sanitize_filename(file.filename or "upload.bin")
    ext = Path(safe_name).suffix.lower()

    if ext in ALLOWED_IMAGE_EXTS:
        media_kind = "image"
        max_bytes = MAX_IMAGE_BYTES
    elif ext in ALLOWED_VIDEO_EXTS:
        media_kind = "video"
        max_bytes = MAX_VIDEO_BYTES
    elif ext in ALLOWED_DATASET_EXTS:
        media_kind = "dataset"
        max_bytes = MAX_DATASET_BYTES
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported file format.",
        )

    if expected_kind and media_kind != expected_kind:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Expected {expected_kind} upload, received {media_kind}.",
        )

    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Uploaded file exceeds maximum allowed size.",
            )
        chunks.append(chunk)

    payload = b"".join(chunks)
    if total == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )

    valid_magic = (
        _verify_image_magic(payload, ext)
        if media_kind == "image"
        else _verify_video_magic(payload, ext)
        if media_kind == "video"
        else _verify_dataset_payload(payload, ext)
    )
    if not valid_magic:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File signature does not match declared file format or contains unsafe content.",
        )

    target_dir = UPLOAD_DIR if not subdir else confine_path(UPLOAD_DIR, subdir)
    target_dir.mkdir(parents=True, exist_ok=True)
    unique_name = f"{secrets.token_hex(6)}_{safe_name}"
    dest = confine_path(target_dir, unique_name)
    dest.write_bytes(payload)
    return dest, safe_name, media_kind, payload
