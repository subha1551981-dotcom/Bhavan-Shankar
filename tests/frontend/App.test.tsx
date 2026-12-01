import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App';
import { PriorityIndicator } from '../../src/components/PriorityBadge';

// Mock Leaflet so tests run deterministically in jsdom without canvas layout
vi.mock('leaflet', () => {
  const layerMock = () => ({
    addTo: () => layerMock(),
    bindPopup: () => layerMock(),
    clearLayers: () => {},
  });
  const mapMock = () => ({
    setView: () => {},
    invalidateSize: () => {},
    remove: () => {},
  });
  return {
    default: {
      map: () => mapMock(),
      tileLayer: () => ({ addTo: () => {} }),
      layerGroup: () => layerMock(),
      polygon: () => layerMock(),
      polyline: () => layerMock(),
      circleMarker: () => layerMock(),
    },
  };
});

const MOCK_OVERVIEW = {
  incident: {
    id: 'inc-chennai-flood-demo',
    title: 'Adyar Basin Urban Flood & Cyclone Impact (DEMO DATA)',
    disaster_type: 'flood',
    region_name: 'Chennai South',
    center_lat: 12.9915,
    center_lng: 80.2337,
    status: 'active',
    provenance: 'demo_data',
    created_at: '2026-11-30T10:00:00Z',
  },
  facilities: [
    {
      id: 'fac-1',
      incident_id: 'inc-chennai-flood-demo',
      name: 'Government Royapettah Trauma Centre',
      facility_type: 'hospital',
      lat: 13.0542,
      lng: 80.2641,
      capacity: 420,
      available_beds_or_slots: 68,
      operational_status: 'operational',
      accessible: true,
      nearest_blocked_road_m: null,
      provenance: 'demo_data',
    },
  ],
  roads: [
    {
      id: 'road-1',
      incident_id: 'inc-chennai-flood-demo',
      name: 'Velachery Main Road',
      status: 'blocked',
      reason: 'Flooded',
      coordinates: [
        [12.976, 80.221],
        [12.996, 80.224],
      ],
      provenance: 'demo_data',
    },
  ],
  flood_zones: [],
  priority_zones: [
    {
      id: 'zone-1',
      incident_id: 'inc-chennai-flood-demo',
      name: 'Sector A · Velachery Basin (DEMO)',
      priority_level: 'critical',
      priority_score: 88.5,
      estimated_population: 14200,
      severe_damage_count: 2,
      flooded_area_pct: 68,
      road_accessibility: 'cut_off',
      nearest_hospital_name: 'Government Royapettah Trauma Centre',
      nearest_hospital_km: 9.1,
      nearest_shelter_name: 'Velachery Relief Camp',
      nearest_shelter_km: 0.4,
      centroid_lat: 12.981,
      centroid_lng: 80.222,
      polygon: [
        [12.974, 80.216],
        [12.988, 80.228],
        [12.974, 80.228],
      ],
      rationale: 'Flooding cuts off ground ambulances.',
      recommended_actions: ['Deploy boats'],
      provenance: 'demo_data',
    },
  ],
  resources: [
    {
      id: 'res-1',
      incident_id: 'inc-chennai-flood-demo',
      resource_type: 'boat',
      name: 'Inflatable Flood Rescue Boats',
      total_units: 8,
      available_units: 6,
      unit_label: 'boats',
      staging_lat: 13.0087,
      staging_lng: 80.2121,
      provenance: 'demo_data',
    },
  ],
  allocations: [
    {
      id: 'alloc-1',
      incident_id: 'inc-chennai-flood-demo',
      zone_id: 'zone-1',
      zone_name: 'Sector A · Velachery Basin (DEMO)',
      resource_id: 'res-1',
      resource_name: 'Inflatable Flood Rescue Boats',
      resource_type: 'boat',
      quantity: 2,
      priority_level: 'critical',
      status: 'recommended',
      rationale: 'Needed for cut-off basin.',
      approved_by: null,
      approved_at: null,
      provenance: 'demo_data',
    },
  ],
  media_assets: [],
  detections_summary: {
    total: 6,
    severe: 3,
    moderate: 2,
    minor: 1,
    georeferenced: 6,
    missing_gps: 0,
    real_inference_count: 0,
    demo_data_count: 6,
  },
  geospatial_summary: {
    accessible_facilities: 1,
    isolated_facilities: 0,
    road_summary: { accessible: 1, partially_blocked: 0, blocked: 1 },
    total_flood_area_sq_km: 2.35,
    detections_inside_flood_polygons: 3,
  },
  agent_messages: [],
  georef_benchmarks: [],
  detections_sample: [],
};

describe('RESQVISION AI Frontend Components', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/incidents/') && url.includes('/overview')) {
          return new Response(JSON.stringify(MOCK_OVERVIEW), { status: 200 });
        }
        if (url.endsWith('/api/v1/incidents')) {
          return new Response(JSON.stringify([MOCK_OVERVIEW.incident]), { status: 200 });
        }
        if (url.includes('/api/services/status')) {
          return new Response(
            JSON.stringify({
              gemini: {
                configured: false,
                model: 'gemini-4-hydrogen',
                status: 'unconfigured',
                message: 'GEMINI_API_KEY is not configured.',
              },
              google_maps: {
                configured: false,
                status: 'unconfigured',
                fallback: 'Leaflet + Local GIS',
                message: 'Google Maps Platform is not enabled.',
              },
              earth_engine: {
                configured: false,
                status: 'unconfigured',
                fallback: 'Local OpenCV',
                message: 'Google Earth Engine unconfigured.',
              },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/api/v1/auth/status')) {
          return new Response(
            JSON.stringify({
              bootstrap_required: true,
              env_passcode_configured: false,
              roles_available: ['commander', 'analyst', 'responder', 'viewer'],
            }),
            { status: 200 }
          );
        }
        if (url.includes('/api/v1/health')) {
          return new Response(
            JSON.stringify({ status: 'ok', device: 'cpu', cv_model: 'OpenCV-CPU', memory_rss_mb: 120 }),
            { status: 200 }
          );
        }
        if (url.includes('/api/resq-ai/chat')) {
          return new Response(
            JSON.stringify({
              answer: 'Sector A · Velachery Basin is Critical (88.5/100) due to 1.45m flooding.',
              language: 'en',
              critical_areas: [
                { zone_name: 'Sector A', priority_level: 'critical', reason: 'Flooded and cut off' },
              ],
              recommended_resources: [],
              citations: ['zone-1'],
              missing_data_notices: ['Casualty counts are not recorded in the dataset.'],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );
  });

  it('pairs semantic priority color with explicit text label for accessibility', () => {
    render(<PriorityIndicator level="critical" />);
    expect(screen.getByText('Critical')).toBeInTheDocument();
  });

  it('renders Command Centre, accessible map table toggle, RESQ AI bilingual chat, and Rescue approval queue', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Adyar Basin Urban Flood & Cyclone Impact \(DEMO DATA\)/i })
      ).toBeInTheDocument();
    });

    // Honest unconfigured Google Maps notice
    expect(
      screen.getByText(/Google Maps Platform is not enabled/i)
    ).toBeInTheDocument();

    // Accessible map table alternative works via keyboard/click
    await user.click(screen.getByRole('button', { name: /Accessible Table View/i }));
    expect(screen.getByRole('region', { name: /Accessible Geospatial Summary Table/i })).toBeInTheDocument();

    // Navigate to RESQ AI Assistant and query grounded context
    await user.click(screen.getByRole('button', { name: /^RESQ AI Assistant$/i }));
    expect(screen.getByText('RESQ AI Emergency Assistant')).toBeInTheDocument();

    const input = screen.getByLabelText(/Ask RESQ AI a question/i);
    await user.type(input, 'Which sector is most critical?');
    await user.click(screen.getByRole('button', { name: /^Ask RESQ AI$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Velachery Basin is Critical/i)).toBeInTheDocument();
      expect(screen.getByText(/Casualty counts are not recorded/i)).toBeInTheDocument();
    });

    // Navigate to Rescue Operations and verify human approval gate
    await user.click(screen.getByRole('button', { name: /^Rescue Operations$/i }));
    expect(screen.getByText('Human Approval Queue')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve Dispatch/i })).toBeInTheDocument();

    // Navigate to Simulator and verify explicit hypothetical disclaimer
    await user.click(screen.getByRole('button', { name: /^Simulator$/i }));
    expect(screen.getByText(/HYPOTHETICAL SIMULATION/i)).toBeInTheDocument();

    // Navigate to Reports & Exports and verify export links
    await user.click(screen.getByRole('button', { name: /^Reports & Exports$/i }));
    expect(screen.getByRole('link', { name: /Download GeoJSON/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download CSV/i })).toBeInTheDocument();

    // Open Sign In modal and verify bootstrap mode synced from async authStatus
    await user.click(screen.getByRole('button', { name: /Operator Sign In/i }));
    expect(screen.getByRole('heading', { name: /Initialize Incident Commander/i })).toBeInTheDocument();
  });
});
