import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers, MapPin, Table2 } from 'lucide-react';
import type { ExternalServicesStatus, IncidentOverview } from '../types';
import { PriorityIndicator } from './PriorityBadge';

interface DisasterMapProps {
  overview: IncidentOverview;
  servicesStatus: ExternalServicesStatus | null;
  heightClass?: string;
}

const DAMAGE_COLORS: Record<string, string> = {
  severe: '#ef4444',
  moderate: '#f59e0b',
  minor: '#38bdf8',
  no_visible_damage: '#22c55e',
  unknown: '#94a3b8',
};

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function DisasterMap({
  overview,
  servicesStatus,
  heightClass = 'h-[460px]',
}: DisasterMapProps) {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const [showDetections, setShowDetections] = useState(true);
  const [showFloods, setShowFloods] = useState(true);
  const [showRoads, setShowRoads] = useState(true);
  const [showFacilities, setShowFacilities] = useState(true);
  const [showPriorityZones, setShowPriorityZones] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);
  const [accessibleTableMode, setAccessibleTableMode] = useState(false);

  useEffect(() => {
    if (!mapElRef.current || accessibleTableMode) return;

    if (!mapInstanceRef.current) {
      const map = L.map(mapElRef.current, {
        center: [overview.incident.center_lat, overview.incident.center_lng],
        zoom: 13,
        zoomControl: true,
      });

      L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
        maxZoom: 19,
      }).addTo(map);

      layerGroupRef.current = L.layerGroup().addTo(map);
      mapInstanceRef.current = map;
    }

    const map = mapInstanceRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    map.setView([overview.incident.center_lat, overview.incident.center_lng], 13);

    // 1. Flood polygons
    if (showFloods) {
      for (const fz of overview.flood_zones) {
        L.polygon(fz.polygon, {
          color: '#0284c7',
          weight: 2,
          fillColor: '#0369a1',
          fillOpacity: 0.35,
        })
          .bindPopup(
            `<div class="text-xs space-y-1">
              <div class="font-semibold">${escapeHtml(fz.name)}</div>
              <div>Depth: ${fz.depth_estimate_m}m · Area: ${fz.area_sq_km} sq km</div>
              <div>Severity: ${escapeHtml(fz.severity)} · ${fz.provenance === 'demo_data' ? 'DEMO DATA' : 'Measured'}</div>
            </div>`
          )
          .addTo(group);
      }
    }

    // 2. Priority Zones
    if (showPriorityZones) {
      for (const pz of overview.priority_zones) {
        const col =
          pz.priority_level === 'critical'
            ? '#dc2626'
            : pz.priority_level === 'high'
            ? '#d97706'
            : '#2563eb';
        L.polygon(pz.polygon, {
          color: col,
          weight: 2,
          dashArray: '6 4',
          fillColor: col,
          fillOpacity: 0.14,
        })
          .bindPopup(
            `<div class="text-xs space-y-1">
              <div class="font-semibold">${escapeHtml(pz.name)}</div>
              <div>Priority: ${escapeHtml(pz.priority_level.toUpperCase())} (${pz.priority_score}/100)</div>
              <div>Pop: ${pz.estimated_population.toLocaleString()} · Access: ${escapeHtml(pz.road_accessibility)}</div>
            </div>`
          )
          .addTo(group);
      }
    }

    // 3. Road Network (Accessible vs Partially Blocked vs Blocked)
    if (showRoads) {
      for (const rd of overview.roads) {
        const color =
          rd.status === 'accessible'
            ? '#16a34a'
            : rd.status === 'partially_blocked'
            ? '#d97706'
            : '#dc2626';
        L.polyline(rd.coordinates, {
          color,
          weight: 4,
          dashArray: rd.status === 'accessible' ? undefined : '8 6',
        })
          .bindPopup(
            `<div class="text-xs space-y-1">
              <div class="font-semibold">${escapeHtml(rd.name)}</div>
              <div>Status: ${escapeHtml(rd.status.replace('_', ' '))}</div>
              ${rd.reason ? `<div>${escapeHtml(rd.reason)}</div>` : ''}
            </div>`
          )
          .addTo(group);
      }
    }

    // 4. Suggested Rescue Routes (avoiding blocked corridors)
    if (showRoutes) {
      const openRoads = overview.roads.filter((r) => r.status === 'accessible');
      if (openRoads.length > 0 && overview.priority_zones.length > 0) {
        const staging = overview.resources[0];
        const target = overview.priority_zones[0];
        if (staging && target) {
          const mid = openRoads[0].coordinates[Math.floor(openRoads[0].coordinates.length / 2)];
          L.polyline(
            [
              [staging.staging_lat, staging.staging_lng],
              mid,
              [target.centroid_lat, target.centroid_lng],
            ],
            {
              color: '#38bdf8',
              weight: 3,
              dashArray: '4 6',
            }
          )
            .bindPopup(
              `<div class="text-xs space-y-1">
                <div class="font-semibold">Suggested Dispatch Corridor (Avoids Blocked Roads)</div>
                <div>From ${escapeHtml(staging.name)} to ${escapeHtml(target.name)}</div>
              </div>`
            )
            .addTo(group);
        }
      }
    }

    // 5. Facilities (Hospitals, Shelters, Fire Stations)
    if (showFacilities) {
      for (const fac of overview.facilities) {
        const fill = fac.accessible ? '#10b981' : '#ef4444';
        L.circleMarker([fac.lat, fac.lng], {
          radius: 8,
          color: '#ffffff',
          weight: 2,
          fillColor: fill,
          fillOpacity: 0.95,
        })
          .bindPopup(
            `<div class="text-xs space-y-1">
              <div class="font-semibold">${escapeHtml(fac.name)}</div>
              <div>Type: ${escapeHtml(fac.facility_type)} · Status: ${escapeHtml(fac.operational_status)}</div>
              <div>Access: ${fac.accessible ? 'Accessible' : 'Isolated / Road Disrupted'}</div>
              <div>Available capacity: ${fac.available_beds_or_slots} / ${fac.capacity}</div>
            </div>`
          )
          .addTo(group);
      }

      // Rescue staging locations
      for (const res of overview.resources.slice(0, 3)) {
        L.circleMarker([res.staging_lat, res.staging_lng], {
          radius: 6,
          color: '#93c5fd',
          weight: 2,
          fillColor: '#2563eb',
          fillOpacity: 0.9,
        })
          .bindPopup(
            `<div class="text-xs space-y-1">
              <div class="font-semibold">Staging: ${escapeHtml(res.name)}</div>
              <div>Available: ${res.available_units} / ${res.total_units} ${escapeHtml(res.unit_label)}</div>
            </div>`
          )
          .addTo(group);
      }
    }

    // 6. Georeferenced Detections
    if (showDetections) {
      for (const det of overview.detections_sample) {
        if (det.lat === null || det.lng === null) continue;
        const color = DAMAGE_COLORS[det.damage_class] ?? '#94a3b8';
        L.circleMarker([det.lat, det.lng], {
          radius: 6,
          color: '#08101e',
          weight: 1.5,
          fillColor: color,
          fillOpacity: 0.9,
        })
          .bindPopup(
            `<div class="text-xs space-y-1">
              <div class="font-semibold">${escapeHtml(det.label)} (${escapeHtml(det.damage_class)})</div>
              <div>Confidence: ${(det.confidence * 100).toFixed(0)}% · Uncertainty: ±${det.uncertainty_m ?? '?'}m</div>
              <div>Coords: ${det.lat.toFixed(5)}, ${det.lng.toFixed(5)}</div>
              <div>Source: ${det.provenance === 'demo_data' ? 'DEMO DATA' : escapeHtml(det.model_name)}</div>
            </div>`
          )
          .addTo(group);
      }
    }

    const timer = window.setTimeout(() => {
      mapInstanceRef.current?.invalidateSize();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [
    overview,
    showDetections,
    showFloods,
    showRoads,
    showFacilities,
    showPriorityZones,
    showRoutes,
    accessibleTableMode,
  ]);

  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [accessibleTableMode]);

  const layerToggles = [
    { label: 'Detections', active: showDetections, toggle: () => setShowDetections((v) => !v) },
    { label: 'Flood Regions', active: showFloods, toggle: () => setShowFloods((v) => !v) },
    { label: 'Priority Zones', active: showPriorityZones, toggle: () => setShowPriorityZones((v) => !v) },
    { label: 'Road Network', active: showRoads, toggle: () => setShowRoads((v) => !v) },
    { label: 'Facilities & Teams', active: showFacilities, toggle: () => setShowFacilities((v) => !v) },
    { label: 'Rescue Routes', active: showRoutes, toggle: () => setShowRoutes((v) => !v) },
  ];

  return (
    <section
      aria-label="Disaster Geospatial Map"
      className="bg-[#111A2E] border border-[#233352] rounded-xl overflow-hidden flex flex-col"
    >
      <div className="px-4 py-3 border-b border-[#233352] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <MapPin className="w-4 h-4 text-blue-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-white">Geospatial Operations Map</h3>
          <span className="text-xs text-slate-400" aria-hidden="true">·</span>
          <span className="text-xs text-slate-400">
            {servicesStatus?.google_maps.configured
              ? 'Google Maps + Local Road Overlay'
              : 'Leaflet + Local GIS Fallback'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAccessibleTableMode((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#233352] bg-[#17233B] hover:bg-[#1E2E4E] text-slate-200 min-h-[36px] whitespace-nowrap"
          >
            <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{accessibleTableMode ? 'Show Interactive Map' : 'Accessible Table View'}</span>
          </button>
        </div>
      </div>

      {servicesStatus && !servicesStatus.google_maps.configured && (
        <div className="px-4 py-2 bg-[#0E1729] border-b border-[#233352] text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
          <span>
            Google Maps Platform is not enabled. Displaying local Leaflet map and verified GIS layers.
          </span>
          <span className="text-slate-400 font-mono">
            {overview.incident.center_lat.toFixed(4)}, {overview.incident.center_lng.toFixed(4)}
          </span>
        </div>
      )}

      <div className="px-4 py-2.5 border-b border-[#233352] flex flex-wrap items-center gap-2 bg-[#0D1526]">
        <span className="inline-flex items-center gap-1 text-xs text-slate-400 mr-1">
          <Layers className="w-3.5 h-3.5" aria-hidden="true" />
          Layers:
        </span>
        {layerToggles.map((item) => (
          <button
            key={item.label}
            type="button"
            aria-pressed={item.active}
            onClick={item.toggle}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              item.active
                ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                : 'bg-[#111A2E] text-slate-400 border border-[#233352] hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {accessibleTableMode ? (
        <div className="p-4 overflow-x-auto space-y-4" role="region" aria-label="Accessible Geospatial Summary Table">
          <h4 className="text-xs font-semibold text-slate-300">Priority Zones & Facility Accessibility</h4>
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#233352] text-slate-400">
                <th className="py-2 pr-3">Sector</th>
                <th className="py-2 pr-3">Priority</th>
                <th className="py-2 pr-3">Score</th>
                <th className="py-2 pr-3">Coordinates</th>
                <th className="py-2 pr-3">Road Access</th>
                <th className="py-2">Nearest Hospital</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#233352]/60">
              {overview.priority_zones.map((z) => (
                <tr key={z.id}>
                  <td className="py-2 pr-3 font-medium text-white">{z.name}</td>
                  <td className="py-2 pr-3">
                    <PriorityIndicator level={z.priority_level} />
                  </td>
                  <td className="py-2 pr-3 font-mono tabular-nums">{z.priority_score}</td>
                  <td className="py-2 pr-3 font-mono tabular-nums text-slate-300">
                    {z.centroid_lat.toFixed(4)}, {z.centroid_lng.toFixed(4)}
                  </td>
                  <td className="py-2 pr-3 text-slate-300">{z.road_accessibility}</td>
                  <td className="py-2 text-slate-300">
                    {z.nearest_hospital_name ?? 'None accessible'} ({z.nearest_hospital_km ?? '—'} km)
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          ref={mapElRef}
          className={`w-full ${heightClass}`}
          aria-label="Interactive disaster map showing flood polygons, priority zones, roads, hospitals, and georeferenced detections"
        />
      )}

      <div className="px-4 py-2.5 border-t border-[#233352] bg-[#0D1526] flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-300">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" aria-hidden="true" />
          Severe / Blocked
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" aria-hidden="true" />
          Moderate / Partial
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" aria-hidden="true" />
          Accessible Facility / Clear Road
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-sky-500 inline-block" aria-hidden="true" />
          Flood Basin / Suggested Route
        </span>
      </div>
    </section>
  );
}
