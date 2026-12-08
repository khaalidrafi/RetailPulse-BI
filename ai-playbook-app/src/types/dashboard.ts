export type QuarterFilter = 'All' | 'Q1' | 'Q2' | 'Q3' | 'Q4';
export type MarketFilter = 'All' | 'United Kingdom' | 'International';
export type FocusFilter = 'balanced' | 'inventory' | 'retention' | 'international';

export interface OverallMetrics {
  cleaned_rows: number;
  net_sales: number;
  unique_orders: number;
  unique_customers: number;
  aov: number;
  repeat_customer_count: number;
  onetime_customer_count: number;
  repeat_revenue: number;
  onetime_revenue: number;
}

export interface DataSlice {
  Quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  Month: string;
  Country: string;
  BuyerType: 'Repeat' | 'One-Time' | 'Guest';
  revenue: number;
  orders: number;
  customers: number;
  units: number;
}

export interface DayHourSlice {
  Quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  DayOfWeek: string;
  Hour: number;
  revenue: number;
  orders: number;
}

export interface SkuRevenueItem {
  StockCode: string;
  Description: string;
  revenue: number;
  units: number;
  orders: number;
}

export interface SkuVolumeItem {
  StockCode: string;
  Description: string;
  units: number;
  revenue: number;
  orders: number;
}

export interface VipCustomerItem {
  CustomerID: string;
  Country: string;
  total_spend: number;
  orders: number;
  units: number;
}

export interface DashboardData {
  overall: OverallMetrics;
  slices: DataSlice[];
  day_hour: DayHourSlice[];
  top_skus_revenue: SkuRevenueItem[];
  top_skus_volume: SkuVolumeItem[];
  top_10_vips: VipCustomerItem[];
}

export interface AiRecommendationItem {
  priority: string;
  category: string;
  title: string;
  keyMetric: string;
  rationale: string;
  nextStep: string;
}

export interface AiRecommendationsResponse {
  generatedAt: string;
  generatedBy: string;
  focus: FocusFilter;
  scope: {
    quarter: QuarterFilter;
    market: MarketFilter;
    country: string;
  };
  computedSnapshot: {
    netSalesGBP: number;
    uniqueOrders: number;
    aovGBP: number;
    unitsSold: number;
    repeatRevenueGBP: number;
    onetimeRevenueGBP: number;
    repeatRevenueSharePct: number;
    shareOfTotalAnnualSalesPct: number;
  };
  executiveSummary: string;
  recommendations: AiRecommendationItem[];
}
