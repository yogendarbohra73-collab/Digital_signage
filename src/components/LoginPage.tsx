import React, { useState } from 'react';
import { Eye, EyeOff, Lock, Monitor, ShieldCheck, Tv } from 'lucide-react';
import { api, ApiError } from '../utils/api';
import type { AuthUser } from '../types/signage';

interface LoginPageProps {
  initialized: boolean;
  envConfigured: boolean;
  onAuthenticated: (token: string, user: AuthUser) => void;
  onOpenTvMode: () => void;
}

export function LoginPage({
  initialized,
  envConfigured,
  onAuthenticated,
  onOpenTvMode,
}: LoginPageProps) {
  const isSetup = !initialized && !envConfigured;

  const [userId, setUserId] = useState(isSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState('Display Administrator');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmedId = userId.trim();
    if (!trimmedId) {
      setError('Please enter your User ID.');
      return;
    }
    if (!password) {
      setError('Please enter your Password.');
      return;
    }

    if (isSetup) {
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (isSetup) {
        const res = await api.setupAdmin({
          userId: trimmedId,
          displayName: displayName.trim() || trimmedId,
          password,
        });
        onAuthenticated(res.token, res.user);
      } else {
        const res = await api.login({ userId: trimmedId, password });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach the server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Visual Stage Preview Panel */}
      <div className="relative lg:w-[54%] bg-slate-950 text-white flex flex-col justify-between p-8 lg:p-14 overflow-hidden min-h-[260px] lg:min-h-screen">
        <img
          src="/src/assets/images/signage_arch_lobby_1797048040331.jpg"
          alt="Modern architectural atrium featuring digital signage presentation"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/65 to-slate-950/35" />

        <div className="relative z-10 flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-white/10 backdrop-blur-sm border border-white/15 flex items-center justify-center">
            <Monitor className="w-5 h-5 text-white" aria-hidden="true" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-white">
            ScreenCraft
          </span>
        </div>

        <div className="relative z-10 max-w-xl mt-12 lg:mt-0 space-y-5">
          <h1 className="font-display text-3xl lg:text-5xl font-bold tracking-tight text-white leading-[1.12] [text-wrap:balance]">
            Multi-section display and digital signage control.
          </h1>
          <p className="text-slate-200 text-base lg:text-lg leading-relaxed max-w-lg">
            Orchestrate independent image, video, and announcement zones across lobby monitors and 4K displays, schedule time-of-day playlists, and publish remote advertisements with instant synchronization.
          </p>

          <div className="pt-4 border-t border-white/15 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-300">
            <span>3-Zone Layouts</span>
            <span aria-hidden="true">·</span>
            <span>Continuous TV Playback</span>
            <span aria-hidden="true">·</span>
            <span>Offline Cache</span>
            <span aria-hidden="true">·</span>
            <span>Remote Ads</span>
          </div>
        </div>
      </div>

      {/* Right Authentication Form Panel */}
      <div className="flex-1 flex flex-col justify-center items-center px-6 py-10 lg:px-14 bg-white">
        <div className="w-full max-w-md space-y-8">
          <div className="space-y-2">
            <p className="text-xs font-medium text-blue-600 tracking-wide">
              {isSetup ? 'Initial Workspace Setup' : 'Protected Management Console'}
            </p>
            <h2 className="font-display text-2xl lg:text-3xl font-bold tracking-tight text-slate-900">
              {isSetup ? 'Create administrator account' : 'Sign in to ScreenCraft'}
            </h2>
            <p className="text-sm text-slate-500 leading-relaxed">
              {isSetup
                ? 'Set your administrator User ID and password to secure the signage studio. This one-time setup locks automatically once claimed.'
                : 'Enter your administrator User ID and password to manage display layouts, playlists, and connected TV screens.'}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            <div>
              <label
                htmlFor="login-user-id"
                className="block text-sm font-medium text-slate-700 mb-1.5"
              >
                User ID
              </label>
              <input
                id="login-user-id"
                name="userId"
                type="text"
                autoComplete="username"
                required
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="e.g. admin"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="setup-display-name"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Administrator Name
                </label>
                <input
                  id="setup-display-name"
                  name="displayName"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Display Administrator"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="login-password"
                className="block text-sm font-medium text-slate-700 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isSetup ? 'Minimum 8 characters' : 'Enter your password'}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 rounded-md focus-visible:outline-2 focus-visible:outline-blue-600"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="setup-confirm-password"
                  className="block text-sm font-medium text-slate-700 mb-1.5"
                >
                  Confirm Password
                </label>
                <input
                  id="setup-confirm-password"
                  name="confirmPassword"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isSetup ? (
                <>
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? 'Creating Account...' : 'Create Account & Login'}</span>
                </>
              ) : (
                <>
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  <span>{submitting ? 'Signing In...' : 'Login'}</span>
                </>
              )}
            </button>
          </form>

          <div className="pt-6 border-t border-slate-200 flex items-center justify-between gap-4">
            <div className="text-xs text-slate-500">
              Setting up a lobby monitor or wall TV?
            </div>
            <button
              type="button"
              onClick={onOpenTvMode}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 hover:text-blue-600 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Tv className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Open TV Display Mode</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
