import { useState } from 'react';
import { Check, ShieldAlert, Truck, X } from 'lucide-react';
import { api } from '../api/client';
import type { AuthUser, IncidentOverview } from '../types';
import { PriorityIndicator } from './PriorityBadge';

interface RescueOpsViewProps {
  overview: IncidentOverview;
  currentUser: AuthUser | null;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
}

export function RescueOpsView({
  overview,
  currentUser,
  onRefresh,
  onRequireAuth,
}: RescueOpsViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canApprove =
    currentUser?.role === 'commander' || currentUser?.role === 'responder';

  async function handleDecision(id: string, decision: 'approved' | 'rejected') {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setBusyId(id);
    setError(null);
    try {
      await api.decideAllocation(id, decision);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process approval.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-white">Rescue Operations & Resource Approval</h2>
        <p className="text-sm text-slate-400 mt-1">
          Every AI-recommended deployment requires explicit human authorization from an Incident Commander or Field Responder before units are committed.
        </p>
      </div>

      {!canApprove && (
        <div className="p-4 bg-[#111A2E] border border-amber-700/60 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Sign in as Commander or Responder Demo to approve or reject rescue dispatches.
            </span>
          </div>
          <button
            type="button"
            onClick={onRequireAuth}
            className="px-3 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 rounded-lg text-amber-100 font-semibold min-h-[36px]"
          >
            Switch Operator Role
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-lg p-3">
          {error}
        </p>
      )}

      {/* Human-in-the-Loop Dispatch Queue */}
      <section className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-white">Human Approval Queue</h3>
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            {overview.allocations.filter((a) => a.status === 'recommended').length} awaiting authorization
          </span>
        </div>

        <div className="divide-y divide-[#233352]">
          {overview.allocations.map((alloc) => (
            <div
              key={alloc.id}
              className="py-4 first:pt-0 last:pb-0 flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <PriorityIndicator level={alloc.priority_level} />
                  <span className="text-sm font-semibold text-white">
                    {alloc.quantity}× {alloc.resource_name}
                  </span>
                  <span className="text-xs text-slate-400" aria-hidden="true">→</span>
                  <span className="text-xs font-medium text-blue-300">{alloc.zone_name}</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{alloc.rationale}</p>
                <div className="text-[11px] text-slate-400 font-mono">
                  Status: {alloc.status.toUpperCase()}
                  {alloc.approved_by ? ` · Authorized by ${alloc.approved_by}` : ''}
                  {alloc.provenance === 'demo_data' ? ' · DEMO DATA' : ''}
                </div>
              </div>

              {alloc.status === 'recommended' && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === alloc.id}
                    onClick={() => handleDecision(alloc.id, 'approved')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg min-h-[40px]"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Approve Dispatch</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === alloc.id}
                    onClick={() => handleDecision(alloc.id, 'rejected')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#17233B] hover:bg-red-950/60 border border-[#233352] text-slate-200 text-xs font-semibold rounded-lg min-h-[40px]"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reject</span>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Resource Inventory Table */}
      <section className="bg-[#111A2E] border border-[#233352] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#233352] flex items-center gap-2">
          <Truck className="w-4 h-4 text-blue-400" aria-hidden="true" />
          <h3 className="text-base font-semibold text-white">Emergency Resource Inventory</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#233352] bg-[#0D1526] text-slate-400">
                <th className="py-3 px-4">Resource</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Available</th>
                <th className="py-3 px-4">Total</th>
                <th className="py-3 px-4">Staging Coordinates</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#233352]/70">
              {overview.resources.map((res) => (
                <tr key={res.id}>
                  <td className="py-3 px-4 font-medium text-white">{res.name}</td>
                  <td className="py-3 px-4 text-slate-300">{res.resource_type}</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-emerald-400">
                    {res.available_units} {res.unit_label}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-300">
                    {res.total_units} {res.unit_label}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-400">
                    {res.staging_lat.toFixed(4)}, {res.staging_lng.toFixed(4)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
