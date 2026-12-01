import { FormEvent, useEffect, useRef, useState } from 'react';
import { Bot, Languages, Loader2, RotateCcw, Send, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { ExternalServicesStatus, IncidentOverview, ResqAiReply } from '../types';
import { PriorityIndicator } from './PriorityBadge';

interface ResqAiViewProps {
  overview: IncidentOverview;
  servicesStatus: ExternalServicesStatus | null;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  questionForRetry?: string;
  structured?: ResqAiReply;
  error?: string;
}

const SAMPLE_PROMPTS_EN = [
  'Which areas are most critical right now and why?',
  'Find the nearest accessible hospitals and shelters avoiding blocked roads.',
  'Recommend rescue resources and explain the allocation rationale.',
  'Summarize uploaded satellite/UAV analysis and damage classifications.',
  'How many confirmed human casualties are recorded in the dataset?',
];

const SAMPLE_PROMPTS_TA = [
  'தற்போது எந்தப் பகுதிகள் மிகவும் ஆபத்தான நிலையில் உள்ளன, ஏன்?',
  'அருகிலுள்ள அணுகக்கூடிய மருத்துவமனைகள் மற்றும் முகாம்களைப் பரிந்துரைக்கவும்.',
];

export function ResqAiView({ overview, servicesStatus }: ResqAiViewProps) {
  const [language, setLanguage] = useState<'en' | 'ta'>('en');
  const [mode, setMode] = useState<'chat' | 'response_plan' | 'media_summary' | 'compare_assessments'>('chat');
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof scrollEndRef.current?.scrollIntoView === 'function') {
      scrollEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [history, loading]);

  async function submitQuestion(promptText: string) {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    setHistory((prev) => [...prev, userTurn]);
    setQuestion('');
    setLoading(true);

    try {
      const reply = await api.askResqAi({
        incident_id: overview.incident.id,
        question: trimmed,
        language,
        mode,
      });
      setHistory((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: reply.answer,
          structured: reply,
        },
      ]);
    } catch (err) {
      setHistory((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: '',
          questionForRetry: trimmed,
          error: err instanceof Error ? err.message : 'Unable to reach RESQ AI.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    submitQuestion(question);
  }

  const prompts = language === 'ta' ? SAMPLE_PROMPTS_TA : SAMPLE_PROMPTS_EN;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-white">RESQ AI Emergency Assistant</h2>
          <p className="text-sm text-slate-400 mt-1">
            Grounded strictly in live SQLite detections, Shapely geospatial outputs, and 5-agent assessments. Refuses to fabricate missing facts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-lg border border-[#233352] bg-[#111A2E] p-1" role="group" aria-label="Language selection">
            <button
              type="button"
              onClick={() => setLanguage('en')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 ${
                language === 'en' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Languages className="w-3.5 h-3.5" aria-hidden="true" />
              <span>English</span>
            </button>
            <button
              type="button"
              onClick={() => setLanguage('ta')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                language === 'ta' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              தமிழ் (Tamil)
            </button>
          </div>

          <div>
            <label htmlFor="resq-mode" className="sr-only">
              Assistant task mode
            </label>
            <select
              id="resq-mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as typeof mode)}
              className="px-3 py-2 bg-[#111A2E] border border-[#233352] rounded-lg text-xs text-slate-200 min-h-[40px]"
            >
              <option value="chat">Situation Q&A</option>
              <option value="response_plan">Generate Response Plan</option>
              <option value="media_summary">Summarize Satellite & UAV Media</option>
              <option value="compare_assessments">Compare Sector Assessments</option>
            </select>
          </div>

          {history.length > 0 && (
            <button
              type="button"
              onClick={() => setHistory([])}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#111A2E] hover:bg-[#17233B] border border-[#233352] rounded-lg text-xs text-slate-300 min-h-[40px]"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {servicesStatus && !servicesStatus.gemini.configured && (
        <div role="status" className="p-4 bg-[#111A2E] border border-amber-700/60 rounded-xl text-xs text-amber-200">
          {servicesStatus.gemini.message} Live incident metrics below remain available deterministically.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Grounded Live Context Sidebar */}
        <aside className="lg:col-span-4 bg-[#111A2E] border border-[#233352] rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white">Live Grounded Context</h3>
          <div className="space-y-2 text-xs text-slate-300 font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-400">Incident</span>
              <span>{overview.incident.id}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Detections</span>
              <span>{overview.detections_summary.total} ({overview.detections_summary.severe} severe)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Accessible Facilities</span>
              <span>{overview.geospatial_summary.accessible_facilities}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Blocked Roads</span>
              <span>{overview.geospatial_summary.road_summary.blocked}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Priority Zones</span>
              <span>{overview.priority_zones.length}</span>
            </div>
          </div>

          <div className="pt-3 border-t border-[#233352] space-y-2">
            <p className="text-xs font-medium text-slate-400">Quick Grounded Prompts</p>
            <div className="space-y-2">
              {prompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => submitQuestion(p)}
                  disabled={loading}
                  className="w-full text-left px-3 py-2 bg-[#08101E] hover:bg-[#17233B] disabled:opacity-50 border border-[#233352] rounded-lg text-xs text-slate-200 transition-colors"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Main Chat & Structured Reasoning Workspace */}
        <section
          aria-label="RESQ AI Conversation"
          className="lg:col-span-8 bg-[#111A2E] border border-[#233352] rounded-xl flex flex-col min-h-[520px]"
        >
          <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[540px]">
            {history.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 space-y-3">
                <Bot className="w-8 h-8 text-blue-400" aria-hidden="true" />
                <h3 className="text-base font-semibold text-white">Ask RESQ AI About This Incident</h3>
                <p className="text-xs text-slate-400 max-w-md leading-relaxed">
                  Query critical sector rankings, damaged structures, accessible hospitals, resource recommendations, or switch to Tamil using the selector above.
                </p>
              </div>
            ) : (
              <>
                {history.map((turn) => (
                  <div
                    key={turn.id}
                    className={`p-4 rounded-xl border ${
                      turn.role === 'user'
                        ? 'bg-[#17233B] border-[#2C4066] ml-8'
                        : 'bg-[#08101E] border-[#233352] mr-4'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-400 mb-1.5">
                      {turn.role === 'user' ? 'Operator' : 'RESQ AI (Grounded Response)'}
                    </div>

                    {turn.error ? (
                      <div role="alert" className="space-y-2">
                        <p className="text-xs text-amber-300">{turn.error}</p>
                        {turn.questionForRetry && (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => submitQuestion(turn.questionForRetry!)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#17233B] hover:bg-[#1E2E4E] border border-[#233352] rounded-md text-xs text-slate-200"
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            <span>Retry</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                          {turn.text}
                        </p>

                        {turn.structured && turn.structured.critical_areas.length > 0 && (
                          <div className="pt-2 border-t border-[#233352] space-y-1.5">
                            <div className="text-xs font-semibold text-slate-300">Critical Areas Cited</div>
                            {turn.structured.critical_areas.map((ca, i) => (
                              <div key={i} className="text-xs text-slate-300 flex flex-wrap items-center gap-2">
                                <PriorityIndicator level={ca.priority_level} />
                                <span className="font-medium text-white">{ca.zone_name}:</span>
                                <span>{ca.reason}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {turn.structured && turn.structured.recommended_resources.length > 0 && (
                          <div className="pt-2 border-t border-[#233352] space-y-1.5">
                            <div className="text-xs font-semibold text-slate-300">
                              Resource Recommendations (Pending Human Approval)
                            </div>
                            {turn.structured.recommended_resources.map((rr, i) => (
                              <div key={i} className="text-xs text-slate-300">
                                <span className="font-mono text-white">{rr.quantity}×</span> {rr.resource_name} →{' '}
                                <span className="text-blue-300">{rr.target_zone}</span> — {rr.rationale}
                              </div>
                            ))}
                          </div>
                        )}

                        {turn.structured && turn.structured.missing_data_notices.length > 0 && (
                          <div className="pt-2 border-t border-[#233352] space-y-1">
                            <div className="text-xs font-semibold text-amber-400">Data Gaps Identified</div>
                            <ul className="list-disc pl-4 text-xs text-amber-200 space-y-0.5">
                              {turn.structured.missing_data_notices.map((n, i) => (
                                <li key={i}>{n}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {turn.structured && turn.structured.citations.length > 0 && (
                          <div className="text-[11px] text-slate-400 font-mono">
                            Sources: {turn.structured.citations.join(' · ')}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {loading && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="p-4 rounded-xl border bg-[#08101E] border-[#233352] mr-4 flex items-center gap-2.5 text-xs text-slate-300"
                  >
                    <Loader2 className="w-4 h-4 animate-spin text-blue-400" aria-hidden="true" />
                    <span>Analyzing live incident context and grounding response...</span>
                  </div>
                )}
              </>
            )}
            <div ref={scrollEndRef} />
          </div>

          <form onSubmit={handleSubmit} className="p-4 border-t border-[#233352] flex gap-3">
            <label htmlFor="resq-chat-input" className="sr-only">
              Ask RESQ AI a question
            </label>
            <input
              id="resq-chat-input"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                language === 'ta'
                  ? 'பேரிடர் நிலை குறித்து தமிழில் அல்லது ஆங்கிலத்தில் கேட்கவும்...'
                  : 'Ask about critical zones, damage, hospitals, or response plans...'
              }
              className="flex-1 px-3.5 py-2.5 bg-[#08101E] border border-[#233352] rounded-lg text-sm text-white min-h-[44px]"
            />
            <button
              type="submit"
              disabled={loading || !question.trim()}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold rounded-lg min-h-[44px] whitespace-nowrap"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span>{loading ? 'Thinking...' : 'Ask RESQ AI'}</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
