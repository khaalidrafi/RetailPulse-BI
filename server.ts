import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import type { DashboardData } from './src/types/dashboard.ts';

interface FirebaseAppletConfig {
  projectId: string;
}

type QuarterFilter = 'All' | 'Q1' | 'Q2' | 'Q3' | 'Q4';
type MarketFilter = 'All' | 'United Kingdom' | 'International';
type FocusFilter = 'balanced' | 'inventory' | 'retention' | 'international';

interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
}

const VALID_QUARTERS = new Set<QuarterFilter>(['All', 'Q1', 'Q2', 'Q3', 'Q4']);
const VALID_MARKETS = new Set<MarketFilter>(['All', 'United Kingdom', 'International']);
const VALID_FOCUSES = new Set<FocusFilter>(['balanced', 'inventory', 'retention', 'international']);
const NON_MERCH_CODES = new Set(['DOT', 'POST', 'M', 'AMAZONFEE', 'BANK CHARGES', 'CRUK', 'S', 'D']);

const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as FirebaseAppletConfig;

if (!firebaseConfig.projectId || firebaseConfig.projectId === 'remixed-project-id') {
  throw new Error('Firebase project is not provisioned in firebase-applet-config.json');
}

const adminApp = getApps().length ? getApp() : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const datasetPath = path.resolve(process.cwd(), 'public/assets/aistudio/dashboard_data_b5ef7278.json');
const dashboardData = JSON.parse(fs.readFileSync(datasetPath, 'utf8')) as DashboardData;
const KNOWN_COUNTRIES = new Set<string>(['All', ...dashboardData.slices.map((s) => s.Country)]);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('MISSING_GEMINI_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function requireGoogleAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Google sign-in is required to generate AI recommendations.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Your Google session has expired or is invalid. Please sign in again.' });
  }
}

function buildAnalyticsSnapshot(quarter: QuarterFilter, market: MarketFilter, country: string) {
  const filteredSlices = dashboardData.slices.filter((s) => {
    if (quarter !== 'All' && s.Quarter !== quarter) return false;
    if (country !== 'All') return s.Country === country;
    if (market === 'United Kingdom') return s.Country === 'United Kingdom';
    if (market === 'International') return s.Country !== 'United Kingdom';
    return true;
  });

  const isUnfiltered = quarter === 'All' && market === 'All' && country === 'All';

  let netSales = 0;
  let orders = 0;
  let units = 0;
  let repeatRev = 0;
  let onetimeRev = 0;
  const byMonth: Record<string, { revenue: number; orders: number }> = {};
  const byCountry: Record<string, { revenue: number; orders: number; units: number }> = {};

  for (const s of filteredSlices) {
    netSales += s.revenue;
    orders += s.orders;
    units += s.units;
    if (s.BuyerType === 'Repeat') {
      repeatRev += s.revenue;
    } else {
      onetimeRev += s.revenue;
    }

    if (!byMonth[s.Month]) byMonth[s.Month] = { revenue: 0, orders: 0 };
    byMonth[s.Month].revenue += s.revenue;
    byMonth[s.Month].orders += s.orders;

    if (!byCountry[s.Country]) byCountry[s.Country] = { revenue: 0, orders: 0, units: 0 };
    byCountry[s.Country].revenue += s.revenue;
    byCountry[s.Country].orders += s.orders;
    byCountry[s.Country].units += s.units;
  }

  const displaySales = isUnfiltered ? dashboardData.overall.net_sales : netSales;
  const displayOrders = isUnfiltered ? dashboardData.overall.unique_orders : orders;
  const displayAov = isUnfiltered
    ? dashboardData.overall.aov
    : orders > 0
      ? netSales / orders
      : 0;
  const repeatSharePct = netSales > 0 ? (repeatRev / netSales) * 100 : 0;

  const monthlyTrend = Object.entries(byMonth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, vals]) => ({
      month,
      revenueGBP: Number(vals.revenue.toFixed(2)),
      orders: vals.orders,
    }));

  const topCountries = Object.entries(byCountry)
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .slice(0, 10)
    .map(([name, vals]) => ({
      country: name,
      revenueGBP: Number(vals.revenue.toFixed(2)),
      orders: vals.orders,
      aovGBP: vals.orders > 0 ? Number((vals.revenue / vals.orders).toFixed(2)) : 0,
    }));

  const dayHourFiltered = dashboardData.day_hour.filter(
    (d) => quarter === 'All' || d.Quarter === quarter,
  );
  const byDay: Record<string, { revenue: number; orders: number }> = {};
  const byHour: Record<number, { revenue: number; orders: number }> = {};
  for (const row of dayHourFiltered) {
    if (!byDay[row.DayOfWeek]) byDay[row.DayOfWeek] = { revenue: 0, orders: 0 };
    byDay[row.DayOfWeek].revenue += row.revenue;
    byDay[row.DayOfWeek].orders += row.orders;

    if (!byHour[row.Hour]) byHour[row.Hour] = { revenue: 0, orders: 0 };
    byHour[row.Hour].revenue += row.revenue;
    byHour[row.Hour].orders += row.orders;
  }

  const topDays = Object.entries(byDay)
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .map(([day, vals]) => ({
      day,
      revenueGBP: Number(vals.revenue.toFixed(2)),
      orders: vals.orders,
    }));

  const topHours = Object.entries(byHour)
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .slice(0, 6)
    .map(([hour, vals]) => ({
      hour: `${String(hour).padStart(2, '0')}:00`,
      revenueGBP: Number(vals.revenue.toFixed(2)),
      orders: vals.orders,
    }));

  const topMerchSkus = dashboardData.top_skus_revenue
    .filter((s) => !NON_MERCH_CODES.has(s.StockCode))
    .slice(0, 12)
    .map((s) => ({
      stockCode: s.StockCode,
      description: s.Description,
      revenueGBP: Number(s.revenue.toFixed(2)),
      units: s.units,
      orders: s.orders,
      effectivePriceGBP: s.units > 0 ? Number((s.revenue / s.units).toFixed(2)) : 0,
    }));

  const highVolumeLowRevenueSkus = dashboardData.top_skus_volume
    .filter((s) => !NON_MERCH_CODES.has(s.StockCode))
    .map((s) => ({
      stockCode: s.StockCode,
      description: s.Description,
      units: s.units,
      revenueGBP: Number(s.revenue.toFixed(2)),
      orders: s.orders,
      effectivePriceGBP: s.units > 0 ? Number((s.revenue / s.units).toFixed(2)) : 0,
    }))
    .filter((s) => s.effectivePriceGBP < 1.5)
    .slice(0, 8);

  const nonMerchFees = dashboardData.top_skus_revenue
    .filter((s) => NON_MERCH_CODES.has(s.StockCode))
    .slice(0, 5)
    .map((s) => ({
      stockCode: s.StockCode,
      description: s.Description,
      revenueGBP: Number(s.revenue.toFixed(2)),
      orders: s.orders,
    }));

  const vips = dashboardData.top_10_vips
    .filter((v) => {
      if (country !== 'All') return v.Country === country;
      if (market === 'United Kingdom') return v.Country === 'United Kingdom';
      if (market === 'International') return v.Country !== 'United Kingdom';
      return true;
    })
    .map((v) => ({
      customerId: v.CustomerID,
      country: v.Country,
      totalSpendGBP: Number(v.total_spend.toFixed(2)),
      orders: v.orders,
      units: v.units,
      aovGBP: v.orders > 0 ? Number((v.total_spend / v.orders).toFixed(2)) : 0,
    }));

  return {
    scope: { quarter, market, country },
    kpis: {
      netSalesGBP: Number(displaySales.toFixed(2)),
      uniqueOrders: displayOrders,
      aovGBP: Number(displayAov.toFixed(2)),
      unitsSold: units,
      repeatRevenueGBP: Number(repeatRev.toFixed(2)),
      onetimeRevenueGBP: Number(onetimeRev.toFixed(2)),
      repeatRevenueSharePct: Number(repeatSharePct.toFixed(2)),
      shareOfTotalAnnualSalesPct: Number(((displaySales / dashboardData.overall.net_sales) * 100).toFixed(2)),
    },
    annualBaseline: {
      cleanedRows: dashboardData.overall.cleaned_rows,
      annualNetSalesGBP: dashboardData.overall.net_sales,
      annualUniqueOrders: dashboardData.overall.unique_orders,
      annualUniqueCustomersInclGuest: dashboardData.overall.unique_customers,
      annualAovGBP: dashboardData.overall.aov,
    },
    monthlyTrend,
    topCountries,
    timingNote: quarter === 'All' ? 'Full-year day/hour breakdown' : `${quarter} global day/hour breakdown`,
    topDays,
    topHours,
    catalogNote: 'SKU and VIP rankings reflect annual catalog aggregates (filtered by market/country where applicable).',
    topMerchSkus,
    highVolumeLowRevenueSkus,
    nonMerchFees,
    vipsInScope: vips,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/recommendations', requireGoogleAuth, async (req: AuthenticatedRequest, res) => {
    const rawQuarter = typeof req.body?.quarter === 'string' ? req.body.quarter : 'All';
    const rawMarket = typeof req.body?.market === 'string' ? req.body.market : 'All';
    const rawCountry = typeof req.body?.country === 'string' ? req.body.country : 'All';
    const rawFocus = typeof req.body?.focus === 'string' ? req.body.focus : 'balanced';

    if (!VALID_QUARTERS.has(rawQuarter as QuarterFilter)) {
      res.status(400).json({ error: 'Invalid quarter filter.' });
      return;
    }
    if (!VALID_MARKETS.has(rawMarket as MarketFilter)) {
      res.status(400).json({ error: 'Invalid market filter.' });
      return;
    }
    if (!KNOWN_COUNTRIES.has(rawCountry)) {
      res.status(400).json({ error: 'Unknown country filter.' });
      return;
    }
    if (!VALID_FOCUSES.has(rawFocus as FocusFilter)) {
      res.status(400).json({ error: 'Invalid strategic focus option.' });
      return;
    }

    const quarter = rawQuarter as QuarterFilter;
    const market = rawMarket as MarketFilter;
    const focus = rawFocus as FocusFilter;
    const snapshot = buildAnalyticsSnapshot(quarter, market, rawCountry);

    if (snapshot.kpis.uniqueOrders === 0) {
      res.status(400).json({
        error: 'No transactions exist for the selected Quarter and Country combination. Broaden your filter to generate recommendations.',
      });
      return;
    }

    let ai: GoogleGenAI;
    try {
      ai = getGeminiClient();
    } catch {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const focusGuidance: Record<FocusFilter, string> = {
      balanced:
        'Cover all commercial levers evenly: SKU bundling/pick-pack efficiency, inventory depth & one-off spike protection, repeat/VIP/Guest retention, B2B campaign timing, and geographic market growth.',
      inventory:
        'Prioritize SKU inventory allocation, separating repeat-demand staples from one-off wholesale spikes (such as SKU 23843 if applicable), bundling low-unit-price high-volume SKUs, and protecting peak-month stock depth.',
      retention:
        'Prioritize repeat-buyer retention, Guest checkout account capture (noting Guest vs identified accounts), VIP account protection, and re-engagement campaigns.',
      international:
        'Prioritize international vs UK expansion, high-AOV wholesale markets (such as Netherlands, Australia, EIRE), mid-market buyer acquisition (Germany, France), and localized shipping/fee structures.',
    };

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          `Generate 5 strategic, actionable e-commerce recommendations for leadership based strictly on the aggregated UK & international online retail metrics below.`,
          `Active Scope -> Quarter: ${quarter}, Market: ${market}, Country: ${rawCountry}, Strategic Lens: ${focus}.`,
          `Focus Guidance: ${focusGuidance[focus]}`,
          `Notice if 'Guest' appears in vipsInScope: explicitly treat 'Guest' as anonymous/untracked checkouts rather than a single named VIP account.`,
          `Retail Analytics Snapshot (JSON):`,
          JSON.stringify(snapshot),
        ].join('\n\n'),
        config: {
          systemInstruction:
            'You are a Principal E-Commerce Retail Strategist. Every recommendation MUST cite exact £ revenue, order counts, AOVs, percentages, SKU codes, or country figures strictly from the provided JSON snapshot. Never invent numbers, never output generic textbook advice, and keep each recommendation crisp, commercial, and immediately actionable. Return valid JSON matching the requested schema.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveSummary: {
                type: Type.STRING,
                description: 'Two-sentence executive synthesis of performance in the active filter scope.',
              },
              recommendations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    priority: {
                      type: Type.STRING,
                      description: 'Priority level: High, Medium, or Strategic.',
                    },
                    category: {
                      type: Type.STRING,
                      description: 'Domain label: Bundling, Inventory, Retention, Timing, or Markets.',
                    },
                    title: {
                      type: Type.STRING,
                      description: 'Specific executive headline under 14 words.',
                    },
                    keyMetric: {
                      type: Type.STRING,
                      description: 'Concise monospace-friendly metric callout from the dataset.',
                    },
                    rationale: {
                      type: Type.STRING,
                      description: '2-3 sentence data-backed explanation citing exact numbers from the snapshot.',
                    },
                    nextStep: {
                      type: Type.STRING,
                      description: 'Concrete operational action for inventory, merchandising, or CRM teams.',
                    },
                  },
                  required: ['priority', 'category', 'title', 'keyMetric', 'rationale', 'nextStep'],
                },
              },
            },
            required: ['executiveSummary', 'recommendations'],
          },
        },
      });

      const rawText = response.text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response. Please try generating again.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        executiveSummary?: string;
        recommendations?: Array<{
          priority: string;
          category: string;
          title: string;
          keyMetric: string;
          rationale: string;
          nextStep: string;
        }>;
      };

      if (!Array.isArray(parsed.recommendations) || parsed.recommendations.length === 0) {
        res.status(502).json({ error: 'Gemini returned an incomplete recommendation payload. Please try again.' });
        return;
      }

      res.json({
        generatedAt: new Date().toISOString(),
        generatedBy: req.user?.email ?? req.user?.uid ?? 'Authenticated User',
        focus,
        scope: snapshot.scope,
        computedSnapshot: snapshot.kpis,
        executiveSummary: parsed.executiveSummary ?? '',
        recommendations: parsed.recommendations,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unexpected Gemini API error';
      console.error('Gemini recommendation error:', message);
      if (message.includes('API_KEY_INVALID') || message.includes('403') || message.includes('PERMISSION_DENIED')) {
        res.status(403).json({
          error: 'Gemini API request was denied. Verify GEMINI_API_KEY in Settings > Secrets.',
        });
        return;
      }
      if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
        res.status(429).json({
          error: 'Gemini API rate limit reached. Please wait a moment and try again.',
        });
        return;
      }
      res.status(500).json({ error: `Failed to generate AI recommendations: ${message}` });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`RetailPulse BI server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
