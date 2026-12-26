import apiClient from './api';
import {
  SpendingByCategoryResponse,
  SpendingByPayeeResponse,
  IncomeBySourceResponse,
  MonthlySpendingTrendResponse,
  IncomeVsExpensesResponse,
  ReportQueryParams,
  YearOverYearResponse,
  WeekendVsWeekdayResponse,
  SpendingAnomaliesResponse,
  TaxSummaryResponse,
  RecurringExpensesResponse,
  BillPaymentHistoryResponse,
  UncategorizedTransactionsResponse,
  DuplicateTransactionsResponse,
  MonthlyCategoryBreakdownResponse,
} from '@/types/built-in-reports';
import { MonthlyComparisonResponse } from '@/types/monthly-comparison';

import { IncompleteReportFx } from './report-fx';

async function readOrdinaryReport<T>(path: string, params: ReportQueryParams | { month: string }): Promise<T> {
  const { data } = await apiClient.get<T & { fxComplete?: boolean; missingRatePairs?: string[] }>(`/built-in-reports/${path}`, { params });
  if (data.fxComplete === false) throw new IncompleteReportFx(data.missingRatePairs ?? []);
  return data;
}

export const builtInReportsApi = {
  getSpendingByCategory: async (
    params: ReportQueryParams,
  ): Promise<SpendingByCategoryResponse> => {
    return readOrdinaryReport('spending-by-category', params);
  },

  getSpendingByPayee: async (
    params: ReportQueryParams,
  ): Promise<SpendingByPayeeResponse> => {
    return readOrdinaryReport('spending-by-payee', params);
  },

  getIncomeBySource: async (
    params: ReportQueryParams,
  ): Promise<IncomeBySourceResponse> => {
    return readOrdinaryReport('income-by-source', params);
  },

  getMonthlySpendingTrend: async (
    params: ReportQueryParams,
  ): Promise<MonthlySpendingTrendResponse> => {
    return readOrdinaryReport('monthly-spending-trend', params);
  },

  getIncomeVsExpenses: async (
    params: ReportQueryParams,
  ): Promise<IncomeVsExpensesResponse> => {
    return readOrdinaryReport('income-vs-expenses', params);
  },

  getCashFlow: async (
    params: ReportQueryParams,
  ): Promise<IncomeVsExpensesResponse> => {
    return readOrdinaryReport('cash-flow', params);
  },

  getYearOverYear: async (
    yearsToCompare: number = 2,
  ): Promise<YearOverYearResponse> => {
    const response = await apiClient.get<YearOverYearResponse>(
      '/built-in-reports/year-over-year',
      { params: { yearsToCompare } },
    );
    return response.data;
  },

  getWeekendVsWeekday: async (
    params: ReportQueryParams,
  ): Promise<WeekendVsWeekdayResponse> => {
    const response = await apiClient.get<WeekendVsWeekdayResponse>(
      '/built-in-reports/weekend-vs-weekday',
      { params },
    );
    return response.data;
  },

  getSpendingAnomalies: async (
    threshold: number = 2,
  ): Promise<SpendingAnomaliesResponse> => {
    const response = await apiClient.get<SpendingAnomaliesResponse>(
      '/built-in-reports/spending-anomalies',
      { params: { threshold } },
    );
    return response.data;
  },

  getTaxSummary: async (
    year: number,
  ): Promise<TaxSummaryResponse> => {
    const response = await apiClient.get<TaxSummaryResponse>(
      '/built-in-reports/tax-summary',
      { params: { year } },
    );
    return response.data;
  },

  getRecurringExpenses: async (
    minOccurrences: number = 3,
  ): Promise<RecurringExpensesResponse> => {
    const response = await apiClient.get<RecurringExpensesResponse>(
      '/built-in-reports/recurring-expenses',
      { params: { minOccurrences } },
    );
    return response.data;
  },

  getBillPaymentHistory: async (
    params: ReportQueryParams,
  ): Promise<BillPaymentHistoryResponse> => {
    const response = await apiClient.get<BillPaymentHistoryResponse>(
      '/built-in-reports/bill-payment-history',
      { params },
    );
    return response.data;
  },

  getUncategorizedTransactions: async (
    params: ReportQueryParams & { limit?: number },
  ): Promise<UncategorizedTransactionsResponse> => {
    const response = await apiClient.get<UncategorizedTransactionsResponse>(
      '/built-in-reports/uncategorized-transactions',
      { params },
    );
    return response.data;
  },

  getDuplicateTransactions: async (
    params: ReportQueryParams & { sensitivity?: 'high' | 'medium' | 'low' },
  ): Promise<DuplicateTransactionsResponse> => {
    const response = await apiClient.get<DuplicateTransactionsResponse>(
      '/built-in-reports/duplicate-transactions',
      { params },
    );
    return response.data;
  },

  getMonthlyComparison: async (
    month: string,
  ): Promise<MonthlyComparisonResponse> => {
    return readOrdinaryReport('monthly-comparison', { month });
  },

  getMonthlyCategoryBreakdown: async (
    params: ReportQueryParams,
  ): Promise<MonthlyCategoryBreakdownResponse> => {
    const response = await apiClient.get<MonthlyCategoryBreakdownResponse>(
      '/built-in-reports/monthly-category-breakdown',
      { params },
    );
    return response.data;
  },
};
