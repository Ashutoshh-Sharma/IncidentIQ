import { Component } from 'react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import DashboardPage from './pages/DashboardPage';
import IncidentDetailPage from './pages/IncidentDetailPage';
import EventsPage from './pages/EventsPage';
import SimulatorPage from './pages/SimulatorPage';

class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-canvas p-6 text-ink">
          <div className="max-w-md rounded-lg border border-red-200 bg-surface p-6 text-center shadow-xs">
            <h1 className="text-base font-semibold text-ink">Something went wrong</h1>
            <p className="mt-2 text-sm text-inkMuted">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accentHover"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function NotFoundPage() {
  return (
    <div className="rounded-lg border border-borderSubtle bg-surface p-10 text-center shadow-xs">
      <h1 className="text-lg font-semibold text-ink">Page not found</h1>
      <p className="mt-1.5 text-sm text-inkMuted">The requested route does not exist in IncidentIQ.</p>
      <Link
        to="/"
        className="mt-4 inline-block rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accentHover"
      >
        Return to Overview
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<DashboardPage mode="overview" />} />
            <Route path="/incidents" element={<DashboardPage mode="incidents" />} />
            <Route path="/incidents/:id" element={<IncidentDetailPage />} />
            <Route path="/events" element={<EventsPage />} />
            <Route path="/simulator" element={<SimulatorPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AppErrorBoundary>
  );
}
