'use client';

import { useTranslations } from 'next-intl';
import { SummaryCardGrid, SummaryCardItem } from '@/components/accounts/shared/SummaryCardGrid';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { DisplayCurrencyStrategy } from '@/components/transactions/widget-shared';
import type { PayeeDetail } from '@/types/payee';

/** Income/expense totals reduced to the display currency. */
export interface PayeePeriodTotals {
  income: number;
  expenses: number;
  net?: number;
  currency?: string;
  ordinaryTransactionCount?: number;
}

/** The payee's dominant detected cadence, with its latest and previous amounts. */
export interface PayeeRecurringSummary {
  cadence: string;
  amount: number;
  previousAmount: number;
}

interface PayeeSummaryCardsProps {
  detail: PayeeDetail;
  /** Lifetime totals; decides the spending vs income framing. */
  lifetimeTotals: PayeePeriodTotals | null;
  /** Jan 1 to today. */
  thisYearTotals: PayeePeriodTotals | null;
  /** Jan 1 to the same date, one year earlier. */
  lastYearTotals: PayeePeriodTotals | null;
  recurring: PayeeRecurringSummary | null;
  currencyStrategy: DisplayCurrencyStrategy;
  /** True when the summaries span more than one currency (figures converted). */
  isMultiCurrency: boolean;
  missingRatePairs?: string[];
  /** Apply-default-category flow for the Uncategorized card. */
  onUncategorizedClick: () => void;
}

/**
 * The key-figure row. For a payee that mostly pays the user (an employer, a
 * pension), the headline flips from "Spent this year" to "Received this year"
 * -- calling a salary "spending" and colouring it red reads as a bug.
 */
export function PayeeSummaryCards({
  detail,
  lifetimeTotals,
  thisYearTotals,
  lastYearTotals,
  recurring,
  currencyStrategy,
  isMultiCurrency,
  missingRatePairs = [],
  onUncategorizedClick,
}: PayeeSummaryCardsProps) {
  const t = useTranslations('payeeDetail');
  const tBills = useTranslations('bills');
  const { formatCurrency, formatSignedPercent, formatNumber } = useNumberFormat();
  const { formatDate } = useDateFormat();

  const { stats, payee } = detail;
  const displayCurrency = currencyStrategy.displayCurrency;

  const isIncomePayee =
    lifetimeTotals !== null && lifetimeTotals.income > lifetimeTotals.expenses;

  // Year-over-year, same window: Jan 1 to today vs Jan 1 to today last year.
  const yoyNote = (thisYear: number | null, lastYear: number | null) => {
    if (thisYear === null || lastYear === null || thisYearTotals?.currency !== lastYearTotals?.currency) return undefined;
    if (lastYear === 0) {
      return thisYear === 0 ? undefined : t('summary.vsLastYearNew');
    }
    const percent = ((thisYear - lastYear) / lastYear) * 100;
    return t('summary.vsLastYear', { percent: formatSignedPercent(percent) });
  };

  const ordinaryCount = lifetimeTotals?.ordinaryTransactionCount;
  const averageTransaction =
    lifetimeTotals !== null && ordinaryCount !== undefined && ordinaryCount > 0
      ? (lifetimeTotals.income + lifetimeTotals.expenses) / ordinaryCount
      : null;

  const firstYear = stats.firstTransactionDate?.slice(0, 4) ?? null;

  const priceChangeNote = (() => {
    if (!recurring || recurring.previousAmount === recurring.amount) return undefined;
    const key = recurring.amount > recurring.previousAmount ? 'summary.priceUp' : 'summary.priceDown';
    return t(key, {
      amount: formatCurrency(recurring.previousAmount, displayCurrency),
    });
  })();

  const convertedNote = isMultiCurrency
    ? t('summary.convertedNote', { currency: displayCurrency })
    : undefined;

  const movementCard = (field: 'income' | 'expenses'): SummaryCardItem => {
    const thisYear = thisYearTotals?.[field] ?? null;
    const lastYear = lastYearTotals?.[field] ?? null;
    return {
      label: t(field === 'income' ? 'summary.receivedThisYear' : 'summary.spentThisYear'),
      value: thisYear !== null ? formatCurrency(thisYear, thisYearTotals?.currency ?? displayCurrency) : '—',
      valueClass: field === 'income' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400',
      note: yoyNote(thisYear, lastYear) ?? convertedNote,
    };
  };
  const cards: SummaryCardItem[] = [
    ...(isIncomePayee && !thisYearTotals?.expenses ? [] : [movementCard('expenses')]),
    ...(isIncomePayee || thisYearTotals?.income ? [movementCard('income')] : []),
    {
      label: t('summary.averageTransaction'),
      value:
        averageTransaction !== null
          ? formatCurrency(averageTransaction, lifetimeTotals?.currency ?? displayCurrency)
          : '—',
      note: convertedNote,
    },
    {
      label: t('summary.transactions'),
      value: formatNumber(stats.transactionCount, 0),
      note: firstYear ? t('summary.sinceYear', { year: firstYear }) : undefined,
    },
    {
      label: t('summary.lastTransaction'),
      value: stats.lastTransactionDate ? formatDate(stats.lastTransactionDate) : '—',
    },
  ];

  if (recurring) {
    cards.push({
      label: t('summary.recurring'),
      value: t('summary.recurringValue', {
        cadence: t(`cadence.${recurring.cadence}`),
        amount: formatCurrency(recurring.amount, displayCurrency),
      }),
      note: priceChangeNote,
    });
  }

  if (stats.uncategorizedCount > 0) {
    cards.push({
      label: t('summary.uncategorized'),
      value: formatNumber(stats.uncategorizedCount, 0),
      valueClass: 'text-yellow-600 dark:text-yellow-400',
      note: payee.defaultCategoryId
        ? t('summary.uncategorizedApply')
        : t('summary.uncategorizedSetDefault'),
      onClick: onUncategorizedClick,
    });
  }

  return (
    <>
      {missingRatePairs.length > 0 && (
        <p className="text-sm text-gray-600 dark:text-gray-400">{tBills('page.summaryNetMissingRates', { currencies: missingRatePairs.join(', ') })}</p>
      )}
      <SummaryCardGrid cards={cards} className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4" />
    </>
  );
}
