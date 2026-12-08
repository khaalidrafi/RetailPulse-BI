import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Sparkles, RefreshCw, AlertCircle, ShieldCheck, ArrowRight, RotateCcw } from 'lucide-react';
import type {
  AiRecommendationsResponse,
  DashboardData,
  FocusFilter,
  MarketFilter,
  QuarterFilter,
} from '../types/dashboard';

interface PlaybookViewProps {
  data: DashboardData;
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  onSignIn: () => Promise<void>;
  quarter: QuarterFilter;
  setQuarter: (q: QuarterFilter) => void;
  market: MarketFilter;
  setMarket: (m: MarketFilter) => void;
  country: string;
  setCountry: (c: string) => void;
  onOpenDashboard: () => void;
}

const FOCUS_OPTIONS: { value: FocusFilter; label: string; hint: string }[] = [
  {
    value: 'balanced',
    label: 'Balanced Executive Brief',
    hint: 'Merchandising, inventory depth, retention, timing, and geographic expansion',
  },
  {
    value: 'inventory',
    label: 'Inventory & SKU Bundling',
    hint: 'Stock depth, spike protection, and high-pick low-price bundling',
  },
  {
    value: 'retention',
    label: 'Retention & VIP Protection',
    hint: 'Repeat buyer share, Guest checkout conversion, and high-value accounts',
  },
  {
    value: 'international',
    label: 'International Market Growth',
    hint: 'Ex-UK wholesale hubs, AOV expansion, and regional account focus',
  },
];

const fmtGBP = (n: number) =>
  '£' + n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-GB');

export const PlaybookView: React.FC<PlaybookViewProps> = ({
  data,
  user,
  authReady,
  authBusy,
  onSignIn,
  quarter,
  setQuarter,
  market,
  setMarket,
  country,
  setCountry,
  onOpenDashboard,
}) => {
  const [focus, setFocus] = useState<FocusFilter>('balanced');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cache, setCache] = useState<Record<string, AiRecommendationsResponse>>({});
  const autoTriggeredKeyRef = useRef<string | null>(null);

  const sortedCountries = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const s of data.slices) {
      totals[s.Country] = (totals[s.Country] || 0) + s.revenue;
    }
    return Object.entries(totals)
      .sort((a, b) => b[1] - a[1])
      .map(([name, rev]) => ({ name, rev }));
  }, [data.slices]);

  const activeMetrics = useMemo(() => {
    const filtered = data.slices.filter((s) => {
      if (quarter !== 'All' && s.Quarter !== quarter) return false;
      if (country !== 'All') return s.Country === country;
      if (market === 'United Kingdom') return s.Country === 'United Kingdom';
      if (market === 'International') return s.Country !== 'United Kingdom';
      return true;
    });

    const isUnfiltered = quarter === 'All' && market === 'All' && country === 'All';
    let revenue = 0;
    let orders = 0;
    let repeatRev = 0;
    for (const s of filtered) {
      revenue += s.revenue;
      orders += s.orders;
      if (s.BuyerType === 'Repeat') repeatRev += s.revenue;
    }

    const displaySales = isUnfiltered ? data.overall.net_sales : revenue;
    const displayOrders = isUnfiltered ? data.overall.unique_orders : orders;
    const displayAov = isUnfiltered ? data.overall.aov : orders > 0 ? revenue / orders : 0;
    const repeatShare = revenue > 0 ? (repeatRev / revenue) * 100 : 0;

    return { displaySales, displayOrders, displayAov, repeatShare };
  }, [data, quarter, market, country]);

  const scopeKey = `${quarter}|${market}|${country}|${focus}`;
  const activeBrief = cache[scopeKey] ?? null;

  const generateRecommendations = useCallback(
    async (forceRefresh = false) => {
      if (!user) return;
      if (!forceRefresh && cache[scopeKey]) return;

      setLoading(true);
      setError(null);
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/recommendations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ quarter, market, country, focus }),
        });

        const payload = (await res.json()) as Partial<AiRecommendationsResponse> & { error?: string };
        if (!res.ok) {
          throw new Error(payload.error || `Request failed (${res.status})`);
        }
        if (!Array.isArray(payload.recommendations)) {
          throw new Error('Invalid recommendation response received from server.');
        }

        setCache((prev) => ({
          ...prev,
          [scopeKey]: payload as AiRecommendationsResponse,
        }));
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Unable to generate AI recommendations.');
      } finally {
        setLoading(false);
      }
    },
    [user, cache, scopeKey, quarter, market, country, focus],
  );

  useEffect(() => {
    if (!authReady || !user) return;
    if (activeBrief || loading) return;
    if (autoTriggeredKeyRef.current === scopeKey) return;
    autoTriggeredKeyRef.current = scopeKey;
    void generateRecommendations(false);
  }, [authReady, user, activeBrief, loading, scopeKey, generateRecommendations]);

  const resetScope = () => {
    setQuarter('All');
    setMarket('All');
    setCountry('All');
    setFocus('balanced');
  };

  if (!authReady) {
    return (
      <div className="space-y-4">
        <div className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="h-56 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!user) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-8 md:p-10 max-w-3xl mx-auto">
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="space-y-4 flex-1">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                Sign in with Google to Unlock AI Strategic Recommendations
              </h2>
              <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                Every strategic recommendation is synthesized live by Gemini AI directly from your filtered
                524,878-row commercial dataset—never pre-written or static. Sign in with your Google account
                to analyze the active market slice.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                <div className="text-[11px] font-semibold text-slate-500">Active Scope</div>
                <div className="text-xs font-semibold text-slate-900 mt-1">
                  {quarter} · {country === 'All' ? market : country}
                </div>
              </div>
              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                <div className="text-[11px] font-semibold text-slate-500">Net Sales</div>
                <div className="text-xs font-mono font-bold text-slate-900 mt-1">
                  {fmtGBP(activeMetrics.displaySales)}
                </div>
              </div>
              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                <div className="text-[11px] font-semibold text-slate-500">Orders</div>
                <div className="text-xs font-mono font-bold text-slate-900 mt-1">
                  {fmtInt(activeMetrics.displayOrders)}
                </div>
              </div>
              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                <div className="text-[11px] font-semibold text-slate-500">Repeat Share</div>
                <div className="text-xs font-mono font-bold text-teal-700 mt-1">
                  {activeMetrics.repeatShare.toFixed(1)}%
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                disabled={authBusy}
                onClick={onSignIn}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                {authBusy ? 'Signing in...' : 'Continue with Google'}
              </button>
              <button
                type="button"
                onClick={onOpenDashboard}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Explore Interactive Charts
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Scope & Strategy Control Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">AI Strategic Recommendations Engine</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live Gemini synthesis grounded strictly in your active commercial slice. Change filters to
              re-analyze any quarter, market, or lens.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={resetScope}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Scope
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void generateRecommendations(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'Analyzing Dataset...' : activeBrief ? 'Regenerate AI Brief' : 'Generate AI Brief'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-slate-100">
          <div className="md:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1.5">Quarter</label>
            <div className="inline-flex w-full bg-slate-100 p-1 rounded-lg border border-slate-200 gap-0.5">
              {(['All', 'Q1', 'Q2', 'Q3', 'Q4'] as QuarterFilter[]).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setQuarter(q)}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    quarter === q ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="playbook-market" className="block text-[11px] font-semibold text-slate-500 mb-1.5">
              Market / Country
            </label>
            <select
              id="playbook-market"
              value={country !== 'All' ? `country:${country}` : `market:${market}`}
              onChange={(e) => {
                const val = e.target.value;
                if (val.startsWith('market:')) {
                  const m = val.replace('market:', '') as MarketFilter;
                  setMarket(m);
                  setCountry(m === 'United Kingdom' ? 'United Kingdom' : 'All');
                } else {
                  const c = val.replace('country:', '');
                  setCountry(c);
                  setMarket(c === 'United Kingdom' ? 'United Kingdom' : 'International');
                }
              }}
              className="w-full text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            >
              <option value="market:All">All Markets (38 Countries)</option>
              <option value="market:United Kingdom">United Kingdom Only</option>
              <option value="market:International">International Only (Ex-UK)</option>
              <optgroup label="Specific Country">
                {sortedCountries.map((c) => (
                  <option key={c.name} value={`country:${c.name}`}>
                    {c.name} ({fmtGBP(c.rev).replace(/\.00$/, '')})
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          <div className="md:col-span-6">
            <label htmlFor="playbook-focus" className="block text-[11px] font-semibold text-slate-500 mb-1.5">
              Strategic Lens
            </label>
            <select
              id="playbook-focus"
              value={focus}
              onChange={(e) => setFocus(e.target.value as FocusFilter)}
              className="w-full text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            >
              {FOCUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Active Scope Metrics Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <article className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Scoped Net Sales</div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">
            {fmtGBP(activeMetrics.displaySales)}
          </div>
        </article>
        <article className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Unique Orders</div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">
            {fmtInt(activeMetrics.displayOrders)}
          </div>
        </article>
        <article className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Average Order Value</div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">
            {fmtGBP(activeMetrics.displayAov)}
          </div>
        </article>
        <article className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Repeat Buyer Share</div>
          <div className="text-xl font-bold font-mono text-teal-700 mt-1">
            {activeMetrics.repeatShare.toFixed(2)}%
          </div>
        </article>
      </section>

      {error && (
        <section className="bg-white border border-red-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">Unable to Generate Recommendations</h3>
              <p className="text-xs text-red-700 mt-1">{error}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void generateRecommendations(true)}
            className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            Retry Analysis
          </button>
        </section>
      )}

      {loading && (
        <section className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-6 animate-pulse space-y-3">
            <div className="h-4 w-44 bg-slate-200 rounded" />
            <div className="h-4 w-full bg-slate-100 rounded" />
            <div className="h-4 w-4/5 bg-slate-100 rounded" />
          </div>
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-white border border-slate-200 rounded-xl p-6 animate-pulse space-y-3">
              <div className="flex justify-between">
                <div className="h-5 w-1/2 bg-slate-200 rounded" />
                <div className="h-4 w-32 bg-slate-100 rounded" />
              </div>
              <div className="h-4 w-full bg-slate-100 rounded" />
              <div className="h-4 w-5/6 bg-slate-100 rounded" />
            </div>
          ))}
        </section>
      )}

      {!loading && activeBrief && (
        <>
          <section className="bg-slate-900 text-white rounded-xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-300">
                <Sparkles className="w-3.5 h-3.5" />
                Gemini Executive Synthesis
              </span>
              <span className="text-xs font-mono text-slate-400">
                Generated {new Date(activeBrief.generatedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
            <p className="text-sm sm:text-base leading-relaxed text-slate-100 max-w-5xl">
              {activeBrief.executiveSummary}
            </p>
          </section>

          <section className="grid grid-cols-1 gap-4">
            {activeBrief.recommendations.map((rec, idx) => (
              <article key={`${rec.title}-${idx}`} className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex flex-wrap items-start justify-between gap-3 mb-2.5">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <span className="font-mono text-slate-400">{String(idx + 1).padStart(2, '0')}</span>
                      <span aria-hidden="true">·</span>
                      <span>{rec.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className={rec.priority === 'High' ? 'text-amber-700' : 'text-slate-600'}>
                        {rec.priority} Priority
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900">{rec.title}</h3>
                  </div>
                  <span className="text-xs font-mono font-semibold text-teal-700 bg-teal-50 border border-teal-200/70 px-2.5 py-1 rounded-md">
                    {rec.keyMetric}
                  </span>
                </div>
                <p className="text-sm text-slate-600 leading-relaxed max-w-5xl">{rec.rationale}</p>
                <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">Recommended Action: </span>
                  <span>{rec.nextStep}</span>
                </div>
              </article>
            ))}
          </section>
        </>
      )}
    </div>
  );
};
