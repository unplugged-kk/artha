'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';
import { Account } from '@/types/account';
import { Category } from '@/types/category';
import { transactionsApi } from '@/lib/transactions';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useReportData } from '@/hooks/useReportData';
import { useWidgetConfig } from '@/hooks/useWidgetConfig';
import { resolveRangePreset } from '@/lib/date-range';
import { CHART_COLOURS } from '@/lib/chart-colours';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { ReportAccountMultiSelect } from '@/components/reports/ReportAccountMultiSelect';
import { WidgetCard, WidgetConfigRow, WidgetMessage } from './WidgetCard';
import { EXPENSES_PIE_DEFAULT, SPENDING_RANGES, RangeAccountsConfig } from './widget-config';

const WIDGET_ID = 'expenses-pie';

interface ExpensesPieChartProps {
  accounts: Account[];
  categories: Category[];
  isLoading: boolean;
}

export function ExpensesPieChart({ accounts, categories, isLoading }: ExpensesPieChartProps) {
  const t = useTranslations('dashboard');
  const report = useTranslations('reports');
  const bills = useTranslations('bills');
  const router = useRouter();
  const { formatCurrencyCompact: formatCurrency } = useNumberFormat();
  const { config, updateConfig } = useWidgetConfig<RangeAccountsConfig>(WIDGET_ID, EXPENSES_PIE_DEFAULT);
  const { start, end } = useMemo(() => resolveRangePreset(config.range), [config.range]);
  const accountIdsKey = config.accountIds.join(',');
  const requestKey = JSON.stringify([start, end, accountIdsKey]);
  const { data, dataKey, error, isLoading: dataLoading } = useReportData(
    () => transactionsApi.getOrdinaryCategoryBreakdown({
      startDate: start || undefined,
      endDate: end,
      accountIds: config.accountIds.length ? config.accountIds : undefined,
    }),
    [requestKey],
    { requestKey },
  );
  const breakdown = dataKey === requestKey ? data : null;
  const categoryColours = new Map(categories.map((c) => [c.id, c.effectiveColor ?? c.color]));
  const entries = (breakdown?.categories ?? []).flatMap((category, index) => {
    if (category.netSpend === null || category.netSpend === 0) return [];
    const id = category.categoryId ?? 'uncategorized';
    return [{
      id,
      name: category.categoryId ? category.categoryName : t('expensesPieChart.uncategorized'),
      value: category.netSpend,
      colour: categoryColours.get(id) || category.color || CHART_COLOURS[index % CHART_COLOURS.length],
    }];
  });
  // A pie cannot plot negative slices. List excess refunds beside their signed value instead.
  const slices = entries.filter((item) => item.value > 0);
  const handleCategoryClick = (id: string) => {
    const params = new URLSearchParams({ categoryIds: id, endDate: end });
    if (start) params.set('startDate', start);
    if (accountIdsKey) params.set('accountIds', accountIdsKey);
    router.push(`/transactions?${params}`);
  };

  return (
    <WidgetCard
      title={t('expensesPieChart.title')}
      widgetId={WIDGET_ID}
      configTitle={t('expensesPieChart.title')}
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
        <div className="h-64 flex items-center justify-center">
          <div className="animate-pulse w-48 h-48 rounded-full bg-gray-200 dark:bg-gray-700" />
        </div>
      ) : error ? (
        <WidgetMessage>{report('error.defaultMessage')}</WidgetMessage>
      ) : breakdown && !breakdown.fxComplete ? (
        <WidgetMessage>{bills('page.summaryNetMissingRates', { currencies: breakdown.missingRatePairs.join(', ') })}</WidgetMessage>
      ) : !breakdown ? null : entries.length === 0 ? (
        <WidgetMessage>{t('expensesPieChart.empty')}</WidgetMessage>
      ) : (
        <>
          {slices.length > 0 && (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <PieChart>
                  <Pie data={slices} cx="50%" cy="50%" innerRadius={50} outerRadius={80} paddingAngle={2} dataKey="value" nameKey="name" cursor="pointer" onClick={(item) => handleCategoryClick(item.id)}>
                    {slices.map((item) => <Cell key={item.id} fill={item.colour} />)}
                  </Pie>
                  <Tooltip formatter={(value) => typeof value === 'number' ? formatCurrency(value, breakdown.currency) : value} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1.5">
            {entries.map((item) => (
              <button key={item.id} onClick={() => handleCategoryClick(item.id)} className="flex items-center gap-2 text-sm text-left hover:underline cursor-pointer">
                <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: item.colour }} />
                <span className="text-gray-600 dark:text-gray-400 truncate">{item.name}</span>
                <span>{formatCurrency(item.value, breakdown.currency)}</span>
              </button>
            ))}
          </div>
          {breakdown.totalSpending !== null && (
            <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 text-center flex-shrink-0">
              <div className="text-sm text-gray-500 dark:text-gray-400">{t('expensesPieChart.total')}</div>
              <div className="font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(breakdown.totalSpending, breakdown.currency)}</div>
            </div>
          )}
        </>
      )}
    </WidgetCard>
  );
}
