export type UserRole = 'commander' | 'analyst' | 'responder' | 'viewer';

export type DamageClass =
  | 'no_visible_damage'
  | 'minor'
  | 'moderate'
  | 'severe'
  | 'unknown';

export type PriorityLevel = 'critical' | 'high' | 'medium' | 'low';

export type ProvenanceType = 'real_inference' | 'demo_data' | 'hypothetical_simulation';

export interface AuthUser {
  username: string;
  role: UserRole;
  display_name: string;
}

export interface AuthStatus {
  bootstrap_required: boolean;
  env_passcode_configured: boolean;
  roles_available: UserRole[];
}

export interface Incident {
  id: string;
  title: string;
  disaster_type: string;
  region_name: string;
  center_lat: number;
  center_lng: number;
  status: 'active' | 'monitoring' | 'resolved';
  provenance: ProvenanceType;
  created_at: string;
}

export interface Detection {
  id: string;
  incident_id: string;
  asset_id: string;
  label: string;
  damage_class: DamageClass;
  confidence: number;
  bbox: { x1: number; y1: number; x2: number; y2: number };
  frame_index: number;
  timestamp_sec: number;
  lat: number | null;
  lng: number | null;
  uncertainty_m: number | null;
  georef_status: 'georeferenced' | 'missing_gps' | 'invalid_metadata';
  provenance: ProvenanceType;
  model_name: string;
  created_at: string;
}

export interface MediaAsset {
  id: string;
  incident_id: string;
  filename: string;
  media_type: 'image' | 'video' | 'dataset';
  role: 'primary' | 'before' | 'after' | 'gis_layer';
  status: 'queued' | 'processing' | 'completed' | 'failed';
  width: number | null;
  height: number | null;
  frame_count: number;
  sample_fps: number | null;
  has_gps: boolean;
  gnss_lat: number | null;
  gnss_lng: number | null;
  annotated_url: string | null;
  original_url: string | null;
  inference_ms: number | null;
  memory_rss_mb: number | null;
  cache_hit: boolean;
  provenance: ProvenanceType;
  error_message: string | null;
  created_at: string;
}

export interface Facility {
  id: string;
  incident_id: string;
  name: string;
  facility_type: 'hospital' | 'shelter' | 'fire_station' | 'water_plant' | 'helipad';
  lat: number;
  lng: number;
  capacity: number;
  available_beds_or_slots: number;
  operational_status: 'operational' | 'limited' | 'offline';
  accessible: boolean;
  nearest_blocked_road_m: number | null;
  provenance: ProvenanceType;
}

export interface RoadSegment {
  id: string;
  incident_id: string;
  name: string;
  status: 'accessible' | 'partially_blocked' | 'blocked';
  reason: string | null;
  coordinates: [number, number][];
  provenance: ProvenanceType;
}

export interface FloodZone {
  id: string;
  incident_id: string;
  name: string;
  depth_estimate_m: number;
  severity: DamageClass;
  area_sq_km: number;
  polygon: [number, number][];
  provenance: ProvenanceType;
}

export interface PriorityZone {
  id: string;
  incident_id: string;
  name: string;
  priority_level: PriorityLevel;
  priority_score: number;
  estimated_population: number;
  severe_damage_count: number;
  flooded_area_pct: number;
  road_accessibility: 'accessible' | 'restricted' | 'cut_off';
  nearest_hospital_name: string | null;
  nearest_hospital_km: number | null;
  nearest_shelter_name: string | null;
  nearest_shelter_km: number | null;
  centroid_lat: number;
  centroid_lng: number;
  polygon: [number, number][];
  rationale: string;
  recommended_actions: string[];
  provenance: ProvenanceType;
}

export interface ResourceItem {
  id: string;
  incident_id: string;
  resource_type: string;
  name: string;
  total_units: number;
  available_units: number;
  unit_label: string;
  staging_lat: number;
  staging_lng: number;
  provenance: ProvenanceType;
}

export interface ResourceAllocation {
  id: string;
  incident_id: string;
  zone_id: string;
  zone_name: string;
  resource_id: string;
  resource_name: string;
  resource_type: string;
  quantity: number;
  priority_level: PriorityLevel;
  status: 'recommended' | 'approved' | 'rejected' | 'deployed';
  rationale: string;
  approved_by: string | null;
  approved_at: string | null;
  provenance: ProvenanceType;
}

export interface AgentMessage {
  id: string;
  run_id: string;
  incident_id: string;
  step_order: number;
  agent_name: string;
  target_agent: string;
  summary: string;
  payload: Record<string, unknown>;
  duration_ms: number;
  provenance: ProvenanceType;
  created_at: string;
}

export interface GeorefBenchmark {
  id: string;
  incident_id: string;
  sample_count: number;
  mean_error_m: number;
  max_error_m: number;
  rmse_m: number;
  within_10m_pct: number;
  meets_10m_target: boolean;
  created_at: string;
}

export interface IncidentOverview {
  incident: Incident;
  facilities: Facility[];
  roads: RoadSegment[];
  flood_zones: FloodZone[];
  priority_zones: PriorityZone[];
  resources: ResourceItem[];
  allocations: ResourceAllocation[];
  media_assets: MediaAsset[];
  detections_summary: {
    total: number;
    severe: number;
    moderate: number;
    minor: number;
    georeferenced: number;
    missing_gps: number;
    real_inference_count: number;
    demo_data_count: number;
  };
  geospatial_summary: {
    accessible_facilities: number;
    isolated_facilities: number;
    road_summary: { accessible: number; partially_blocked: number; blocked: number };
    total_flood_area_sq_km: number;
    detections_inside_flood_polygons: number;
  };
  agent_messages: AgentMessage[];
  georef_benchmarks: GeorefBenchmark[];
  detections_sample: Detection[];
}

export interface ExternalServicesStatus {
  gemini: { configured: boolean; model: string; status: string; message: string };
  google_maps: { configured: boolean; status: string; fallback: string; message: string };
  earth_engine: { configured: boolean; status: string; fallback: string; message: string };
}

export interface ResqAiReply {
  answer: string;
  language: 'en' | 'ta';
  critical_areas: Array<{ zone_name: string; priority_level: string; reason: string }>;
  recommended_resources: Array<{
    resource_name: string;
    quantity: number;
    target_zone: string;
    rationale: string;
  }>;
  citations: string[];
  missing_data_notices: string[];
}

export interface AgentBrief {
  executive_summary: string;
  damage_explanation: string;
  priority_justification: string;
  human_approval_reminder: string;
  data_provenance_note: string;
}

export type ActiveTab =
  | 'command'
  | 'map'
  | 'intake'
  | 'detections'
  | 'agents'
  | 'resqai'
  | 'operations'
  | 'simulator'
  | 'reports';
