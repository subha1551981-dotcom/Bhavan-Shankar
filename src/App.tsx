import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  FileBarChart2,
  FlaskConical,
  LayoutDashboard,
  Map as MapIcon,
  Menu,
  Network,
  Satellite,
  Shield,
  Truck,
  X,
} from 'lucide-react';
import { api, setAuthToken } from './api/client';
import { AgentWorkspaceView } from './components/AgentWorkspaceView';
import { AuthModal } from './components/AuthModal';
import { CommandCentreView } from './components/CommandCentreView';
import { DetectionsView } from './components/DetectionsView';
import { DisasterMap } from './components/DisasterMap';
import { ReportsBenchmarksView } from './components/ReportsBenchmarksView';
import { RescueOpsView } from './components/RescueOpsView';
import { ResqAiView } from './components/ResqAiView';
import { SatelliteUavView } from './components/SatelliteUavView';
import { SimulatorView } from './components/SimulatorView';
import type {
  ActiveTab,
  AuthStatus,
  AuthUser,
  ExternalServicesStatus,
  Incident,
  IncidentOverview,
} from './types';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; Icon: typeof LayoutDashboard }> = [
  { id: 'command', label: 'Command Centre', Icon: LayoutDashboard },
  { id: 'map', label: 'Disaster Map', Icon: MapIcon },
  { id: 'intake', label: 'Satellite & UAV', Icon: Satellite },
  { id: 'detections', label: 'AI Detections', Icon: Activity },
  { id: 'agents', label: 'Agentic AI', Icon: Network },
  { id: 'resqai', label: 'RESQ AI Assistant', Icon: Bot },
  { id: 'operations', label: 'Rescue Operations', Icon: Truck },
  { id: 'simulator', label: 'Simulator', Icon: FlaskConical },
  { id: 'reports', label: 'Reports & Exports', Icon: FileBarChart2 },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('command');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string>('inc-chennai-flood-demo');
  const [overview, setOverview] = useState<IncidentOverview | null>(null);
  const [servicesStatus, setServicesStatus] = useState<ExternalServicesStatus | null>(null);
  const [backendHealth, setBackendHealth] = useState<{
    device: string;
    cv_model: string;
    memory_rss_mb: number;
  } | null>(null);

  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadWorkspace = useCallback(async (incidentId: string) => {
    setError(null);
    try {
      const [incList, ov, svc, aStatus, healthRes] = await Promise.all([
        api.listIncidents(),
        api.getIncidentOverview(incidentId),
        api.getServicesStatus(),
        api.getAuthStatus(),
        fetch('/api/v1/health').then((r) => (r.ok ? r.json() : null)),
      ]);
      setIncidents(incList);
      setOverview(ov);
      setServicesStatus(svc);
      setAuthStatus(aStatus);
      if (healthRes) setBackendHealth(healthRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load operational workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspace(selectedIncidentId);
  }, [selectedIncidentId, loadWorkspace]);

  const handleRefresh = useCallback(async () => {
    await loadWorkspace(selectedIncidentId);
  }, [selectedIncidentId, loadWorkspace]);

  function handleSignOut() {
    setAuthToken(null);
    setCurrentUser(null);
  }

  return (
    <div className="min-h-screen bg-[#08101E] text-slate-100 flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:bg-blue-600 focus:text-white focus:rounded-lg"
      >
        Skip to main content
      </a>

      {/* 3-Zone Top Navigation Bar */}
      <header className="h-16 px-4 lg:px-6 border-b border-[#233352] bg-[#0D1526] flex items-center justify-between gap-8 sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileNavOpen((v) => !v)}
            aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileNavOpen}
            className="lg:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-[#17233B] min-h-[44px] min-w-[44px] flex items-center justify-center"
          >
            {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          <a
            href="#command"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('command');
            }}
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            RESQVISION AI
          </a>
        </div>

        <nav
          aria-label="Primary quick navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300"
        >
          <button
            type="button"
            onClick={() => setActiveTab('command')}
            className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
              activeTab === 'command' ? 'text-white underline underline-offset-4' : ''
            }`}
          >
            Command
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
              activeTab === 'map' ? 'text-white underline underline-offset-4' : ''
            }`}
          >
            Map
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('intake')}
            className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
              activeTab === 'intake' ? 'text-white underline underline-offset-4' : ''
            }`}
          >
            UAV Intake
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('resqai')}
            className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
              activeTab === 'resqai' ? 'text-white underline underline-offset-4' : ''
            }`}
          >
            RESQ AI
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('operations')}
            className={`whitespace-nowrap shrink-0 hover:text-white transition-colors ${
              activeTab === 'operations' ? 'text-white underline underline-offset-4' : ''
            }`}
          >
            Operations
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {currentUser ? (
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#17233B] hover:bg-[#1E2E4E] border border-[#233352] rounded-lg text-xs font-medium text-slate-100 whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <Shield className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>
                {currentUser.display_name} · Sign Out
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded-lg text-xs font-semibold text-white whitespace-nowrap shrink-0 min-h-[40px]"
            >
              Operator Sign In
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 flex relative">
        {/* Sidebar Navigation */}
        <aside
          aria-label="Workspace modules"
          className={`${
            mobileNavOpen ? 'fixed inset-y-16 left-0 z-40 block' : 'hidden'
          } lg:block w-64 shrink-0 bg-[#0D1526] border-r border-[#233352] p-4 space-y-6`}
        >
          <div>
            <label htmlFor="incident-select" className="block text-xs font-medium text-slate-400 mb-1.5">
              Active Incident
            </label>
            <select
              id="incident-select"
              value={selectedIncidentId}
              onChange={(e) => setSelectedIncidentId(e.target.value)}
              className="w-full px-3 py-2 bg-[#111A2E] border border-[#233352] rounded-lg text-xs text-white min-h-[40px]"
            >
              {incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  {inc.title}
                </option>
              ))}
            </select>
          </div>

          <nav aria-label="All workspaces" className="space-y-1">
            {NAV_ITEMS.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setActiveTab(id);
                    setMobileNavOpen(false);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors min-h-[44px] ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-300 hover:text-white hover:bg-[#17233B]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Content Viewport */}
        <main id="main-content" className="flex-1 p-4 md:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {loading ? (
            <div className="space-y-4" role="status" aria-label="Loading disaster assessment data">
              <div className="h-8 w-72 bg-[#111A2E] rounded-lg animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-24 bg-[#111A2E] border border-[#233352] rounded-xl animate-pulse" />
                ))}
              </div>
              <div className="h-96 bg-[#111A2E] border border-[#233352] rounded-xl animate-pulse" />
            </div>
          ) : error ? (
            <div role="alert" className="p-6 bg-red-950/30 border border-red-900/60 rounded-xl space-y-3">
              <h2 className="text-lg font-semibold text-red-300">Unable to load operational data</h2>
              <p className="text-sm text-red-200">{error}</p>
              <button
                type="button"
                onClick={handleRefresh}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg min-h-[40px]"
              >
                Retry Connection
              </button>
            </div>
          ) : overview ? (
            <>
              {activeTab === 'command' && (
                <CommandCentreView
                  overview={overview}
                  servicesStatus={servicesStatus}
                  onNavigate={setActiveTab}
                />
              )}
              {activeTab === 'map' && (
                <div className="space-y-4">
                  <div>
                    <h2 className="text-2xl font-semibold text-white">Disaster Geospatial Map</h2>
                    <p className="text-sm text-slate-400 mt-1">
                      Inspect georeferenced damage detections, flooded regions, hospital and shelter status, road blockages, and dispatch routes.
                    </p>
                  </div>
                  <DisasterMap overview={overview} servicesStatus={servicesStatus} heightClass="h-[620px]" />
                </div>
              )}
              {activeTab === 'intake' && (
                <SatelliteUavView
                  overview={overview}
                  currentUser={currentUser}
                  onRefresh={handleRefresh}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {activeTab === 'detections' && (
                <DetectionsView overview={overview} onRefresh={handleRefresh} />
              )}
              {activeTab === 'agents' && (
                <AgentWorkspaceView
                  overview={overview}
                  currentUser={currentUser}
                  servicesStatus={servicesStatus}
                  onRefresh={handleRefresh}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {activeTab === 'resqai' && (
                <ResqAiView overview={overview} servicesStatus={servicesStatus} />
              )}
              {activeTab === 'operations' && (
                <RescueOpsView
                  overview={overview}
                  currentUser={currentUser}
                  onRefresh={handleRefresh}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {activeTab === 'simulator' && <SimulatorView overview={overview} />}
              {activeTab === 'reports' && (
                <ReportsBenchmarksView
                  overview={overview}
                  servicesStatus={servicesStatus}
                  backendHealth={backendHealth}
                />
              )}
            </>
          ) : null}
        </main>
      </div>

      <AuthModal
        open={authModalOpen}
        authStatus={authStatus}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(user) => setCurrentUser(user)}
      />
    </div>
  );
}
