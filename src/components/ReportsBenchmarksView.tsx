import { Cpu, Download, FileSpreadsheet, ShieldCheck } from 'lucide-react';
import type { ExternalServicesStatus, IncidentOverview } from '../types';

interface ReportsBenchmarksViewProps {
  overview: IncidentOverview;
  servicesStatus: ExternalServicesStatus | null;
  backendHealth: {
    device: string;
    cv_model: string;
    memory_rss_mb: number;
  } | null;
}

export function ReportsBenchmarksView({
  overview,
  servicesStatus,
  backendHealth,
}: ReportsBenchmarksViewProps) {
  const realAssets = overview.media_assets.filter((a) => a.provenance === 'real_inference');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-white">Reports, Exports & Performance Telemetry</h2>
        <p className="text-sm text-slate-400 mt-1">
          Download standardized geospatial exports and inspect real measured CV runtime, memory usage, and georeferencing accuracy benchmarks.
        </p>
      </div>

      {/* Exports */}
      <section className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-white">Geospatial & Detection Exports</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Exports all georeferenced detections, uncertainty bounds, timestamps, and provenance tags.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <a
            href={`/api/v1/incidents/${encodeURIComponent(overview.incident.id)}/export/geojson`}
            download
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg min-h-[40px]"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Download GeoJSON</span>
          </a>
          <a
            href={`/api/v1/incidents/${encodeURIComponent(overview.incident.id)}/export/csv`}
            download
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#17233B] hover:bg-[#1E2E4E] border border-[#233352] text-slate-100 text-xs font-semibold rounded-lg min-h-[40px]"
          >
            <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
            <span>Download CSV</span>
          </a>
        </div>
      </section>

      {/* Real Measured Runtime & Memory */}
      <section className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-blue-400" aria-hidden="true" />
          <h3 className="text-base font-semibold text-white">Measured Runtime & Inference Telemetry</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="p-3.5 bg-[#08101E] border border-[#233352] rounded-lg space-y-1">
            <div className="text-slate-400">Active Compute Device</div>
            <div className="text-sm font-mono text-white uppercase">
              {backendHealth?.device ?? 'cpu'} ({backendHealth?.cv_model ?? 'OpenCV-CPU'})
            </div>
          </div>
          <div className="p-3.5 bg-[#08101E] border border-[#233352] rounded-lg space-y-1">
            <div className="text-slate-400">Backend Process RSS Memory</div>
            <div className="text-sm font-mono tabular-nums text-white">
              {backendHealth ? `${backendHealth.memory_rss_mb} MB` : 'Measuring...'}
            </div>
          </div>
          <div className="p-3.5 bg-[#08101E] border border-[#233352] rounded-lg space-y-1">
            <div className="text-slate-400">Real Processed Media Jobs</div>
            <div className="text-sm font-mono tabular-nums text-white">
              {realAssets.length} uploaded assets
            </div>
          </div>
        </div>

        {realAssets.length > 0 && (
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#233352] text-slate-400">
                <th className="py-2">Asset</th>
                <th className="py-2">Resolution</th>
                <th className="py-2">Frames</th>
                <th className="py-2">Inference Time</th>
                <th className="py-2">RSS Memory</th>
                <th className="py-2">Cache Hit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#233352]">
              {realAssets.map((a) => (
                <tr key={a.id}>
                  <td className="py-2 text-white">{a.filename}</td>
                  <td className="py-2 font-mono tabular-nums text-slate-300">
                    {a.width ?? '—'}×{a.height ?? '—'}
                  </td>
                  <td className="py-2 font-mono tabular-nums text-slate-300">{a.frame_count}</td>
                  <td className="py-2 font-mono tabular-nums text-slate-300">{a.inference_ms ?? '—'} ms</td>
                  <td className="py-2 font-mono tabular-nums text-slate-300">{a.memory_rss_mb ?? '—'} MB</td>
                  <td className="py-2 font-mono text-slate-300">{a.cache_hit ? 'Yes' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Google Services & Security Posture */}
      <section className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          <h3 className="text-base font-semibold text-white">External Google Services & Fallback Status</h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-3.5 bg-[#08101E] border border-[#233352] rounded-lg space-y-1">
            <div className="font-semibold text-white">Gemini API (Server-Only)</div>
            <div className="text-slate-400">
              {servicesStatus?.gemini.configured ? 'Configured (gemini-4-hydrogen)' : 'Unconfigured — deterministic engines active'}
            </div>
          </div>
          <div className="p-3.5 bg-[#08101E] border border-[#233352] rounded-lg space-y-1">
            <div className="font-semibold text-white">Google Maps Platform</div>
            <div className="text-slate-400">
              {servicesStatus?.google_maps.configured ? 'Configured' : 'Not enabled — Leaflet + Local GIS active'}
            </div>
          </div>
          <div className="p-3.5 bg-[#08101E] border border-[#233352] rounded-lg space-y-1">
            <div className="font-semibold text-white">Google Earth Engine</div>
            <div className="text-slate-400">
              {servicesStatus?.earth_engine.configured ? 'Configured' : 'Optional / Unconfigured — OpenCV diff active'}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
