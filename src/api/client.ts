import type {
  AgentBrief,
  AuthStatus,
  AuthUser,
  Detection,
  ExternalServicesStatus,
  Incident,
  IncidentOverview,
  ResqAiReply,
  ResourceAllocation,
} from '../types';

// Bearer token held strictly in JS memory (never localStorage or sessionStorage)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (typeof errBody?.detail === 'string') {
        message = errBody.detail;
      }
    } catch {
      // ignore non-JSON errors
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export const api = {
  getServicesStatus: () => apiFetch<ExternalServicesStatus>('/api/services/status'),

  getAuthStatus: () => apiFetch<AuthStatus>('/api/v1/auth/status'),

  bootstrapAdmin: (username: string, passcode: string) =>
    apiFetch<{ access_token: string; user: AuthUser }>('/api/v1/auth/bootstrap-admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, passcode }),
    }),

  login: (username: string, passcode: string) =>
    apiFetch<{ access_token: string; user: AuthUser }>('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, passcode }),
    }),

  demoSession: (role: 'viewer' | 'analyst' | 'responder') =>
    apiFetch<{ access_token: string; user: AuthUser }>(`/api/v1/auth/demo-session?role=${role}`, {
      method: 'POST',
    }),

  listIncidents: () => apiFetch<Incident[]>('/api/v1/incidents'),

  createIncident: (payload: {
    title: string;
    disaster_type: string;
    region_name: string;
    center_lat: number;
    center_lng: number;
  }) =>
    apiFetch<Incident>('/api/v1/incidents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getIncidentOverview: (incidentId: string) =>
    apiFetch<IncidentOverview>(`/api/v1/incidents/${encodeURIComponent(incidentId)}/overview`),

  listDetections: (
    incidentId: string,
    params: { page: number; pageSize: number; damageClass?: string; provenance?: string }
  ) => {
    const qs = new URLSearchParams({
      page: String(params.page),
      page_size: String(params.pageSize),
    });
    if (params.damageClass) qs.set('damage_class', params.damageClass);
    if (params.provenance) qs.set('provenance', params.provenance);
    return apiFetch<{
      items: Detection[];
      total: number;
      page: number;
      page_size: number;
      total_pages: number;
    }>(`/api/v1/incidents/${encodeURIComponent(incidentId)}/detections?${qs.toString()}`);
  },

  uploadMedia: (incidentId: string, formData: FormData) =>
    apiFetch<{ asset: unknown; detections: Detection[]; queued: boolean }>(
      `/api/v1/incidents/${encodeURIComponent(incidentId)}/upload-media`,
      { method: 'POST', body: formData }
    ),

  compareBeforeAfter: (incidentId: string, formData: FormData) =>
    apiFetch<{
      before_url: string;
      after_url: string;
      diff_image_url: string;
      changed_area_pct: number;
      major_change_clusters: number;
      processing_ms: number;
    }>(`/api/v1/incidents/${encodeURIComponent(incidentId)}/compare`, {
      method: 'POST',
      body: formData,
    }),

  uploadDataset: (incidentId: string, formData: FormData) =>
    apiFetch<{ filename: string; facilities_added: number; roads_added: number; flood_zones_added: number }>(
      `/api/v1/incidents/${encodeURIComponent(incidentId)}/upload-dataset`,
      { method: 'POST', body: formData }
    ),

  evaluateGeoref: (payload: unknown) =>
    apiFetch<{
      sample_count: number;
      mean_error_m: number;
      max_error_m: number;
      rmse_m: number;
      within_10m_pct: number;
      meets_10m_target: boolean;
    }>('/api/v1/georef/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  runAgents: (incidentId: string) =>
    apiFetch<{ run_id: string; messages: unknown[]; proposed_allocations_count: number }>(
      `/api/v1/incidents/${encodeURIComponent(incidentId)}/agents/run`,
      { method: 'POST' }
    ),

  decideAllocation: (allocationId: string, decision: 'approved' | 'rejected' | 'deployed') =>
    apiFetch<ResourceAllocation>(`/api/v1/allocations/${encodeURIComponent(allocationId)}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision }),
    }),

  simulate: (payload: {
    incident_id: string;
    rainfall_mm_hr: number;
    flood_expansion_factor: number;
    blocked_road_ids: string[];
    population_surge_pct: number;
  }) =>
    apiFetch<{
      provenance: string;
      warning: string;
      simulated_blocked_roads: number;
      simulated_flood_area_sq_km: number;
      zones: Array<{
        zone_id: string;
        zone_name: string;
        baseline_score: number;
        simulated_score: number;
        simulated_priority: string;
        simulated_flood_pct: number;
        simulated_population: number;
        simulated_accessibility: string;
      }>;
    }>('/api/v1/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  askResqAi: (payload: {
    incident_id: string;
    question: string;
    language: 'en' | 'ta';
    mode: 'chat' | 'response_plan' | 'media_summary' | 'compare_assessments';
  }) =>
    apiFetch<ResqAiReply>('/api/resq-ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  explainAgentsWithGemini: (incidentId: string) =>
    apiFetch<AgentBrief>('/api/gemini/explain-agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ incident_id: incidentId }),
    }),
};
