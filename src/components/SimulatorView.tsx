import { FormEvent, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api/client';
import type { IncidentOverview } from '../types';
import { PriorityIndicator } from './PriorityBadge';

interface SimulatorViewProps {
  overview: IncidentOverview;
}

export function SimulatorView({ overview }: SimulatorViewProps) {
  const [rainfall, setRainfall] = useState(140);
  const [floodFactor, setFloodFactor] = useState(1.5);
  const [popSurge, setPopSurge] = useState(20);
  const [blockedIds, setBlockedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [result, setResult] = useState<{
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
  } | null>(null);

  function toggleRoad(id: string) {
    setBlockedIds((prev) =>
      prev.includes(id) ? prev.filter((r) => r !== id) : [...prev, id]
    );
  }

  async function handleRun(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setSimError(null);
    try {
      const res = await api.simulate({
        incident_id: overview.incident.id,
        rainfall_mm_hr: rainfall,
        flood_expansion_factor: floodFactor,
        blocked_road_ids: blockedIds,
        population_surge_pct: popSurge,
      });
      setResult(res);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="p-4 bg-amber-950/30 border border-amber-700/60 rounded-xl flex items-start gap-3">
        <FlaskConical className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <h2 className="text-xl font-semibold text-white">
            Hypothetical Disaster Simulator (Sandbox Only)
          </h2>
          <p className="text-xs text-amber-200 mt-1">
            HYPOTHETICAL SIMULATION — outputs do not alter live SQLite incident records, real detections, or active dispatch queues.
          </p>
        </div>
      </div>

      <form
        onSubmit={handleRun}
        className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-5"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div>
            <label htmlFor="sim-rain" className="block text-xs font-medium text-slate-300 mb-1.5">
              Hypothetical Rainfall Intensity: <span className="font-mono">{rainfall} mm/hr</span>
            </label>
            <input
              id="sim-rain"
              type="range"
              min="0"
              max="300"
              step="10"
              value={rainfall}
              onChange={(e) => setRainfall(Number(e.target.value))}
              className="w-full"
            />
          </div>

          <div>
            <label htmlFor="sim-flood" className="block text-xs font-medium text-slate-300 mb-1.5">
              Flood Footprint Multiplier: <span className="font-mono">{floodFactor.toFixed(1)}×</span>
            </label>
            <input
              id="sim-flood"
              type="range"
              min="1.0"
              max="3.0"
              step="0.1"
              value={floodFactor}
              onChange={(e) => setFloodFactor(Number(e.target.value))}
              className="w-full"
            />
          </div>

          <div>
            <label htmlFor="sim-pop" className="block text-xs font-medium text-slate-300 mb-1.5">
              Exposed Population Surge: <span className="font-mono">+{popSurge}%</span>
            </label>
            <input
              id="sim-pop"
              type="range"
              min="0"
              max="150"
              step="5"
              value={popSurge}
              onChange={(e) => setPopSurge(Number(e.target.value))}
              className="w-full"
            />
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-300">Simulate Additional Road Closures:</p>
          <div className="flex flex-wrap gap-2">
            {overview.roads
              .filter((r) => r.status !== 'blocked')
              .map((rd) => (
                <button
                  key={rd.id}
                  type="button"
                  aria-pressed={blockedIds.includes(rd.id)}
                  onClick={() => toggleRoad(rd.id)}
                  className={`px-3 py-1.5 text-xs rounded-lg border ${
                    blockedIds.includes(rd.id)
                      ? 'bg-red-600/20 border-red-500/50 text-red-200'
                      : 'bg-[#08101E] border-[#233352] text-slate-300'
                  }`}
                >
                  {rd.name}
                </button>
              ))}
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold rounded-lg min-h-[44px]"
        >
          {loading ? 'Running Simulation...' : 'Start Simulation'}
        </button>
      </form>

      {simError && (
        <p role="alert" className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-lg p-3">
          {simError}
        </p>
      )}

      {result && (
        <section className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-300">
            <span className="font-semibold">{result.warning}</span>
            <span className="font-mono tabular-nums">
              Simulated Flood: {result.simulated_flood_area_sq_km} sq km · Blocked Roads: {result.simulated_blocked_roads}
            </span>
          </div>

          <div className="h-60 w-full" role="img" aria-label="Comparison chart of baseline vs simulated priority scores">
            <ResponsiveContainer width="100%" height={240} minWidth={0}>
              <BarChart data={result.zones}>
                <CartesianGrid strokeDasharray="3 3" stroke="#233352" />
                <XAxis dataKey="zone_name" stroke="#94a3b8" fontSize={11} />
                <YAxis stroke="#94a3b8" fontSize={11} domain={[0, 100]} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#111A2E',
                    borderColor: '#233352',
                    color: '#f1f5f9',
                    fontSize: '12px',
                  }}
                />
                <Legend />
                <Bar dataKey="baseline_score" name="Baseline Score" fill="#38bdf8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="simulated_score" name="Simulated Score" fill="#ef4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#233352] text-slate-400">
                <th className="py-2">Sector</th>
                <th className="py-2">Simulated Priority</th>
                <th className="py-2">Baseline</th>
                <th className="py-2">Simulated</th>
                <th className="py-2">Flooded %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#233352]">
              {result.zones.map((z) => (
                <tr key={z.zone_id}>
                  <td className="py-2 text-white">{z.zone_name}</td>
                  <td className="py-2">
                    <PriorityIndicator level={z.simulated_priority} />
                  </td>
                  <td className="py-2 font-mono tabular-nums text-slate-300">{z.baseline_score}</td>
                  <td className="py-2 font-mono tabular-nums text-red-300">{z.simulated_score}</td>
                  <td className="py-2 font-mono tabular-nums text-slate-300">{z.simulated_flood_pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
