import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { LogIn, LogOut } from 'lucide-react';
import { auth, googleProvider } from './firebase';
import { DashboardView } from './components/DashboardView';
import { PlaybookView } from './components/PlaybookView';
import type { DashboardData, MarketFilter, QuarterFilter } from './types/dashboard';

type ActiveTab = 'dashboard' | 'playbook';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [quarter, setQuarter] = useState<QuarterFilter>('All');
  const [market, setMarket] = useState<MarketFilter>('All');
  const [country, setCountry] = useState<string>('All');

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/assets/aistudio/dashboard_data_b5ef7278.json', { credentials: 'same-origin' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<DashboardData>;
      })
      .then((json) => {
        if (active) {
          setData(json);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load retail analytics dataset');
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOut(auth);
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-6 py-3.5 flex items-center justify-between gap-6">
          <a
            href="#dashboard"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('dashboard');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            RetailPulse BI
          </a>

          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600" aria-label="Workspace Sections">
            {(
              [
                ['dashboard', 'Interactive Dashboard'],
                ['playbook', 'AI Strategic Playbook'],
              ] as [ActiveTab, string][]
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                  activeTab === tab
                    ? 'text-slate-900 border-slate-900 font-semibold'
                    : 'text-slate-600 border-transparent hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {!authReady ? (
              <div className="h-8 w-28 bg-slate-100 rounded-lg animate-pulse" />
            ) : user ? (
              <div className="flex items-center gap-3">
                <span className="hidden sm:inline text-xs font-medium text-slate-600 truncate max-w-[190px]">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={handleGoogleSignIn}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                {authBusy ? 'Signing in...' : 'Sign in with Google'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-6">
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
              {activeTab === 'dashboard'
                ? 'E-Commerce Sales & Retention Dashboard'
                : 'AI Strategic Growth Playbook'}
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              <span>Period: Dec 01, 2010 – Dec 09, 2011</span>
              <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
              <span>524,878 Valid Commercial Rows</span>
              <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
              <span>38 Countries</span>
              <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
              <span>3,922 SKUs</span>
            </p>
          </div>
          {authError && <p className="text-xs text-red-700 font-medium">{authError}</p>}
        </div>

        {loading && (
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
            ))}
          </div>
        )}

        {error && (
          <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700">
            Unable to load dataset: {error}
          </div>
        )}

        {!loading && !error && data && (
          <>
            {activeTab === 'dashboard' && (
              <DashboardView
                data={data}
                quarter={quarter}
                setQuarter={setQuarter}
                market={market}
                setMarket={setMarket}
                country={country}
                setCountry={setCountry}
                onAnalyzeWithAi={() => setActiveTab('playbook')}
              />
            )}
            {activeTab === 'playbook' && (
              <PlaybookView
                data={data}
                user={user}
                authReady={authReady}
                authBusy={authBusy}
                onSignIn={handleGoogleSignIn}
                quarter={quarter}
                setQuarter={setQuarter}
                market={market}
                setMarket={setMarket}
                country={country}
                setCountry={setCountry}
                onOpenDashboard={() => setActiveTab('dashboard')}
              />
            )}
          </>
        )}
      </main>

      <footer className="max-w-[1440px] w-full mx-auto px-6 py-5 border-t border-slate-200 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-3">
        <span>RetailPulse BI · E-Commerce Sales &amp; Retention Analytics</span>
        <span>Annual Commercial Dataset · Dec 2010 – Dec 2011</span>
      </footer>
    </div>
  );
}
