import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  AlertOctagon,
  FlaskConical,
  LayoutGrid,
  ListFilter,
  Menu,
  X
} from 'lucide-react';
import { api } from '../api/client';
import { EnvironmentBadge } from './Badges';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutGrid, end: true },
  { to: '/incidents', label: 'Incidents', icon: AlertOctagon, matchPrefix: '/incidents' },
  { to: '/events', label: 'Events', icon: ListFilter, matchPrefix: '/events' },
  { to: '/simulator', label: 'Simulator', icon: FlaskConical, matchPrefix: '/simulator' }
];

export default function Layout() {
  const location = useLocation();
  const [health, setHealth] = useState({ status: 'checking', db: 'checking' });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [envContext, setEnvContext] = useState('');

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === 'Escape' && mobileNavOpen) {
        setMobileNavOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileNavOpen]);

  useEffect(() => {
    let active = true;
    async function checkHealth() {
      try {
        const res = await api.getHealth();
        if (active) setHealth(res);
      } catch {
        if (active) setHealth({ ok: false, status: 'offline', db: 'unreachable' });
      }
    }
    checkHealth();
    const timer = setInterval(checkHealth, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const apiIndicator =
    health.status === 'ok'
      ? { dot: 'bg-emerald-600', label: 'reachable (ok)' }
      : health.status === 'degraded'
      ? { dot: 'bg-amber-500', label: 'reachable (degraded)' }
      : health.status === 'checking'
      ? { dot: 'bg-slate-400', label: 'checking' }
      : { dot: 'bg-red-600', label: 'unreachable' };

  const dbIndicator =
    health.db === 'connected'
      ? { dot: 'bg-emerald-600', label: 'connected' }
      : health.db === 'checking'
      ? { dot: 'bg-slate-400', label: 'checking' }
      : health.db === 'connecting' || health.db === 'disconnecting'
      ? { dot: 'bg-amber-500', label: health.db }
      : { dot: 'bg-red-600', label: health.db || 'unreachable' };

  function isNavActive(item) {
    if (item.end) return location.pathname === item.to;
    if (item.matchPrefix) {
      return (
        location.pathname === item.to ||
        location.pathname.startsWith(`${item.matchPrefix}/`) ||
        location.pathname === item.matchPrefix
      );
    }
    return location.pathname === item.to;
  }

  return (
    <div className="min-h-screen bg-canvas text-ink lg:flex">
      <a
        href="#main-content"
        className="skip-link rounded-md bg-accent px-3 py-2 text-sm font-medium text-white shadow-sm focus:fixed focus:left-4 focus:top-4 focus:z-50"
      >
        Skip to main content
      </a>

      {/* Mobile Top Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-borderSubtle bg-surface px-4 py-3 lg:hidden">
        <Link to="/" className="flex items-center gap-2.5 text-ink">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-borderStrong bg-panel font-mono text-xs font-bold tracking-tight text-ink"
          >
            IQ
          </span>
          <span className="text-sm font-semibold tracking-tight">IncidentIQ</span>
        </Link>

        <div className="flex items-center gap-2">
          {envContext && <EnvironmentBadge environment={envContext} />}
          <div
            className="inline-flex items-center gap-2 rounded-full border border-borderSubtle bg-panel px-2.5 py-0.5 font-mono text-[11px] text-inkMuted"
            title={`API: ${apiIndicator.label} | Database: ${dbIndicator.label}`}
          >
            <span className="inline-flex items-center gap-1">
              <span className={`h-1.5 w-1.5 rounded-full ${apiIndicator.dot}`} aria-hidden="true" />
              <span>API</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className={`h-1.5 w-1.5 rounded-full ${dbIndicator.dot}`} aria-hidden="true" />
              <span>DB</span>
            </span>
          </div>
          <button
            type="button"
            aria-expanded={mobileNavOpen}
            aria-controls="primary-navigation"
            aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMobileNavOpen((prev) => !prev)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-borderSubtle bg-surface text-ink hover:bg-panel"
          >
            {mobileNavOpen ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Left Sidebar (Desktop static, Mobile expandable drawer) */}
      <aside
        className={`border-b border-borderSubtle bg-panel lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-60 lg:shrink-0 lg:flex-col lg:justify-between lg:border-b-0 lg:border-r ${
          mobileNavOpen ? 'block' : 'hidden lg:flex'
        }`}
      >
        <div className="p-4">
          <Link
            to="/"
            className="hidden items-center gap-2.5 rounded-md px-1.5 py-1 text-ink lg:flex"
          >
            <span
              aria-hidden="true"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-borderStrong bg-surface font-mono text-xs font-bold tracking-tight text-ink shadow-xs"
            >
              IQ
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold leading-tight tracking-tight text-ink">
                IncidentIQ
              </div>
              <div className="text-[11px] text-inkSubtle">Incident Operations</div>
            </div>
          </Link>

          <nav id="primary-navigation" aria-label="Primary" className="mt-1 space-y-1 lg:mt-6">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex min-h-[36px] items-center gap-2.5 rounded-md border px-2.5 py-1.5 text-sm transition-colors ${
                    active
                      ? 'border-borderSubtle bg-surface font-semibold text-ink shadow-xs'
                      : 'border-transparent text-inkMuted hover:bg-surface/60 hover:text-ink'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1.5 left-0 top-1.5 w-0.5 rounded-r bg-accent"
                    />
                  )}
                  <Icon
                    className={`h-4 w-4 shrink-0 ${active ? 'text-accent' : 'text-inkSubtle'}`}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer: Environment context + Separate API & DB indicators */}
        <div className="space-y-2 border-t border-borderSubtle px-4 py-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-inkSubtle">Environment</span>
            {envContext ? (
              <EnvironmentBadge environment={envContext} />
            ) : (
              <span className="font-mono text-[11px] text-inkMuted">all</span>
            )}
          </div>
          <div
            className="flex items-center justify-between gap-2"
            title="Express HTTP health endpoint (/api/health)"
          >
            <span className="text-inkSubtle">API</span>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-inkMuted">
              <span className={`h-1.5 w-1.5 rounded-full ${apiIndicator.dot}`} aria-hidden="true" />
              {apiIndicator.label}
            </span>
          </div>
          <div
            className="flex items-center justify-between gap-2"
            title="MongoDB connection state from /api/health"
          >
            <span className="text-inkSubtle">Database</span>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-inkMuted">
              <span className={`h-1.5 w-1.5 rounded-full ${dbIndicator.dot}`} aria-hidden="true" />
              {dbIndicator.label}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="min-w-0 flex-1">
        <main id="main-content" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
          <Outlet context={{ setEnvContext }} />
        </main>
      </div>
    </div>
  );
}
