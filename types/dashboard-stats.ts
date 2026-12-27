/**
 * Dashboard Statistics Types
 */

export interface ComparisonData {
  yesterdayTotal: number;
  changePercent: number;
  trend: "up" | "down" | "neutral";
}

export interface StatData {
  label: string;
  total: number;
  rate: number;
}

export interface DashboardStats {
  sent: StatData;
  delivered: StatData;
  read: StatData;
  failed: StatData;
  comparison: ComparisonData | null;
}
