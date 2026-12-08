import React, { useMemo, useState } from 'react';
import { Search, RotateCcw, ArrowUpDown, Sparkles } from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { PlotlyChart } from './PlotlyChart';
import type {
  DashboardData,
  MarketFilter,
  QuarterFilter,
  SkuRevenueItem,
} from '../types/dashboard';

interface DashboardViewProps {
  data: DashboardData;
  quarter: QuarterFilter;
  setQuarter: (q: QuarterFilter) => void;
  market: MarketFilter;
  setMarket: (m: MarketFilter) => void;
  country: string;
  setCountry: (c: string) => void;
  onAnalyzeWithAi: () => void;
}

const NON_MERCH_CODES = new Set(['DOT', 'POST', 'M', 'AMAZONFEE', 'BANK CHARGES', 'CRUK', 'S', 'D']);
const DOW_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Sunday'];

type SortKey = 'StockCode' | 'Description' | 'revenue' | 'units' | 'orders' | 'effPrice';

const fmtGBP = (n: number) =>
  '£' + n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-GB');

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  quarter,
  setQuarter,
  market,
  setMarket,
  country,
  setCountry,
  onAnalyzeWithAi,
}) => {
  const [heatmapMetric, setHeatmapMetric] = useState<'revenue' | 'orders'>('revenue');
  const [geoView, setGeoView] = useState<'intl' | 'split'>('intl');
  const [skuView, setSkuView] = useState<'revenue' | 'volume' | 'scatter'>('revenue');
  const [excludeNonMerch, setExcludeNonMerch] = useState<boolean>(false);
  const [excludeGuestVip, setExcludeGuestVip] = useState<boolean>(false);
  const [skuSearch, setSkuSearch] = useState<string>('');
  const [sortKey, setSortKey] = useState<SortKey>('revenue');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const sortedCountries = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const s of data.slices) {
      totals[s.Country] = (totals[s.Country] || 0) + s.revenue;
    }
    return Object.entries(totals)
      .sort((a, b) => b[1] - a[1])
      .map(([name, rev]) => ({ name, rev }));
  }, [data.slices]);

  const filteredSlices = useMemo(() => {
    return data.slices.filter((s) => {
      if (quarter !== 'All' && s.Quarter !== quarter) return false;
      if (country !== 'All') return s.Country === country;
      if (market === 'United Kingdom') return s.Country === 'United Kingdom';
      if (market === 'International') return s.Country !== 'United Kingdom';
      return true;
    });
  }, [data.slices, quarter, market, country]);

  const isUnfiltered = quarter === 'All' && market === 'All' && country === 'All';

  const kpis = useMemo(() => {
    let netSales = 0;
    let orders = 0;
    let units = 0;
    let repeatRev = 0;
    let onetimeRev = 0;
    let repeatCustMonths = 0;
    let onetimeCustMonths = 0;

    for (const s of filteredSlices) {
      netSales += s.revenue;
      orders += s.orders;
      units += s.units;
      if (s.BuyerType === 'Repeat') {
        repeatRev += s.revenue;
        repeatCustMonths += s.customers;
      } else {
        onetimeRev += s.revenue;
        onetimeCustMonths += s.customers;
      }
    }

    const displaySales = isUnfiltered ? data.overall.net_sales : netSales;
    const displayOrders = isUnfiltered ? data.overall.unique_orders : orders;
    const displayAov = isUnfiltered ? data.overall.aov : orders > 0 ? netSales / orders : 0;
    const repeatShare = netSales > 0 ? (repeatRev / netSales) * 100 : 0;

    return {
      displaySales,
      displayOrders,
      displayAov,
      units,
      repeatRev,
      onetimeRev,
      repeatShare,
      repeatCustMonths,
      onetimeCustMonths,
      salesPct: (netSales / data.overall.net_sales) * 100,
      ordersPct: (orders / data.overall.unique_orders) * 100,
      aovDelta: displayAov - data.overall.aov,
    };
  }, [filteredSlices, isUnfiltered, data.overall]);

  const pulseMetrics = useMemo(() => {
    const byMonth: Record<string, number> = {};
    const byCountry: Record<string, number> = {};
    for (const s of filteredSlices) {
      byMonth[s.Month] = (byMonth[s.Month] || 0) + s.revenue;
      byCountry[s.Country] = (byCountry[s.Country] || 0) + s.revenue;
    }
    const peakMonthEntry = Object.entries(byMonth).sort((a, b) => b[1] - a[1])[0];
    const topCountryEntry = Object.entries(byCountry).sort((a, b) => b[1] - a[1])[0];

    const byDay: Record<string, number> = {};
    const byHour: Record<number, number> = {};
    for (const d of data.day_hour) {
      if (quarter !== 'All' && d.Quarter !== quarter) continue;
      byDay[d.DayOfWeek] = (byDay[d.DayOfWeek] || 0) + d.revenue;
      byHour[d.Hour] = (byHour[d.Hour] || 0) + d.revenue;
    }
    const peakDayEntry = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
    const peakHourEntry = Object.entries(byHour).sort((a, b) => b[1] - a[1])[0];

    return {
      peakMonth: peakMonthEntry ? peakMonthEntry[0] : '—',
      peakMonthRev: peakMonthEntry ? peakMonthEntry[1] : 0,
      topMarket: topCountryEntry ? topCountryEntry[0] : '—',
      topMarketRev: topCountryEntry ? topCountryEntry[1] : 0,
      peakDay: peakDayEntry ? peakDayEntry[0] : '—',
      peakHour: peakHourEntry ? `${String(peakHourEntry[0]).padStart(2, '0')}:00` : '—',
      unitsPerOrder: kpis.displayOrders > 0 ? kpis.units / kpis.displayOrders : 0,
    };
  }, [filteredSlices, data.day_hour, quarter, kpis.displayOrders, kpis.units]);

  // Chart 1: Monthly Revenue & Order Volume
  const monthlyChart = useMemo(() => {
    const byMonth: Record<string, { rev: number; ord: number }> = {};
    for (const s of filteredSlices) {
      if (!byMonth[s.Month]) byMonth[s.Month] = { rev: 0, ord: 0 };
      byMonth[s.Month].rev += s.revenue;
      byMonth[s.Month].ord += s.orders;
    }
    const months = Object.keys(byMonth).sort();
    const chartData: Data[] = [
      {
        type: 'bar',
        name: 'Net Revenue (£)',
        x: months,
        y: months.map((m) => byMonth[m].rev),
        marker: { color: '#1e3a5f', opacity: 0.92 },
        hovertemplate: '<b>%{x}</b><br>Net Revenue: £%{y:,.2f}<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Orders',
        x: months,
        y: months.map((m) => byMonth[m].ord),
        yaxis: 'y2',
        line: { color: '#d97706', width: 2.5 },
        marker: { color: '#d97706', size: 7 },
        hovertemplate: '<b>%{x}</b><br>Orders: %{y:,}<extra></extra>',
      },
    ];
    const layout: Partial<Layout> = {
      font: { family: 'Plus Jakarta Sans, sans-serif', color: '#0f172a', size: 12 },
      margin: { t: 20, r: 56, b: 48, l: 68 },
      paper_bgcolor: 'transparent',
      plot_bgcolor: 'transparent',
      legend: { orientation: 'h', y: 1.13, x: 0 },
      xaxis: { type: 'category', tickangle: -25, gridcolor: '#f1f5f9' },
      yaxis: { title: { text: 'Revenue (£)' }, tickprefix: '£', gridcolor: '#e2e8f0', rangemode: 'tozero' },
      yaxis2: { title: { text: 'Orders' }, overlaying: 'y', side: 'right', showgrid: false, rangemode: 'tozero' },
    };
    return { data: chartData, layout };
  }, [filteredSlices]);

  // Chart 2: Retention Split
  const retentionChart = useMemo(() => {
    const repRev = isUnfiltered ? data.overall.repeat_revenue : kpis.repeatRev;
    const oneRev = isUnfiltered ? data.overall.onetime_revenue : kpis.onetimeRev;
    const repCust = isUnfiltered ? data.overall.repeat_customer_count : kpis.repeatCustMonths;
    const oneCust = isUnfiltered ? data.overall.onetime_customer_count : kpis.onetimeCustMonths;
    const totalRev = repRev + oneRev || 1;
    const totalCust = repCust + oneCust || 1;
    const custLabel = isUnfiltered ? 'Customer Share (%)' : 'Buyer-Month Share (%)';

    const chartData: Data[] = [
      {
        type: 'bar',
        name: custLabel,
        x: ['Repeat Buyers', 'One-Time Shoppers'],
        y: [(repCust / totalCust) * 100, (oneCust / totalCust) * 100],
        text: [`${((repCust / totalCust) * 100).toFixed(1)}%`, `${((oneCust / totalCust) * 100).toFixed(1)}%`],
        textposition: 'outside',
        marker: { color: '#64748b' },
        hovertemplate: `<b>%{x}</b><br>${custLabel}: %{y:.2f}%<extra></extra>`,
      },
      {
        type: 'bar',
        name: 'Revenue Share (%)',
        x: ['Repeat Buyers', 'One-Time Shoppers'],
        y: [(repRev / totalRev) * 100, (oneRev / totalRev) * 100],
        text: [`${((repRev / totalRev) * 100).toFixed(1)}%`, `${((oneRev / totalRev) * 100).toFixed(1)}%`],
        textposition: 'outside',
        marker: { color: '#0f766e' },
        hovertemplate: '<b>%{x}</b><br>Revenue Share: %{y:.2f}%<extra></extra>',
      },
    ];
    const layout: Partial<Layout> = {
      font: { family: 'Plus Jakarta Sans, sans-serif', color: '#0f172a', size: 12 },
      barmode: 'group',
      margin: { t: 24, r: 16, b: 40, l: 48 },
      paper_bgcolor: 'transparent',
      plot_bgcolor: 'transparent',
      legend: { orientation: 'h', y: 1.13, x: 0 },
      yaxis: { title: { text: 'Share (%)' }, range: [0, 114], ticksuffix: '%', gridcolor: '#e2e8f0' },
      xaxis: { fixedrange: true },
    };
    return { data: chartData, layout };
  }, [isUnfiltered, data.overall, kpis]);

  // Chart 3: Day x Hour Heatmap
  const heatmapChart = useMemo(() => {
    const filtered = data.day_hour.filter((d) => quarter === 'All' || d.Quarter === quarter);
    const hoursSet = new Set<number>();
    const map: Record<string, number> = {};

    for (const d of filtered) {
      hoursSet.add(d.Hour);
      const key = `${d.DayOfWeek}|${d.Hour}`;
      map[key] = (map[key] || 0) + (heatmapMetric === 'revenue' ? d.revenue : d.orders);
    }

    const hours = Array.from(hoursSet).sort((a, b) => a - b);
    const xLabels = hours.map((h) => `${String(h).padStart(2, '0')}:00`);
    const yLabels = [...DOW_ORDER].reverse();
    const z = yLabels.map((day) => hours.map((h) => map[`${day}|${h}`] || 0));

    const chartData: Data[] = [
      {
        type: 'heatmap',
        x: xLabels,
        y: yLabels,
        z,
        colorscale: [
          [0, '#f8fafc'],
          [0.2, '#dbeafe'],
          [0.45, '#60a5fa'],
          [0.75, '#1e3a5f'],
          [1, '#0f172a'],
        ],
        hovertemplate:
          heatmapMetric === 'revenue'
            ? '<b>%{y} at %{x}</b><br>Net Revenue: £%{z:,.2f}<extra></extra>'
            : '<b>%{y} at %{x}</b><br>Orders: %{z:,}<extra></extra>',
        colorbar: { title: { text: heatmapMetric === 'revenue' ? 'Rev (£)' : 'Orders' }, thickness: 14 },
      },
    ];
    const layout: Partial<Layout> = {
      font: { family: 'Plus Jakarta Sans, sans-serif', color: '#0f172a', size: 12 },
      margin: { t: 14, r: 20, b: 44, l: 84 },
      paper_bgcolor: 'transparent',
      plot_bgcolor: 'transparent',
      xaxis: { title: { text: 'Hour of Day' }, tickangle: -25 },
      yaxis: { automargin: true },
    };
    return { data: chartData, layout };
  }, [data.day_hour, quarter, heatmapMetric]);

  // Chart 4: Geographic Breakdown
  const geoChart = useMemo(() => {
    const qSlices = data.slices.filter((s) => quarter === 'All' || s.Quarter === quarter);
    if (geoView === 'intl') {
      const byCountry: Record<string, { rev: number; ord: number }> = {};
      for (const s of qSlices) {
        if (s.Country === 'United Kingdom') continue;
        if (!byCountry[s.Country]) byCountry[s.Country] = { rev: 0, ord: 0 };
        byCountry[s.Country].rev += s.revenue;
        byCountry[s.Country].ord += s.orders;
      }
      const top10 = Object.entries(byCountry)
        .map(([name, v]) => ({ name, rev: v.rev, ord: v.ord, aov: v.ord > 0 ? v.rev / v.ord : 0 }))
        .sort((a, b) => b.rev - a.rev)
        .slice(0, 10)
        .reverse();

      const chartData: Data[] = [
        {
          type: 'bar',
          orientation: 'h',
          x: top10.map((c) => c.rev),
          y: top10.map((c) => c.name),
          customdata: top10.map((c) => [c.ord, c.aov]),
          marker: { color: top10.map((c) => (country === c.name ? '#d97706' : '#0f766e')) },
          hovertemplate:
            '<b>%{y}</b><br>Revenue: £%{x:,.2f}<br>Orders: %{customdata[0]:,}<br>AOV: £%{customdata[1]:,.2f}<extra></extra>',
        },
      ];
      const layout: Partial<Layout> = {
        font: { family: 'Plus Jakarta Sans, sans-serif', color: '#0f172a', size: 12 },
        margin: { t: 14, r: 24, b: 44, l: 112 },
        paper_bgcolor: 'transparent',
        plot_bgcolor: 'transparent',
        xaxis: { title: { text: 'Net Revenue (£)' }, tickprefix: '£', gridcolor: '#e2e8f0' },
        yaxis: { automargin: true },
      };
      return { data: chartData, layout };
    }

    let ukRev = 0;
    let ukOrd = 0;
    let intlRev = 0;
    let intlOrd = 0;
    for (const s of qSlices) {
      if (s.Country === 'United Kingdom') {
        ukRev += s.revenue;
        ukOrd += s.orders;
      } else {
        intlRev += s.revenue;
        intlOrd += s.orders;
      }
    }

    const chartData: Data[] = [
      {
        type: 'pie',
        labels: ['United Kingdom', 'International (Ex-UK)'],
        values: [ukRev, intlRev],
        hole: 0.52,
        marker: { colors: ['#1e3a5f', '#0f766e'] },
        textinfo: 'label+percent',
        customdata: [
          [ukOrd, ukOrd > 0 ? ukRev / ukOrd : 0],
          [intlOrd, intlOrd > 0 ? intlRev / intlOrd : 0],
        ] as unknown as Plotly.Datum[],
        hovertemplate:
          '<b>%{label}</b><br>Revenue: £%{value:,.2f} (%{percent})<br>Orders: %{customdata[0]:,}<br>AOV: £%{customdata[1]:,.2f}<extra></extra>',
      },
    ];
    const layout: Partial<Layout> = {
      font: { family: 'Plus Jakarta Sans, sans-serif', color: '#0f172a', size: 12 },
      margin: { t: 20, r: 20, b: 20, l: 20 },
      paper_bgcolor: 'transparent',
      showlegend: true,
      legend: { orientation: 'h', y: -0.04, x: 0.2 },
    };
    return { data: chartData, layout };
  }, [data.slices, quarter, geoView, country]);

  // Chart 5: Top SKUs
  const skuChart = useMemo(() => {
    const filterFn = (s: { StockCode: string }) => !excludeNonMerch || !NON_MERCH_CODES.has(s.StockCode);
    const font = { family: 'Plus Jakarta Sans, sans-serif', color: '#0f172a', size: 12 };

    if (skuView === 'revenue') {
      const items = data.top_skus_revenue.filter(filterFn).slice(0, 15).reverse();
      const chartData: Data[] = [
        {
          type: 'bar',
          orientation: 'h',
          x: items.map((s) => s.revenue),
          y: items.map((s) => `${s.StockCode} · ${s.Description.slice(0, 28)}`),
          customdata: items.map((s) => [s.units, s.orders, s.units > 0 ? s.revenue / s.units : 0]),
          marker: { color: '#1e3a5f' },
          hovertemplate:
            '<b>%{y}</b><br>Revenue: £%{x:,.2f}<br>Units: %{customdata[0]:,}<br>Orders: %{customdata[1]:,}<br>Eff. Price: £%{customdata[2]:,.2f}<extra></extra>',
        },
      ];
      const layout: Partial<Layout> = {
        font,
        margin: { t: 14, r: 24, b: 44, l: 240 },
        paper_bgcolor: 'transparent',
        plot_bgcolor: 'transparent',
        xaxis: { title: { text: 'Net Revenue (£)' }, tickprefix: '£', gridcolor: '#e2e8f0' },
        yaxis: { automargin: true },
      };
      return { data: chartData, layout };
    }

    if (skuView === 'volume') {
      const items = data.top_skus_volume.filter(filterFn).slice(0, 15).reverse();
      const chartData: Data[] = [
        {
          type: 'bar',
          orientation: 'h',
          x: items.map((s) => s.units),
          y: items.map((s) => `${s.StockCode} · ${s.Description.slice(0, 28)}`),
          customdata: items.map((s) => [s.revenue, s.orders, s.units > 0 ? s.revenue / s.units : 0]),
          marker: { color: '#0f766e' },
          hovertemplate:
            '<b>%{y}</b><br>Units Sold: %{x:,}<br>Revenue: £%{customdata[0]:,.2f}<br>Orders: %{customdata[1]:,}<br>Eff. Price: £%{customdata[2]:,.2f}<extra></extra>',
        },
      ];
      const layout: Partial<Layout> = {
        font,
        margin: { t: 14, r: 24, b: 44, l: 240 },
        paper_bgcolor: 'transparent',
        plot_bgcolor: 'transparent',
        xaxis: { title: { text: 'Units Sold' }, gridcolor: '#e2e8f0' },
        yaxis: { automargin: true },
      };
      return { data: chartData, layout };
    }

    const merged = new Map<string, SkuRevenueItem>();
    for (const s of [...data.top_skus_revenue, ...data.top_skus_volume]) {
      const key = `${s.StockCode}|${s.Description}`;
      if (!merged.has(key)) merged.set(key, s);
    }
    const items = Array.from(merged.values()).filter(filterFn);
    const chartData: Data[] = [
      {
        type: 'scatter',
        mode: 'text+markers',
        x: items.map((s) => s.units),
        y: items.map((s) => s.revenue),
        text: items.map((s) => s.StockCode),
        textposition: 'top center',
        textfont: { size: 10, color: '#475569' },
        marker: {
          size: items.map((s) => Math.max(10, Math.min(34, Math.sqrt(s.orders) * 0.75))),
          color: items.map((s) => (s.units > 25000 && s.revenue < 35000 ? '#d97706' : '#1e3a5f')),
          opacity: 0.85,
          line: { color: '#ffffff', width: 1 },
        },
        customdata: items.map((s) => [s.Description, s.orders, s.units > 0 ? s.revenue / s.units : 0]),
        hovertemplate:
          '<b>%{text} — %{customdata[0]}</b><br>Units: %{x:,}<br>Revenue: £%{y:,.2f}<br>Orders: %{customdata[1]:,}<br>Eff. Price: £%{customdata[2]:,.2f}<extra></extra>',
      },
    ];
    const layout: Partial<Layout> = {
      font,
      margin: { t: 20, r: 24, b: 48, l: 72 },
      paper_bgcolor: 'transparent',
      plot_bgcolor: 'transparent',
      xaxis: { title: { text: 'Units Sold' }, gridcolor: '#e2e8f0' },
      yaxis: { title: { text: 'Net Revenue (£)' }, tickprefix: '£', gridcolor: '#e2e8f0' },
    };
    return { data: chartData, layout };
  }, [data.top_skus_revenue, data.top_skus_volume, skuView, excludeNonMerch]);

  const skuTableRows = useMemo(() => {
    const q = skuSearch.trim().toLowerCase();
    const list = data.top_skus_revenue
      .filter((s) => !excludeNonMerch || !NON_MERCH_CODES.has(s.StockCode))
      .map((s) => ({ ...s, effPrice: s.units > 0 ? s.revenue / s.units : 0 }))
      .filter(
        (s) =>
          !q ||
          s.StockCode.toLowerCase().includes(q) ||
          s.Description.toLowerCase().includes(q)
      );

    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv) * dir;
      return ((av as number) - (bv as number)) * dir;
    });
    return list;
  }, [data.top_skus_revenue, excludeNonMerch, skuSearch, sortKey, sortDir]);

  const vipTableRows = useMemo(() => {
    return data.top_10_vips.filter((v) => {
      if (excludeGuestVip && v.CustomerID === 'Guest') return false;
      if (country !== 'All') return v.Country === country;
      if (market === 'United Kingdom') return v.Country === 'United Kingdom';
      if (market === 'International') return v.Country !== 'United Kingdom';
      return true;
    });
  }, [data.top_10_vips, excludeGuestVip, country, market]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'StockCode' || key === 'Description' ? 'asc' : 'desc');
    }
  };

  const resetAll = () => {
    setQuarter('All');
    setMarket('All');
    setCountry('All');
    setExcludeNonMerch(false);
    setExcludeGuestVip(false);
    setSkuSearch('');
  };

  return (
    <div className="space-y-6">
      {/* Filter Toolbar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-semibold text-slate-600">Quarter</span>
          <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200 gap-0.5">
            {(['All', 'Q1', 'Q2', 'Q3', 'Q4'] as QuarterFilter[]).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setQuarter(q)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                  quarter === q
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-semibold text-slate-600">Market</span>
          <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200 gap-0.5">
            {(
              [
                ['All', 'All Markets'],
                ['United Kingdom', 'United Kingdom'],
                ['International', 'International (Ex-UK)'],
              ] as [MarketFilter, string][]
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => {
                  setMarket(val);
                  setCountry(val === 'United Kingdom' ? 'United Kingdom' : 'All');
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                  market === val
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by Country"
            value={country}
            onChange={(e) => {
              const next = e.target.value;
              setCountry(next);
              if (next === 'All') setMarket('All');
              else if (next === 'United Kingdom') setMarket('United Kingdom');
              else setMarket('International');
            }}
            className="text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
          >
            <option value="All">All Countries (38)</option>
            {sortedCountries.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} ({fmtGBP(c.rev).replace(/\.00$/, '')})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={resetAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          <button
            type="button"
            onClick={onAnalyzeWithAi}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Analyze Scope with AI
          </button>
        </div>
      </section>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <article className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="text-xs font-semibold text-slate-500 mb-2">True Net Sales</div>
            <div className="text-2xl font-bold font-mono text-slate-900 tracking-tight mb-1">
              {fmtGBP(kpis.displaySales)}
            </div>
            <div className="text-xs text-slate-500 tabular-nums">
              {fmtInt(kpis.units)} units · {kpis.salesPct.toFixed(1)}% of annual
            </div>
          </div>
          <div className="mt-3 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-slate-900 rounded-full transition-all"
              style={{ width: `${Math.min(100, Math.max(2, kpis.salesPct))}%` }}
            />
          </div>
        </article>

        <article className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="text-xs font-semibold text-slate-500 mb-2">Unique Orders</div>
            <div className="text-2xl font-bold font-mono text-slate-900 tracking-tight mb-1">
              {fmtInt(kpis.displayOrders)}
            </div>
            <div className="text-xs text-slate-500 tabular-nums">
              {kpis.ordersPct.toFixed(1)}% of 19,962 orders
            </div>
          </div>
          <div className="mt-3 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-slate-700 rounded-full transition-all"
              style={{ width: `${Math.min(100, Math.max(2, kpis.ordersPct))}%` }}
            />
          </div>
        </article>

        <article className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="text-xs font-semibold text-slate-500 mb-2">Average Order Value</div>
            <div className="text-2xl font-bold font-mono text-slate-900 tracking-tight mb-1">
              {fmtGBP(kpis.displayAov)}
            </div>
            <div className="text-xs text-slate-500 tabular-nums">
              {isUnfiltered
                ? 'Baseline across 19,962 orders'
                : `${kpis.aovDelta >= 0 ? '+' : '-'}${fmtGBP(Math.abs(kpis.aovDelta))} vs. £533.12 overall`}
            </div>
          </div>
          <div className="mt-3 text-[11px] font-medium text-slate-500 tabular-nums">
            {pulseMetrics.unitsPerOrder.toFixed(1)} avg. units / order
          </div>
        </article>

        <article className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="text-xs font-semibold text-slate-500 mb-2">
              {isUnfiltered ? 'Active Customers' : 'Active Buyer-Months'}
            </div>
            <div className="text-2xl font-bold font-mono text-slate-900 tracking-tight mb-1">
              {isUnfiltered
                ? fmtInt(data.overall.unique_customers)
                : fmtInt(kpis.repeatCustMonths + kpis.onetimeCustMonths)}
            </div>
            <div className="text-xs text-slate-500 tabular-nums">
              {isUnfiltered
                ? `${fmtInt(data.overall.repeat_customer_count)} repeat · ${fmtInt(data.overall.onetime_customer_count)} one-time`
                : `${fmtInt(kpis.repeatCustMonths)} repeat · ${fmtInt(kpis.onetimeCustMonths)} one-time`}
            </div>
          </div>
          <div className="mt-3 text-[11px] font-medium text-slate-500">
            {country !== 'All' ? `Market: ${country}` : market === 'All' ? '38 global markets' : market}
          </div>
        </article>

        <article className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="text-xs font-semibold text-slate-500 mb-2">Repeat Buyer Rev Share</div>
            <div className="text-2xl font-bold font-mono text-teal-700 tracking-tight mb-1">
              {kpis.repeatShare.toFixed(2)}%
            </div>
            <div className="text-xs text-slate-500 tabular-nums">
              {fmtGBP(kpis.repeatRev)} repeat · {fmtGBP(kpis.onetimeRev)} one-time
            </div>
          </div>
          <div className="mt-3 h-1.5 w-full bg-amber-500/30 rounded-full overflow-hidden">
            <div
              className="h-full bg-teal-700 rounded-full transition-all"
              style={{ width: `${Math.min(100, Math.max(2, kpis.repeatShare))}%` }}
            />
          </div>
        </article>
      </section>

      {/* Executive Pulse Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">Peak Month</span>
          <span className="text-xs font-mono font-semibold text-slate-900">
            {pulseMetrics.peakMonth} · {fmtGBP(pulseMetrics.peakMonthRev)}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">Top Market</span>
          <span className="text-xs font-mono font-semibold text-slate-900 truncate">
            {pulseMetrics.topMarket} · {fmtGBP(pulseMetrics.topMarketRev)}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">Peak Window</span>
          <span className="text-xs font-mono font-semibold text-slate-900">
            {pulseMetrics.peakDay} · {pulseMetrics.peakHour}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">Basket Density</span>
          <span className="text-xs font-mono font-semibold text-slate-900">
            {pulseMetrics.unitsPerOrder.toFixed(1)} units / order
          </span>
        </div>
      </section>

      {/* Row 1: Monthly Trend & Retention Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <article className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
          <div className="mb-3">
            <h2 className="text-base font-bold text-slate-900">Monthly Net Revenue &amp; Order Volume Trend</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Filtered dynamically by Quarter and Market. December 2011 reflects partial data through Dec 9.
            </p>
          </div>
          <PlotlyChart data={monthlyChart.data} layout={monthlyChart.layout} className="w-full h-[350px]" />
        </article>

        <article className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
          <div className="mb-3">
            <h2 className="text-base font-bold text-slate-900">Customer Retention Split</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Repeat Buyers vs. One-Time Shoppers: Customer Share (%) vs. Revenue Share (%)
            </p>
          </div>
          <PlotlyChart data={retentionChart.data} layout={retentionChart.layout} className="w-full h-[350px]" />
        </article>
      </section>

      {/* Row 2: Heatmap & International Markets */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <article className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Revenue Spikes by Day of Week &amp; Hour</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Filtered by Quarter across all markets. Zero Saturday orders recorded.
              </p>
            </div>
            <div className="inline-flex bg-slate-100 p-1 rounded-lg border border-slate-200 gap-0.5">
              {(['revenue', 'orders'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setHeatmapMetric(m)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap ${
                    heatmapMetric === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {m === 'revenue' ? 'Revenue (£)' : 'Orders'}
                </button>
              ))}
            </div>
          </div>
          <PlotlyChart data={heatmapChart.data} layout={heatmapChart.layout} className="w-full h-[390px]" />
        </article>

        <article className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">International Markets (Ex-UK) &amp; Geographic Split</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Non-UK wholesale hubs drive 69% higher AOV than domestic UK orders.
              </p>
            </div>
            <div className="inline-flex bg-slate-100 p-1 rounded-lg border border-slate-200 gap-0.5">
              {([
                ['intl', 'Top 10 Ex-UK'],
                ['split', 'UK vs. Ex-UK'],
              ] as const).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setGeoView(v)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap ${
                    geoView === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <PlotlyChart data={geoChart.data} layout={geoChart.layout} className="w-full h-[390px]" />
        </article>
      </section>

      {/* Row 3: Top SKUs */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Top SKUs: Revenue Winners vs. High-Volume Items</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Compare high-margin merchandise winners against low-price high-volume pick items.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={excludeNonMerch}
                onChange={(e) => setExcludeNonMerch(e.target.checked)}
                className="rounded border-slate-300 text-slate-900"
              />
              <span>Exclude Postage &amp; Manual Fees (DOT, POST, M)</span>
            </label>
            <div className="inline-flex bg-slate-100 p-1 rounded-lg border border-slate-200 gap-0.5">
              {([
                ['revenue', 'Top 15 Revenue'],
                ['volume', 'Top 15 Volume'],
                ['scatter', 'Revenue vs. Units'],
              ] as const).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setSkuView(v)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap ${
                    skuView === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <PlotlyChart data={skuChart.data} layout={skuChart.layout} className="w-full h-[400px]" />
      </section>

      {/* Row 4: Searchable Executive Tables */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <article className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Top 25 Revenue SKUs</h2>
              <p className="text-xs text-slate-500 mt-0.5">Live search by StockCode or Description. Click headers to sort.</p>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={skuSearch}
                onChange={(e) => setSkuSearch(e.target.value)}
                placeholder="Search SKU or description..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 w-60"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 text-left font-semibold">#</th>
                  <th className="py-2.5 px-3 text-left font-semibold cursor-pointer" onClick={() => handleSort('StockCode')}>
                    <span className="inline-flex items-center gap-1">StockCode <ArrowUpDown className="w-3 h-3" /></span>
                  </th>
                  <th className="py-2.5 px-3 text-left font-semibold cursor-pointer" onClick={() => handleSort('Description')}>
                    Description
                  </th>
                  <th className="py-2.5 px-3 text-right font-semibold cursor-pointer" onClick={() => handleSort('revenue')}>
                    Revenue
                  </th>
                  <th className="py-2.5 px-3 text-right font-semibold cursor-pointer" onClick={() => handleSort('units')}>
                    Units
                  </th>
                  <th className="py-2.5 px-3 text-right font-semibold cursor-pointer" onClick={() => handleSort('orders')}>
                    Orders
                  </th>
                  <th className="py-2.5 px-3 text-right font-semibold cursor-pointer" onClick={() => handleSort('effPrice')}>
                    Eff. Price
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {skuTableRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No SKUs match your search query.
                    </td>
                  </tr>
                ) : (
                  (() => {
                    const maxSkuRev = Math.max(...skuTableRows.map((r) => r.revenue), 1);
                    return skuTableRows.map((row, idx) => {
                      const barPct = Math.min(100, Math.max(4, (row.revenue / maxSkuRev) * 100));
                      return (
                        <tr key={`${row.StockCode}-${row.Description}`} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-3 font-mono font-semibold text-slate-900">{row.StockCode}</td>
                          <td className="py-2 px-3 text-slate-700">{row.Description}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-900">
                            <div>{fmtGBP(row.revenue)}</div>
                            <div className="mt-1 h-1 w-full bg-slate-100 rounded-full overflow-hidden">
                              <div className="h-full bg-slate-900/75 rounded-full ml-auto" style={{ width: `${barPct}%` }} />
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-700">{fmtInt(row.units)}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-700">{fmtInt(row.orders)}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-600">{fmtGBP(row.effPrice)}</td>
                        </tr>
                      );
                    });
                  })()
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500 mt-2.5">
            Showing {skuTableRows.length} of {data.top_skus_revenue.length} top revenue SKUs.
          </p>
        </article>

        <article className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Top 10 Highest-Value VIP Customers</h2>
              <p className="text-xs text-slate-500 mt-0.5">Filtered by active Market selection.</p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={excludeGuestVip}
                onChange={(e) => setExcludeGuestVip(e.target.checked)}
                className="rounded border-slate-300 text-slate-900"
              />
              <span>Identified Accounts Only</span>
            </label>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 text-left font-semibold">#</th>
                  <th className="py-2.5 px-3 text-left font-semibold">CustomerID</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Country</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Orders</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Total Spend</th>
                  <th className="py-2.5 px-3 text-right font-semibold">AOV</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vipTableRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No global Top 10 VIPs belong to the selected market.
                    </td>
                  </tr>
                ) : (
                  (() => {
                    const maxVipSpend = Math.max(...vipTableRows.map((v) => v.total_spend), 1);
                    return vipTableRows.map((v, idx) => {
                      const barPct = Math.min(100, Math.max(4, (v.total_spend / maxVipSpend) * 100));
                      return (
                        <tr key={`${v.CustomerID}-${v.Country}`} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-3 font-mono font-semibold text-slate-900">{v.CustomerID}</td>
                          <td className="py-2 px-3 text-slate-700">{v.Country}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-700">{fmtInt(v.orders)}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-900">
                            <div>{fmtGBP(v.total_spend)}</div>
                            <div className="mt-1 h-1 w-full bg-slate-100 rounded-full overflow-hidden">
                              <div className="h-full bg-teal-700 rounded-full ml-auto" style={{ width: `${barPct}%` }} />
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-600">
                            {fmtGBP(v.orders > 0 ? v.total_spend / v.orders : 0)}
                          </td>
                        </tr>
                      );
                    });
                  })()
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500 mt-2.5 leading-relaxed">
            Unregistered checkouts without a CustomerID are consolidated under{' '}
            <code className="font-mono">Guest</code> (UK: £1,716,719.45 across 1,374 orders). Toggle
            &ldquo;Identified Accounts Only&rdquo; above to focus on tracked VIP accounts.
          </p>
        </article>
      </section>
    </div>
  );
};
