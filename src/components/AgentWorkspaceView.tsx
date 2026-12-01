import { useState } from 'react';
import { ArrowRight, Play, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import type { AgentBrief, AuthUser, ExternalServicesStatus, IncidentOverview } from '../types';

interface AgentWorkspaceViewProps {
  overview: IncidentOverview;
  currentUser: AuthUser | null;
  servicesStatus: ExternalServicesStatus | null;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
}

export function AgentWorkspaceView({
  overview,
  currentUser,
  servicesStatus,
  onRefresh,
  onRequireAuth,
}: AgentWorkspaceViewProps) {
  const [running, setRunning] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [brief, setBrief] = useState<AgentBrief | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleRunAgents() {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setRunning(true);
    setError(null);
    try {
      await api.runAgents(overview.incident.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to execute agent pipeline.');
    } finally {
      setRunning(false);
    }
  }

  async function handleGeminiExplain() {
    setExplaining(true);
    setError(null);
    try {
      const res = await api.explainAgentsWithGemini(overview.incident.id);
      setBrief(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gemini brief unavailable.');
    } finally {
      setExplaining(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">5-Agent Orchestration Workspace</h2>
          <p className="text-sm text-slate-400 mt-1">
            Structured deterministic handoffs across Image Intelligence, Damage Assessment, Geospatial Intelligence, Emergency Prioritisation, and Emergency Response.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleRunAgents}
            disabled={running}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold rounded-lg min-h-[44px]"
          >
            <Play className="w-4 h-4" aria-hidden="true" />
            <span>{running ? 'Executing Pipeline...' : 'Run 5-Agent Pipeline'}</span>
          </button>

          <button
            type="button"
            onClick={handleGeminiExplain}
            disabled={explaining}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#17233B] hover:bg-[#1E2E4E] border border-[#233352] disabled:opacity-50 text-slate-100 text-sm font-semibold rounded-lg min-h-[44px]"
          >
            <Sparkles className="w-4 h-4 text-sky-400" aria-hidden="true" />
            <span>{explaining ? 'Synthesizing...' : 'Generate Gemini Reasoning Brief'}</span>
          </button>
        </div>
      </div>

      {servicesStatus && !servicesStatus.gemini.configured && (
        <div className="p-3.5 bg-[#111A2E] border border-amber-700/60 rounded-xl text-xs text-amber-200">
          {servicesStatus.gemini.message}
        </div>
      )}

      {error && (
        <div role="alert" className="p-3.5 bg-red-950/40 border border-red-900/60 rounded-xl text-xs text-red-300">
          {error}
        </div>
      )}

      {brief && (
        <section className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-4">
          <h3 className="text-base font-semibold text-white">Gemini Structured Situation Brief</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-300 leading-relaxed">
            <div className="space-y-1">
              <div className="font-semibold text-white">Executive Summary</div>
              <p>{brief.executive_summary}</p>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-white">Damage Explanation</div>
              <p>{brief.damage_explanation}</p>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-white">Priority Justification</div>
              <p>{brief.priority_justification}</p>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-white">Governance & Provenance</div>
              <p>{brief.human_approval_reminder} {brief.data_provenance_note}</p>
            </div>
          </div>
        </section>
      )}

      {/* Structured Agent Handoff Cards */}
      <div className="space-y-4">
        {overview.agent_messages.map((msg) => (
          <article
            key={msg.id}
            className="bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                <span>0{msg.step_order}. {msg.agent_name}</span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                <span className="text-blue-400">{msg.target_agent}</span>
              </div>
              <div className="text-xs text-slate-400 font-mono tabular-nums">
                {msg.duration_ms} ms · {msg.provenance === 'demo_data' ? 'DEMO DATA' : 'LIVE RUN'}
              </div>
            </div>

            <p className="text-sm text-slate-200">{msg.summary}</p>

            <pre className="p-3 bg-[#08101E] border border-[#233352] rounded-lg text-xs text-slate-300 overflow-x-auto font-mono">
              {JSON.stringify(msg.payload, null, 2)}
            </pre>
          </article>
        ))}
      </div>
    </div>
  );
}
