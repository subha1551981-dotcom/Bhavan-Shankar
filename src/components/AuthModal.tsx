import { FormEvent, useEffect, useState } from 'react';
import { ShieldCheck, KeyRound, X } from 'lucide-react';
import { api, setAuthToken } from '../api/client';
import type { AuthStatus, AuthUser } from '../types';

interface AuthModalProps {
  open: boolean;
  authStatus: AuthStatus | null;
  onClose: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthModal({ open, authStatus, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'bootstrap'>(
    authStatus?.bootstrap_required ? 'bootstrap' : 'login'
  );
  const [username, setUsername] = useState(authStatus?.bootstrap_required ? 'commander' : '');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (open) {
      const needsBootstrap = Boolean(authStatus?.bootstrap_required);
      setMode(needsBootstrap ? 'bootstrap' : 'login');
      setUsername((prev) => (needsBootstrap ? prev || 'commander' : prev));
      setPasscode('');
      setError(null);
    }
  }, [open, authStatus?.bootstrap_required]);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'bootstrap'
          ? await api.bootstrapAdmin(username, passcode)
          : await api.login(username, passcode);
      setAuthToken(res.access_token);
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoRole(role: 'analyst' | 'responder' | 'viewer') {
    setError(null);
    setLoading(true);
    try {
      const res = await api.demoSession(role);
      setAuthToken(res.access_token);
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md bg-[#111A2E] border border-[#233352] rounded-xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-blue-400 text-xs font-semibold">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              <span>Role-Based Access Control</span>
            </div>
            <h2 id="auth-modal-title" className="text-xl font-semibold text-white">
              {mode === 'bootstrap' ? 'Initialize Incident Commander' : 'Operator Sign In'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-[#17233B] min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {authStatus?.bootstrap_required && (
          <div className="flex gap-2 border-b border-[#233352] pb-3">
            <button
              type="button"
              onClick={() => setMode('bootstrap')}
              className={`px-3 py-2 text-xs font-medium rounded-lg ${
                mode === 'bootstrap'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-[#17233B]'
              }`}
            >
              Claim Commander Setup
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`px-3 py-2 text-xs font-medium rounded-lg ${
                mode === 'login'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-[#17233B]'
              }`}
            >
              Existing Operator Login
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="auth-username" className="block text-xs font-medium text-slate-300 mb-1.5">
              Operator Username
            </label>
            <input
              id="auth-username"
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. commander"
              className="w-full px-3 py-2.5 bg-[#08101E] border border-[#233352] rounded-lg text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="auth-passcode" className="block text-xs font-medium text-slate-300 mb-1.5">
              {mode === 'bootstrap' ? 'Set Commander Passcode (min 8 chars)' : 'Passcode'}
            </label>
            <input
              id="auth-passcode"
              type="password"
              required
              minLength={mode === 'bootstrap' ? 8 : 1}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter secure passcode"
              className="w-full px-3 py-2.5 bg-[#08101E] border border-[#233352] rounded-lg text-sm text-white"
            />
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-400 bg-red-950/40 border border-red-900/60 rounded-lg p-2.5">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 min-h-[44px]"
          >
            <KeyRound className="w-4 h-4" aria-hidden="true" />
            <span>{loading ? 'Verifying...' : mode === 'bootstrap' ? 'Create Commander Account' : 'Sign In'}</span>
          </button>
        </form>

        <div className="pt-3 border-t border-[#233352] space-y-2.5">
          <p className="text-xs text-slate-400">
            Quick Demo Evaluation Roles (non-commander permissions):
          </p>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => handleDemoRole('analyst')}
              disabled={loading}
              className="py-2 px-2.5 text-xs font-medium bg-[#17233B] hover:bg-[#1E2E4E] text-slate-200 border border-[#233352] rounded-lg min-h-[40px]"
            >
              Analyst Demo
            </button>
            <button
              type="button"
              onClick={() => handleDemoRole('responder')}
              disabled={loading}
              className="py-2 px-2.5 text-xs font-medium bg-[#17233B] hover:bg-[#1E2E4E] text-slate-200 border border-[#233352] rounded-lg min-h-[40px]"
            >
              Responder Demo
            </button>
            <button
              type="button"
              onClick={() => handleDemoRole('viewer')}
              disabled={loading}
              className="py-2 px-2.5 text-xs font-medium bg-[#17233B] hover:bg-[#1E2E4E] text-slate-200 border border-[#233352] rounded-lg min-h-[40px]"
            >
              Viewer Demo
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
