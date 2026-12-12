import React, { useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { LoginPage } from './components/LoginPage';
import { TvDisplayView } from './components/TvDisplayView';
import type { AuthUser } from './types/signage';
import { api } from './utils/api';

type AppRoute = {
  view: 'admin' | 'tv';
  pairingCode: string | null;
};

function parseRouteFromLocation(): AppRoute {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  if (path.startsWith('/tv')) {
    return { view: 'tv', pairingCode: params.get('code') };
  }
  return { view: 'admin', pairingCode: null };
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => parseRouteFromLocation());
  const [authStatus, setAuthStatus] = useState<{
    checked: boolean;
    initialized: boolean;
    envConfigured: boolean;
  }>({ checked: false, initialized: true, envConfigured: false });

  // Admin session token held strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    const onPopState = () => setRoute(parseRouteFromLocation());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (route.view !== 'admin') return;
    let active = true;
    api
      .getAuthStatus()
      .then((res) => {
        if (active) {
          setAuthStatus({
            checked: true,
            initialized: res.initialized,
            envConfigured: res.envConfigured,
          });
        }
      })
      .catch(() => {
        if (active) {
          setAuthStatus({ checked: true, initialized: true, envConfigured: false });
        }
      });
    return () => {
      active = false;
    };
  }, [route.view, token]);

  function navigateTo(nextPath: string) {
    window.history.pushState({}, '', nextPath);
    setRoute(parseRouteFromLocation());
  }

  async function handleLogout() {
    if (token) {
      await api.logout(token).catch(() => {});
    }
    setToken(null);
    setUser(null);
  }

  if (route.view === 'tv') {
    return (
      <TvDisplayView
        initialCode={route.pairingCode}
        onExitToAdmin={() => navigateTo('/')}
      />
    );
  }

  if (!authStatus.checked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        Initializing ScreenCraft...
      </div>
    );
  }

  if (!token || !user) {
    return (
      <LoginPage
        initialized={authStatus.initialized}
        envConfigured={authStatus.envConfigured}
        onAuthenticated={(newToken, authUser) => {
          setToken(newToken);
          setUser(authUser);
          setAuthStatus((prev) => ({ ...prev, initialized: true }));
        }}
        onOpenTvMode={() => navigateTo('/tv')}
      />
    );
  }

  return (
    <AdminDashboard
      token={token}
      user={user}
      onUserUpdated={(updatedUser) => setUser(updatedUser)}
      onLogout={handleLogout}
      onLaunchTv={(pairingCode) => navigateTo(`/tv?code=${encodeURIComponent(pairingCode)}`)}
    />
  );
}
