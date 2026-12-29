import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/render';
import { ExpensesPieChart } from './ExpensesPieChart';

const { request, push } = vi.hoisted(() => ({ request: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/transactions', () => ({ transactionsApi: { getOrdinaryCategoryBreakdown: request } }));
vi.mock('@/hooks/useWidgetConfig', () => ({
  useWidgetConfig: () => ({ config: { range: '1m', accountIds: ['one', 'two'] }, updateConfig: vi.fn() }),
}));
vi.mock('@/lib/date-range', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/date-range')>(),
  resolveRangePreset: () => ({ start: '2026-02-17', end: '2026-03-17' }),
}));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => children,
  PieChart: ({ children }: { children: React.ReactNode }) => <div data-testid="pie-chart">{children}</div>,
  Pie: ({ data }: { data: { name: string }[] }) => <div data-testid="slices">{data.map((item) => item.name).join(',')}</div>,
  Cell: () => null,
  Tooltip: () => null,
}));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults(), formatCurrencyCompact: (n: number, currency: string) => `${currency} ${n}` }) };
});

const result = {
  currency: 'CAD', fxComplete: true, missingRatePairs: [], totalSpending: 50,
  categories: [
    { categoryId: 'food', categoryName: 'Food', netSpend: 80 },
    { categoryId: 'travel', categoryName: 'Travel', netSpend: -30 },
  ],
};

function renderChart() {
  return render(<ExpensesPieChart accounts={[]} categories={[]} isLoading={false} />);
}

describe('ExpensesPieChart', () => {
  beforeEach(() => {
    request.mockReset();
    push.mockClear();
  });

  it('uses the backend net total and shows signed categories without drawing negative slices', async () => {
    request.mockResolvedValue(result);
    renderChart();
    expect(await screen.findByText('CAD 50')).toBeInTheDocument();
    expect(screen.getByText('CAD -30')).toBeInTheDocument();
    expect(screen.getByTestId('slices')).toHaveTextContent(/^Food$/);
    fireEvent.click(screen.getByRole('button', { name: /travel/i }));
    expect(request).toHaveBeenCalledWith({ startDate: '2026-02-17', endDate: '2026-03-17', accountIds: ['one', 'two'] });
    expect(push).toHaveBeenCalledWith('/transactions?categoryIds=travel&endDate=2026-03-17&startDate=2026-02-17&accountIds=one%2Ctwo');
  });

  it('withholds the chart and totals when the backend reports missing FX', async () => {
    request.mockResolvedValue({ ...result, fxComplete: false, totalSpending: null, missingRatePairs: ['USD->CAD'] });
    renderChart();
    expect(await screen.findByText(/USD->CAD/)).toBeInTheDocument();
    expect(screen.queryByTestId('pie-chart')).not.toBeInTheDocument();
    expect(screen.queryByText('Total')).not.toBeInTheDocument();
  });

  it('shows loading and does not confuse a request error with an empty report', async () => {
    request.mockRejectedValue(new Error('test outage'));
    renderChart();
    expect(document.querySelector('.animate-pulse')).toBeInTheDocument();
    expect(await screen.findByText(/failed to load report data/i)).toBeInTheDocument();
    expect(screen.queryByText('No expense data for this period.')).not.toBeInTheDocument();
  });
});
