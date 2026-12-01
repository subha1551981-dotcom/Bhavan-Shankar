import { FormEvent, useEffect, useState } from 'react';
import { Crosshair, Eye, Target } from 'lucide-react';
import { api } from '../api/client';
import type { Detection, IncidentOverview } from '../types';
import { PriorityIndicator } from './PriorityBadge';

interface DetectionsViewProps {
  overview: IncidentOverview;
  onRefresh: () => Promise<void>;
}

export function DetectionsView({ overview, onRefresh }: DetectionsViewProps) {
  const [detections, setDetections] = useState<Detection[]>(overview.detections_sample);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(overview.detections_summary.total);
  const [damageFilter, setDamageFilter] = useState('');
  const [provFilter, setProvFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  // Ground-truth evaluation inputs
  const [trueLat, setTrueLat] = useState('12.98301');
  const [trueLng, setTrueLng] = useState('80.22351');
  const [evalResult, setEvalResult] = useState<{
    mean_error_m: number;
    rmse_m: number;
    within_10m_pct: number;
    meets_10m_target: boolean;
  } | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setListError(null);
      try {
        const res = await api.listDetections(overview.incident.id, {
          page,
          pageSize: 8,
          damageClass: damageFilter || undefined,
          provenance: provFilter || undefined,
        });
        if (!active) return;
        setDetections(res.items);
        setTotalPages(res.total_pages);
        setTotal(res.total);
      } catch (err) {
        if (active) {
          setListError(err instanceof Error ? err.message : 'Unable to load detections.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [overview.incident.id, overview.detections_summary.total, page, damageFilter, provFilter]);

  async function handleGeorefEvaluate(e: FormEvent) {
    e.preventDefault();
    setEvalError(null);
    try {
      const res = await api.evaluateGeoref({
        incident_id: overview.incident.id,
        camera: {
          gnss_lat: 12.983,
          gnss_lng: 80.2235,
          altitude_m: 120.0,
          pitch_deg: -90.0,
          yaw_deg: 0.0,
        },
        image_width: 1280,
        image_height: 720,
        ground_truth: [
          {
            pixel_x: 640,
            pixel_y: 360,
            true_lat: Number(trueLat),
            true_lng: Number(trueLng),
          },
        ],
      });
      setEvalResult(res);
      await onRefresh();
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Evaluation failed.');
    }
  }

  const annotatedAssets = overview.media_assets.filter((a) => Boolean(a.annotated_url));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">AI Detections, Damage & Georeferencing</h2>
          <p className="text-sm text-slate-400 mt-1">
            Paginated object detections, deterministic damage severity classifications, and annotated CV frames.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label htmlFor="filter-damage" className="sr-only">
              Filter by damage class
            </label>
            <select
              id="filter-damage"
              value={damageFilter}
              onChange={(e) => {
                setPage(1);
                setDamageFilter(e.target.value);
              }}
              className="px-3 py-2 bg-[#111A2E] border border-[#233352] rounded-lg text-xs text-slate-200 min-h-[40px]"
            >
              <option value="">All Damage Classes</option>
              <option value="severe">Severe</option>
              <option value="moderate">Moderate</option>
              <option value="minor">Minor</option>
              <option value="no_visible_damage">No Visible Damage</option>
              <option value="unknown">Unknown</option>
            </select>
          </div>
          <div>
            <label htmlFor="filter-provenance" className="sr-only">
              Filter by source provenance
            </label>
            <select
              id="filter-provenance"
              value={provFilter}
              onChange={(e) => {
                setPage(1);
                setProvFilter(e.target.value);
              }}
              className="px-3 py-2 bg-[#111A2E] border border-[#233352] rounded-lg text-xs text-slate-200 min-h-[40px]"
            >
              <option value="">All Sources</option>
              <option value="real_inference">Real CV Inference Only</option>
              <option value="demo_data">DEMO DATA Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* Annotated CV Frames Gallery */}
      {annotatedAssets.length > 0 && (
        <section className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-blue-400" aria-hidden="true" />
            <h3 className="text-base font-semibold text-white">Annotated Inference Outputs</h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {annotatedAssets.map((asset) => (
              <div key={asset.id} className="border border-[#233352] rounded-lg overflow-hidden bg-[#08101E]">
                <img
                  src={asset.annotated_url || ''}
                  alt={`Annotated CV detections for ${asset.filename}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-44 object-cover"
                />
                <div className="p-3 text-xs space-y-1">
                  <div className="font-medium text-white truncate">{asset.filename}</div>
                  <div className="text-slate-400 font-mono tabular-nums">
                    {asset.inference_ms ?? 0} ms · {asset.cache_hit ? 'Cache Hit' : 'Live Run'} ·{' '}
                    {asset.has_gps ? 'Georeferenced' : 'Missing GPS'}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Paginated Detection Table */}
      <section className="bg-[#111A2E] border border-[#233352] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#233352] bg-[#0D1526] text-slate-400">
                <th className="py-3 px-4">Object Class</th>
                <th className="py-3 px-4">Damage Severity</th>
                <th className="py-3 px-4">Confidence</th>
                <th className="py-3 px-4">World Coordinates</th>
                <th className="py-3 px-4">Uncertainty</th>
                <th className="py-3 px-4">Source / Model</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#233352]/70">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-center text-slate-400">
                    Loading detections...
                  </td>
                </tr>
              ) : listError ? (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-center text-red-400">
                    {listError}
                  </td>
                </tr>
              ) : detections.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-center text-slate-400">
                    No detections match the current filters.
                  </td>
                </tr>
              ) : (
                detections.map((det) => (
                  <tr key={det.id} className="hover:bg-[#17233B]/60">
                    <td className="py-3 px-4 font-medium text-white">{det.label}</td>
                    <td className="py-3 px-4">
                      <PriorityIndicator level={det.damage_class} />
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-200">
                      {(det.confidence * 100).toFixed(1)}%
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-300">
                      {det.lat !== null && det.lng !== null
                        ? `${det.lat.toFixed(5)}, ${det.lng.toFixed(5)}`
                        : 'Missing GPS Metadata'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-300">
                      {det.uncertainty_m !== null ? `±${det.uncertainty_m} m` : '—'}
                    </td>
                    <td className="py-3 px-4 text-slate-300">
                      {det.provenance === 'demo_data' ? 'DEMO DATA' : det.model_name}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-[#233352] flex items-center justify-between text-xs text-slate-400">
          <span className="font-mono tabular-nums">
            Showing page {page} of {totalPages} ({total} total detections)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 bg-[#17233B] border border-[#233352] rounded-lg text-slate-200 disabled:opacity-40 min-h-[36px]"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 bg-[#17233B] border border-[#233352] rounded-lg text-slate-200 disabled:opacity-40 min-h-[36px]"
            >
              Next
            </button>
          </div>
        </div>
      </section>

      {/* Georeferencing 10m Ground-Truth Evaluation */}
      <section className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Target className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          <h3 className="text-base font-semibold text-white">Georeferencing 10 m Ground-Truth Audit</h3>
        </div>
        <p className="text-xs text-slate-400">
          Evaluates deterministic ray-projection error against verified ground-truth survey coordinates (never fabricates accuracy without ground truth).
        </p>

        <form onSubmit={handleGeorefEvaluate} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label htmlFor="gt-lat" className="block text-xs text-slate-300 mb-1">
              Ground-Truth Lat
            </label>
            <input
              id="gt-lat"
              type="number"
              step="any"
              required
              value={trueLat}
              onChange={(e) => setTrueLat(e.target.value)}
              className="w-full px-3 py-2 bg-[#08101E] border border-[#233352] rounded-lg text-xs font-mono text-white"
            />
          </div>
          <div>
            <label htmlFor="gt-lng" className="block text-xs text-slate-300 mb-1">
              Ground-Truth Lng
            </label>
            <input
              id="gt-lng"
              type="number"
              step="any"
              required
              value={trueLng}
              onChange={(e) => setTrueLng(e.target.value)}
              className="w-full px-3 py-2 bg-[#08101E] border border-[#233352] rounded-lg text-xs font-mono text-white"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 py-2 px-4 bg-[#17233B] hover:bg-[#1E2E4E] border border-[#233352] text-white text-xs font-semibold rounded-lg min-h-[40px]"
          >
            <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Measure Positional Error</span>
          </button>
        </form>

        {evalError && <p className="text-xs text-red-400">{evalError}</p>}
        {evalResult && (
          <div className="p-3 bg-[#08101E] border border-[#233352] rounded-lg text-xs font-mono tabular-nums flex flex-wrap gap-4 text-slate-200">
            <span>Mean Error: {evalResult.mean_error_m} m</span>
            <span>RMSE: {evalResult.rmse_m} m</span>
            <span>Within 10 m: {evalResult.within_10m_pct}%</span>
            <span className={evalResult.meets_10m_target ? 'text-emerald-400' : 'text-red-400'}>
              {evalResult.meets_10m_target ? 'Meets <= 10 m Target' : 'Exceeds 10 m Target'}
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
