'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { chartColors } from '@/lib/chart-colors';
import { gainLossColor } from '@/lib/format';
import { Account } from '@/types/account';
import { parseLocalDate } from '@/lib/utils';
import { transactionsApi } from '@/lib/transactions';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useReportData } from '@/hooks/useReportData';
import { useWidgetConfig } from '@/hooks/useWidgetConfig';
import { resolveRangePreset } from '@/lib/date-range';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { ReportAccountMultiSelect } from '@/components/reports/ReportAccountMultiSelect';
import { WidgetCard, WidgetConfigRow, WidgetMessage } from './WidgetCard';
import { INCOME_EXPENSES_DEFAULT, SPENDING_RANGES, RangeAccountsConfig } from './widget-config';

const WIDGET_ID = 'income-expenses';

interface IncomeExpensesBarChartProps {
  accounts: Account[];
  isLoading: boolean;
}

export function IncomeExpensesBarChart({ accounts, isLoading }: IncomeExpensesBarChartProps) {
  const t = useTranslations('dashboard');
  const report = useTranslations('reports');
  const bills = useTranslations('bills');
  const router = useRouter();
  const { formatDate } = useDateFormat();
  const formatChartDate = useChartDateFormat();
  const { formatCurrencyCompact: formatCurrency, formatCurrencyAxis } = useNumberFormat();
  const { config, updateConfig } = useWidgetConfig<RangeAccountsConfig>(WIDGET_ID, INCOME_EXPENSES_DEFAULT);
  const isWeekly = config.range === '1m';
  const { start, end } = useMemo(
    () => resolveRangePreset(config.range, { alignment: isWeekly ? 'day' : 'month' }),
    [config.range, isWeekly],
  );
  const accountIdsKey = config.accountIds.join(',');
  const requestKey = JSON.stringify([start, end, accountIdsKey, isWeekly]);
  const { data, dataKey, error, isLoading: dataLoading } = useReportData(
    () => transactionsApi.getOrdinaryPeriodSeries({
      startDate: start || undefined,
      endDate: end,
      accountIds: config.accountIds.length ? config.accountIds : undefined,
    }, isWeekly ? 'week' : 'month'),
    [requestKey],
    { requestKey },
  );
  const series = dataKey === requestKey ? data : null;
  const chartData = (series?.series ?? []).map((point) => ({
    ...point,
    label: isWeekly ? formatDate(parseLocalDate(point.period)) : formatChartDate(parseLocalDate(`${point.period}-01`), 'MMM yyyy'),
  }));
  const handleBarClick = (categoryType: 'income' | 'expense') => (event: { payload?: { startDate: string; endDate: string } }) => {
    const { startDate, endDate } = event.payload ?? {};
    if (!startDate || !endDate) return;
    const params = new URLSearchParams({ startDate, endDate, categoryType });
    if (accountIdsKey) params.set('accountIds', accountIdsKey);
    router.push(`/transactions?${params}`);
  };

  return (
    <WidgetCard
      title={t('incomeExpenses.title')}
      widgetId={WIDGET_ID}
      configTitle={t('incomeExpenses.title')}
      configControls={(
        <>
          <WidgetConfigRow label={t('widgets.timeframe')}>
            <DateRangeSelector ranges={SPENDING_RANGES} value={config.range} onChange={(range) => updateConfig({ range })} size="sm" />
          </WidgetConfigRow>
          <WidgetConfigRow label={t('widgets.accounts')}>
            <ReportAccountMultiSelect accounts={accounts} value={config.accountIds} onChange={(accountIds) => updateConfig({ accountIds })} filter={(account) => account.accountSubType !== 'INVESTMENT_BROKERAGE'} className="w-full" />
          </WidgetConfigRow>
        </>
      )}
      headerRight={<span className="text-sm text-gray-500 dark:text-gray-400">{t(`widgets.rangeLabels.${config.range}` as Parameters<typeof t>[0])}</span>}
    >
      {isLoading || dataLoading ? (
        <div className="flex-1 min-h-[16rem] animate-pulse rounded-md bg-gray-100 dark:bg-gray-700/50" />
      ) : error ? (
        <WidgetMessage>{report('error.defaultMessage')}</WidgetMessage>
      ) : series && !series.fxComplete ? (
        <WidgetMessage>{bills('page.summaryNetMissingRates', { currencies: series.missingRatePairs.join(', ') })}</WidgetMessage>
      ) : !series ? null : (
        <>
          <div className="flex-1 min-h-[16rem]">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart data={chartData} barGap={4} margin={{ top: 5, right: 5, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                <XAxis dataKey="label" tick={{ fill: chartColors.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: chartColors.grid }} />
                <YAxis tick={{ fill: chartColors.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: chartColors.grid }} tickFormatter={(value) => formatCurrencyAxis(value, series.currency)} />
                <Tooltip formatter={(value) => typeof value === 'number' ? formatCurrency(value, series.currency) : value} />
                <Legend wrapperStyle={{ paddingTop: '1rem' }} />
                <Bar dataKey="ordinaryIncome" name={t('incomeExpenses.income')} fill={chartColors.income} maxBarSize={40} cursor="pointer" onClick={handleBarClick('income')} />
                <Bar dataKey="ordinaryExpenses" name={t('incomeExpenses.expenses')} fill={chartColors.expense} maxBarSize={40} cursor="pointer" onClick={handleBarClick('expense')} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="pt-4 border-t border-gray-200 dark:border-gray-700 grid grid-cols-3 gap-4 text-center flex-shrink-0">
            {([
              [t('incomeExpenses.income'), series.totals.ordinaryIncome, 'text-green-600 dark:text-green-400'],
              [t('incomeExpenses.expenses'), series.totals.ordinaryExpenses, 'text-red-600 dark:text-red-400'],
              [t('incomeExpenses.net'), series.totals.netOrdinaryCashFlow, gainLossColor(series.totals.netOrdinaryCashFlow ?? 0)],
            ] as const).map(([label, value, colour]) => (
              <div key={label}>
                <div className="text-sm text-gray-500 dark:text-gray-400">{label}</div>
                <div className={`font-semibold ${colour}`}>{value === null ? bills('page.summaryAmountUnavailable') : formatCurrency(value, series.currency)}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </WidgetCard>
  );
}
