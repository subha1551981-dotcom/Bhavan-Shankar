import { useState } from 'react';
import {
  Activity,
  Bot,
  Building2,
  ClipboardCheck,
  MapPin,
  Table2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ActiveTab, ExternalServicesStatus, IncidentOverview } from '../types';
import { DisasterMap } from './DisasterMap';
import { PriorityIndicator } from './PriorityBadge';

interface CommandCentreViewProps {
  overview: IncidentOverview;
  servicesStatus: ExternalServicesStatus | null;
  onNavigate: (tab: ActiveTab) => void;
}

export function CommandCentreView({
  overview,
  servicesStatus,
  onNavigate,
}: CommandCentreViewProps) {
  const [chartTableMode, setChartTableMode] = useState(false);

  const criticalCount = overview.priority_zones.filter(
    (z) => z.priority_level === 'critical' || z.priority_level === 'high'
  ).length;
  const pendingApprovals = overview.allocations.filter((a) => a.status === 'recommended').length;

  const damageChartData = [
    {
      category: 'Severe',
      count: overview.detections_summary.severe,
    },
    {
      category: 'Moderate',
      count: overview.detections_summary.moderate,
    },
    {
      category: 'Minor',
      count: overview.detections_summary.minor,
    },
  ];

  const isDemoOnly = overview.detections_summary.real_inference_count === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span>{overview.incident.region_name}</span>
            <span aria-hidden="true">·</span>
            <span>{isDemoOnly ? 'DEMO DATA Active' : 'Live Inference + GIS'}</span>
          </div>
          <h2 className="text-2xl font-semibold text-white mt-0.5">{overview.incident.title}</h2>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('resqai')}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold rounded-lg min-h-[44px] whitespace-nowrap"
        >
          <Bot className="w-4 h-4" aria-hidden="true" />
          <span>Ask RESQ AI Assistant</span>
        </button>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#111A2E] border border-[#233352] rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>High / Critical Sectors</span>
            <MapPin className="w-4 h-4 text-red-400" aria-hidden="true" />
          </div>
          <p className="text-2xl font-semibold text-white font-mono tabular-nums">{criticalCount}</p>
          <p className="text-xs text-slate-400">
            {overview.priority_zones.length} assessed priority zones
          </p>
        </div>

        <div className="bg-[#111A2E] border border-[#233352] rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Georeferenced Detections</span>
            <Activity className="w-4 h-4 text-amber-400" aria-hidden="true" />
          </div>
          <p className="text-2xl font-semibold text-white font-mono tabular-nums">
            {overview.detections_summary.georeferenced} / {overview.detections_summary.total}
          </p>
          <p className="text-xs text-slate-400">
            {overview.detections_summary.severe} severe · {overview.detections_summary.demo_data_count} demo
          </p>
        </div>

        <div className="bg-[#111A2E] border border-[#233352] rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Accessible Facilities</span>
            <Building2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          </div>
          <p className="text-2xl font-semibold text-white font-mono tabular-nums">
            {overview.geospatial_summary.accessible_facilities} /{' '}
            {overview.geospatial_summary.accessible_facilities +
              overview.geospatial_summary.isolated_facilities}
          </p>
          <p className="text-xs text-slate-400">
            {overview.geospatial_summary.road_summary.blocked} blocked road corridors
          </p>
        </div>

        <div className="bg-[#111A2E] border border-[#233352] rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Pending Dispatch Approvals</span>
            <ClipboardCheck className="w-4 h-4 text-blue-400" aria-hidden="true" />
          </div>
          <p className="text-2xl font-semibold text-white font-mono tabular-nums">{pendingApprovals}</p>
          <button
            type="button"
            onClick={() => onNavigate('operations')}
            className="text-xs text-blue-400 hover:text-blue-300 underline"
          >
            Review commander queue
          </button>
        </div>
      </div>

      {/* Map + Priority Sectors */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8">
          <DisasterMap overview={overview} servicesStatus={servicesStatus} heightClass="h-[430px]" />
        </div>

        <aside
          aria-label="Prioritized Critical Sectors"
          className="lg:col-span-4 bg-[#111A2E] border border-[#233352] rounded-xl p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Critical Sector Queue</h3>
              <span className="text-xs text-slate-400">Deterministic Score</span>
            </div>

            <div className="divide-y divide-[#233352]">
              {overview.priority_zones.map((zone) => (
                <div key={zone.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-white">{zone.name}</span>
                    <PriorityIndicator level={zone.priority_level} />
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                    <span>Score {zone.priority_score}/100</span>
                    <span aria-hidden="true">·</span>
                    <span>Pop {zone.estimated_population.toLocaleString()}</span>
                    <span aria-hidden="true">·</span>
                    <span>{zone.road_accessibility}</span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{zone.rationale}</p>
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('agents')}
            className="w-full py-2.5 px-4 bg-[#17233B] hover:bg-[#1E2E4E] border border-[#233352] text-sm font-medium text-slate-200 rounded-lg min-h-[44px]"
          >
            Inspect 5-Agent Reasoning Trace
          </button>
        </aside>
      </div>

      {/* Analytics Chart with Accessible Data Table Alternative */}
      <section
        aria-label="Damage Severity Distribution"
        className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white">Detection Severity Breakdown</h3>
            <p className="text-xs text-slate-400">
              Aggregated across {overview.detections_summary.total} detections ({overview.geospatial_summary.total_flood_area_sq_km} sq km flooded)
            </p>
          </div>
          <button
            type="button"
            onClick={() => setChartTableMode((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#233352] bg-[#17233B] hover:bg-[#1E2E4E] text-slate-200 min-h-[36px]"
          >
            <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{chartTableMode ? 'Show Chart' : 'Chart Data Table'}</span>
          </button>
        </div>

        {chartTableMode ? (
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#233352] text-slate-400">
                <th className="py-2">Damage Class</th>
                <th className="py-2">Detection Count</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#233352]">
              {damageChartData.map((row) => (
                <tr key={row.category}>
                  <td className="py-2 text-white">{row.category}</td>
                  <td className="py-2 font-mono tabular-nums text-slate-300">{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="h-56 w-full" role="img" aria-label="Bar chart of detection counts by severe, moderate, and minor damage classes">
            <ResponsiveContainer width="100%" height={224} minWidth={0}>
              <BarChart data={damageChartData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#233352" />
                <XAxis dataKey="category" stroke="#94a3b8" fontSize={12} />
                <YAxis stroke="#94a3b8" fontSize={12} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#111A2E',
                    borderColor: '#233352',
                    color: '#f1f5f9',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" fill="#2563eb" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>
    </div>
  );
}
