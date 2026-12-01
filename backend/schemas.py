"""Pydantic request and response schemas for RESQVISION AI."""

from __future__ import annotations

from enum import Enum
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, field_validator


class UserRole(str, Enum):
    COMMANDER = "commander"
    ANALYST = "analyst"
    RESPONDER = "responder"
    VIEWER = "viewer"


class DamageClass(str, Enum):
    NO_VISIBLE_DAMAGE = "no_visible_damage"
    MINOR = "minor"
    MODERATE = "moderate"
    SEVERE = "severe"
    UNKNOWN = "unknown"


class ProvenanceType(str, Enum):
    REAL_INFERENCE = "real_inference"
    DEMO_DATA = "demo_data"
    HYPOTHETICAL_SIMULATION = "hypothetical_simulation"


class PriorityLevel(str, Enum):
    CRITICAL = "critical"
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class ApprovalStatus(str, Enum):
    RECOMMENDED = "recommended"
    APPROVED = "approved"
    REJECTED = "rejected"
    DEPLOYED = "deployed"


class AuthBootstrapRequest(BaseModel):
    username: str = Field(min_length=3, max_length=48)
    passcode: str = Field(min_length=8, max_length=128)


class AuthLoginRequest(BaseModel):
    username: str = Field(min_length=2, max_length=48)
    passcode: str = Field(min_length=1, max_length=128)


class AuthUserOut(BaseModel):
    username: str
    role: UserRole
    display_name: str


class AuthTokenResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    user: AuthUserOut


class AuthStatusResponse(BaseModel):
    bootstrap_required: bool
    env_passcode_configured: bool
    roles_available: list[str]


class CameraMetadata(BaseModel):
    gnss_lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    gnss_lng: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    altitude_m: Optional[float] = Field(default=None, ge=1.0, le=50000.0)
    yaw_deg: float = Field(default=0.0, ge=-360.0, le=360.0)
    pitch_deg: float = Field(default=-90.0, ge=-90.0, le=0.0)
    roll_deg: float = Field(default=0.0, ge=-180.0, le=180.0)
    focal_length_mm: float = Field(default=24.0, gt=0.0, le=1000.0)
    sensor_width_mm: float = Field(default=36.0, gt=0.0, le=100.0)
    sensor_height_mm: float = Field(default=24.0, gt=0.0, le=100.0)
    horizontal_accuracy_m: float = Field(default=3.0, ge=0.1, le=500.0)
    capture_mode: Literal["uav", "satellite", "ground"] = "uav"


class GroundTruthPoint(BaseModel):
    detection_id: Optional[str] = None
    pixel_x: Optional[float] = Field(default=None, ge=0.0)
    pixel_y: Optional[float] = Field(default=None, ge=0.0)
    true_lat: float = Field(ge=-90.0, le=90.0)
    true_lng: float = Field(ge=-180.0, le=180.0)


class GeorefEvaluateRequest(BaseModel):
    incident_id: str = Field(min_length=1, max_length=64)
    camera: CameraMetadata
    image_width: int = Field(gt=0, le=20000)
    image_height: int = Field(gt=0, le=20000)
    ground_truth: list[GroundTruthPoint] = Field(min_length=1, max_length=200)


class BoundingBox(BaseModel):
    x1: float
    y1: float
    x2: float
    y2: float


class DetectionOut(BaseModel):
    id: str
    incident_id: str
    asset_id: str
    label: str
    damage_class: DamageClass
    confidence: float = Field(ge=0.0, le=1.0)
    bbox: BoundingBox
    frame_index: int = 0
    timestamp_sec: float = 0.0
    lat: Optional[float] = None
    lng: Optional[float] = None
    uncertainty_m: Optional[float] = None
    georef_status: Literal["georeferenced", "missing_gps", "invalid_metadata"]
    provenance: ProvenanceType
    model_name: str
    created_at: str


class PaginatedDetectionsResponse(BaseModel):
    items: list[DetectionOut]
    total: int
    page: int
    page_size: int
    total_pages: int


class MediaAssetOut(BaseModel):
    id: str
    incident_id: str
    filename: str
    media_type: Literal["image", "video", "dataset"]
    role: Literal["primary", "before", "after", "gis_layer"] = "primary"
    status: Literal["queued", "processing", "completed", "failed"]
    width: Optional[int] = None
    height: Optional[int] = None
    frame_count: int = 1
    sample_fps: Optional[float] = None
    has_gps: bool = False
    gnss_lat: Optional[float] = None
    gnss_lng: Optional[float] = None
    annotated_url: Optional[str] = None
    original_url: Optional[str] = None
    inference_ms: Optional[float] = None
    memory_rss_mb: Optional[float] = None
    cache_hit: bool = False
    provenance: ProvenanceType
    error_message: Optional[str] = None
    created_at: str


class FacilityOut(BaseModel):
    id: str
    incident_id: str
    name: str
    facility_type: Literal["hospital", "shelter", "fire_station", "water_plant", "helipad"]
    lat: float
    lng: float
    capacity: int
    available_beds_or_slots: int
    operational_status: Literal["operational", "limited", "offline"]
    accessible: bool
    nearest_blocked_road_m: Optional[float] = None
    provenance: ProvenanceType


class RoadSegmentOut(BaseModel):
    id: str
    incident_id: str
    name: str
    status: Literal["accessible", "partially_blocked", "blocked"]
    reason: Optional[str] = None
    coordinates: list[list[float]]  # [[lat, lng], ...]
    provenance: ProvenanceType


class FloodZoneOut(BaseModel):
    id: str
    incident_id: str
    name: str
    depth_estimate_m: float
    severity: DamageClass
    area_sq_km: float
    polygon: list[list[float]]  # [[lat, lng], ...]
    provenance: ProvenanceType


class PriorityZoneOut(BaseModel):
    id: str
    incident_id: str
    name: str
    priority_level: PriorityLevel
    priority_score: float = Field(ge=0.0, le=100.0)
    estimated_population: int = Field(ge=0)
    severe_damage_count: int = Field(ge=0)
    flooded_area_pct: float = Field(ge=0.0, le=100.0)
    road_accessibility: Literal["accessible", "restricted", "cut_off"]
    nearest_hospital_name: Optional[str] = None
    nearest_hospital_km: Optional[float] = None
    nearest_shelter_name: Optional[str] = None
    nearest_shelter_km: Optional[float] = None
    centroid_lat: float
    centroid_lng: float
    polygon: list[list[float]]
    rationale: str
    recommended_actions: list[str]
    provenance: ProvenanceType


class ResourceInventoryOut(BaseModel):
    id: str
    incident_id: str
    resource_type: Literal[
        "rescue_team",
        "ambulance",
        "boat",
        "medical_kit",
        "food_pack",
        "water_liter",
        "heavy_equipment",
    ]
    name: str
    total_units: int
    available_units: int
    unit_label: str
    staging_lat: float
    staging_lng: float
    provenance: ProvenanceType


class ResourceAllocationOut(BaseModel):
    id: str
    incident_id: str
    zone_id: str
    zone_name: str
    resource_id: str
    resource_name: str
    resource_type: str
    quantity: int
    priority_level: PriorityLevel
    status: ApprovalStatus
    rationale: str
    approved_by: Optional[str] = None
    approved_at: Optional[str] = None
    provenance: ProvenanceType


class AllocationDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected", "deployed"]
    note: Optional[str] = Field(default=None, max_length=300)


class AgentMessageOut(BaseModel):
    id: str
    run_id: str
    incident_id: str
    step_order: int
    agent_name: str
    target_agent: str
    summary: str
    payload: dict[str, Any]
    duration_ms: float
    provenance: ProvenanceType
    created_at: str


class SimulationRequest(BaseModel):
    incident_id: str = Field(min_length=1, max_length=64)
    rainfall_mm_hr: float = Field(ge=0.0, le=300.0)
    flood_expansion_factor: float = Field(ge=1.0, le=3.0)
    blocked_road_ids: list[str] = Field(default_factory=list, max_length=50)
    population_surge_pct: float = Field(default=0.0, ge=0.0, le=200.0)


class IncidentCreateRequest(BaseModel):
    title: str = Field(min_length=3, max_length=120)
    disaster_type: Literal["flood", "cyclone", "earthquake", "landslide", "urban_fire"]
    region_name: str = Field(min_length=2, max_length=120)
    center_lat: float = Field(ge=-90.0, le=90.0)
    center_lng: float = Field(ge=-180.0, le=180.0)

    @field_validator("title", "region_name")
    @classmethod
    def strip_text(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned


class IncidentOut(BaseModel):
    id: str
    title: str
    disaster_type: str
    region_name: str
    center_lat: float
    center_lng: float
    status: Literal["active", "monitoring", "resolved"]
    provenance: ProvenanceType
    created_at: str
