import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import type { DashboardData, DataSlice, DayHourSlice } from './src/types/dashboard.ts';

interface FirebaseAppletConfig {
  projectId: string;
}

type QuarterFilter = 'All' | 'Q1' | 'Q2' | 'Q3' | 'Q4';
type MarketFilter = 'All' | 'United Kingdom' | 'International';
type FocusFilter = 'balanced' | 'inventory' | 'retention' | 'international';

interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
}

interface RetailRow {
  InvoiceNo: string;
  StockCode: string;
  Description: string;
  Quantity: number;
  InvoiceDate: Date;
  UnitPrice: number;
  CustomerID: string;
  Country: string;
  TotalPrice: number;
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

// ---------------------------------------------------------------------------
// Deterministic analytics engine — data/cleaned_retail_data.csv is the single
// source of truth. Every KPI served to the dashboard and to the Gemini
// recommendation prompt is aggregated here, at server startup, directly from
// the cleaned CSV (no intermediate dashboard JSON artifact exists).
// ---------------------------------------------------------------------------

function resolveRetailCsvPath(): string {
  const fromEnv = process.env.RETAIL_CSV_PATH?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  // App lives in ai-playbook-app/, the Python project data lives one level up.
  return path.resolve(process.cwd(), '..', 'data', 'cleaned_retail_data.csv');
}

/** Minimal RFC-4180 CSV parser (handles quoted fields with commas/quotes). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

function loadRetailRows(csvPath: string): RetailRow[] {
  const raw = fs.readFileSync(csvPath, 'latin1');
  const rows = parseCsv(raw);
  const header = rows[0];
  const col = (name: string) => header.indexOf(name);
  const cInvoice = col('InvoiceNo');
  const cStock = col('StockCode');
  const cDesc = col('Description');
  const cQty = col('Quantity');
  const cDate = col('InvoiceDate');
  const cPrice = col('UnitPrice');
  const cCustomer = col('CustomerID');
  const cCountry = col('Country');
  const out: RetailRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const quantity = Number(r[cQty]);
    const unitPrice = Number(r[cPrice]);
    out.push({
      InvoiceNo: r[cInvoice].trim(),
      StockCode: r[cStock].trim(),
      Description: r[cDesc],
      Quantity: quantity,
      InvoiceDate: new Date(r[cDate].replace(' ', 'T')),
      UnitPrice: unitPrice,
      CustomerID: r[cCustomer].trim(),
      Country: r[cCountry],
      TotalPrice: quantity * unitPrice,
    });
  }
  return out;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const DOW_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function buildDashboardData(rows: RetailRow[]): DashboardData {
  // ---- buyer classification (identified repeat vs one-time; Guest separate) ----
  const ordersPerCustomer = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.CustomerID === 'Guest') continue;
    let set = ordersPerCustomer.get(r.CustomerID);
    if (!set) {
      set = new Set<string>();
      ordersPerCustomer.set(r.CustomerID, set);
    }
    set.add(r.InvoiceNo);
  }
  const repeatIds = new Set<string>();
  for (const [cid, set] of ordersPerCustomer) {
    if (set.size > 1) repeatIds.add(cid);
  }
  const buyerType = (cid: string): DataSlice['BuyerType'] =>
    cid === 'Guest' ? 'Guest' : repeatIds.has(cid) ? 'Repeat' : 'One-Time';

  // ---- canonical (modal) description per StockCode ----
  const descCounts = new Map<string, Map<string, number>>();
  for (const r of rows) {
    let counts = descCounts.get(r.StockCode);
    if (!counts) {
      counts = new Map<string, number>();
      descCounts.set(r.StockCode, counts);
    }
    counts.set(r.Description, (counts.get(r.Description) ?? 0) + 1);
  }
  const canonicalDesc = new Map<string, string>();
  for (const [code, counts] of descCounts) {
    let best = '';
    let bestN = -1;
    for (const [desc, n] of counts) {
      if (n > bestN || (n === bestN && desc < best)) {
        best = desc;
        bestN = n;
      }
    }
    canonicalDesc.set(code, best);
  }

  // ---- one-pass aggregation ----
  const allInvoices = new Set<string>();
  const sliceRev = new Map<string, number>();
  const sliceUnits = new Map<string, number>();
  const sliceOrders = new Map<string, Set<string>>();
  const sliceCustomers = new Map<string, Set<string>>();
  const dayHourRev = new Map<string, number>();
  const dayHourOrders = new Map<string, Set<string>>();
  const skuRev = new Map<string, number>();
  const skuUnits = new Map<string, number>();
  const skuOrders = new Map<string, Set<string>>();
  const vipSpend = new Map<string, number>();
  const vipUnits = new Map<string, number>();
  const vipOrders = new Map<string, Set<string>>();
  const vipCountries = new Map<string, Map<string, number>>();

  let netSales = 0;
  let unitsTotal = 0;
  let repeatRevenue = 0;
  let onetimeRevenue = 0;

  for (const r of rows) {
    const d = r.InvoiceDate;
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const quarter = `Q${Math.floor(d.getMonth() / 3) + 1}`;
    const dayOfWeek = DOW_NAMES[(d.getDay() + 6) % 7];
    const bType = buyerType(r.CustomerID);

    allInvoices.add(r.InvoiceNo);
    netSales += r.TotalPrice;
    unitsTotal += r.Quantity;
    if (bType === 'Repeat') repeatRevenue += r.TotalPrice;
    else if (bType === 'One-Time') onetimeRevenue += r.TotalPrice;

    const sliceKey = `${quarter}\u0001${month}\u0001${r.Country}\u0001${bType}`;
    sliceRev.set(sliceKey, (sliceRev.get(sliceKey) ?? 0) + r.TotalPrice);
    sliceUnits.set(sliceKey, (sliceUnits.get(sliceKey) ?? 0) + r.Quantity);
    bumpSet(sliceOrders, sliceKey, r.InvoiceNo);
    bumpSet(sliceCustomers, sliceKey, r.CustomerID);

    const dhKey = `${quarter}\u0001${dayOfWeek}\u0001${d.getHours()}`;
    dayHourRev.set(dhKey, (dayHourRev.get(dhKey) ?? 0) + r.TotalPrice);
    bumpSet(dayHourOrders, dhKey, r.InvoiceNo);

    skuRev.set(r.StockCode, (skuRev.get(r.StockCode) ?? 0) + r.TotalPrice);
    skuUnits.set(r.StockCode, (skuUnits.get(r.StockCode) ?? 0) + r.Quantity);
    bumpSet(skuOrders, r.StockCode, r.InvoiceNo);

    if (r.CustomerID !== 'Guest') {
      vipSpend.set(r.CustomerID, (vipSpend.get(r.CustomerID) ?? 0) + r.TotalPrice);
      vipUnits.set(r.CustomerID, (vipUnits.get(r.CustomerID) ?? 0) + r.Quantity);
      bumpSet(vipOrders, r.CustomerID, r.InvoiceNo);
      let countries = vipCountries.get(r.CustomerID);
      if (!countries) {
        countries = new Map<string, number>();
        vipCountries.set(r.CustomerID, countries);
      }
      countries.set(r.Country, (countries.get(r.Country) ?? 0) + 1);
    }
  }

  const slices: DataSlice[] = [];
  for (const [key, revenue] of sliceRev) {
    const [Quarter, Month, Country, BuyerType] = key.split('\u0001');
    slices.push({
      Quarter: Quarter as DataSlice['Quarter'],
      Month,
      Country,
      BuyerType: BuyerType as DataSlice['BuyerType'],
      revenue: round2(revenue),
      orders: sliceOrders.get(key)?.size ?? 0,
      customers: sliceCustomers.get(key)?.size ?? 0,
      units: sliceUnits.get(key) ?? 0,
    });
  }

  const day_hour: DayHourSlice[] = [];
  for (const [key, revenue] of dayHourRev) {
    const [Quarter, DayOfWeek, Hour] = key.split('\u0001');
    day_hour.push({
      Quarter: Quarter as DayHourSlice['Quarter'],
      DayOfWeek,
      Hour: Number(Hour),
      revenue: round2(revenue),
      orders: dayHourOrders.get(key)?.size ?? 0,
    });
  }
  day_hour.sort((a, b) =>
    a.Quarter === b.Quarter
      ? a.DayOfWeek === b.DayOfWeek
        ? a.Hour - b.Hour
        : a.DayOfWeek.localeCompare(b.DayOfWeek)
      : a.Quarter.localeCompare(b.Quarter),
  );

  const top_skus_revenue = [...skuRev.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([StockCode, revenue]) => ({
      StockCode,
      Description: canonicalDesc.get(StockCode) ?? '',
      revenue: round2(revenue),
      units: skuUnits.get(StockCode) ?? 0,
      orders: skuOrders.get(StockCode)?.size ?? 0,
    }));

  const top_skus_volume = [...skuUnits.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([StockCode, units]) => ({
      StockCode,
      Description: canonicalDesc.get(StockCode) ?? '',
      units,
      revenue: round2(skuRev.get(StockCode) ?? 0),
      orders: skuOrders.get(StockCode)?.size ?? 0,
    }));

  const modeCountry = (countries: Map<string, number>): string => {
    let best = '';
    let bestN = -1;
    for (const [c, n] of countries) {
      if (n > bestN || (n === bestN && c < best)) {
        best = c;
        bestN = n;
      }
    }
    return best;
  };

  const top_10_vips = [...vipSpend.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([CustomerID, total_spend]) => ({
      CustomerID,
      Country: modeCountry(vipCountries.get(CustomerID) ?? new Map()),
      total_spend: round2(total_spend),
      orders: vipOrders.get(CustomerID)?.size ?? 0,
      units: vipUnits.get(CustomerID) ?? 0,
    }));

  const uniqueOrders = allInvoices.size;
  const uniqueCustomers = ordersPerCustomer.size;

  return {
    overall: {
      cleaned_rows: rows.length,
      net_sales: round2(netSales),
      unique_orders: uniqueOrders,
      unique_customers: uniqueCustomers,
      aov: round2(netSales / uniqueOrders),
      repeat_customer_count: repeatIds.size,
      onetime_customer_count: uniqueCustomers - repeatIds.size,
      repeat_revenue: round2(repeatRevenue),
      onetime_revenue: round2(onetimeRevenue),
    },
    slices,
    day_hour,
    top_skus_revenue,
    top_skus_volume,
    top_10_vips,
  };
}

function bumpSet(map: Map<string, Set<string>>, key: string, value: string): void {
  let set = map.get(key);
  if (!set) {
    set = new Set<string>();
    map.set(key, set);
  }
  set.add(value);
}

const retailCsvPath = resolveRetailCsvPath();
if (!fs.existsSync(retailCsvPath)) {
  throw new Error(
    `Cleaned dataset not found at ${retailCsvPath}. The AI playbook app aggregates every metric ` +
      `directly from data/cleaned_retail_data.csv (single source of truth). ` +
      `Set RETAIL_CSV_PATH if the dataset lives elsewhere.`,
  );
}
const dashboardData = buildDashboardData(loadRetailRows(retailCsvPath));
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

// The client's engagement brief explicitly asks for recommendations on:
// (1) SKU bundling, (2) inventory focus for top sellers, (3) win-back campaigns
// for lapsed/one-time buyers — plus VIP retention and international growth.
const CLIENT_DEMANDS = [
  'Bundle high-volume, low-effective-price SKUs into multi-packs to lift AOV and pick-pack efficiency.',
  'Focus inventory depth on top-revenue SKUs while protecting against one-off wholesale spikes.',
  'Run win-back campaigns for lapsed repeat buyers and one-time purchasers (segmented by value and recency).',
  'Protect and grow VIP accounts and repeat-buyer revenue share.',
  'Expand high-AOV international markets (ex-UK) with localized shipping and account coverage.',
].join(' ');

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Deterministic analytics payload, aggregated live from the cleaned CSV.
  app.get('/api/analytics', (_req, res) => {
    res.json(dashboardData);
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
          `The client's engagement brief explicitly demands recommendations on: ${CLIENT_DEMANDS} Address every one of these client demands that is relevant to the selected scope, in addition to the focus guidance.`,
          `Notice if 'Guest' appears in vipsInScope: explicitly treat 'Guest' as anonymous/untracked checkouts rather than a single named VIP account.`,
          `Retail Analytics Snapshot (JSON):`,
          JSON.stringify(snapshot),
        ].join('\n\n'),
        config: {
          systemInstruction:
            'You are a Principal E-Commerce Retail Strategist. Every recommendation MUST cite exact £ revenue, order counts, AOVs, percentages, SKU codes, or country figures strictly from the provided JSON snapshot. Never invent numbers, never output generic textbook advice, and keep each recommendation crisp, commercial, and immediately actionable. Where the client demands bundling, inventory focus, or win-back campaigns, make the recommendation concretely operational (named SKUs, named segments, named markets). Return valid JSON matching the requested schema.',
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
