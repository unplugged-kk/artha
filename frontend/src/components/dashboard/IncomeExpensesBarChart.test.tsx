import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@/test/render';
import { IncomeExpensesBarChart } from './IncomeExpensesBarChart';

const { request, push, config, chart } = vi.hoisted(() => ({
  request: vi.fn(), push: vi.fn(), config: { range: '1m', accountIds: ['one'] }, chart: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/transactions', () => ({ transactionsApi: { getOrdinaryPeriodSeries: request } }));
vi.mock('@/hooks/useWidgetConfig', () => ({ useWidgetConfig: () => ({ config, updateConfig: vi.fn() }) }));
vi.mock('@/lib/date-range', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/date-range')>(),
  resolveRangePreset: () => ({ start: '2026-02-17', end: '2026-03-17' }),
}));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => children,
  BarChart: ({ children, data }: { children: React.ReactNode; data: unknown[] }) => {
    chart(data);
    return <div data-testid="bar-chart">{children}</div>;
  },
  Bar: ({ dataKey, onClick }: { dataKey: string; onClick: (event: { payload: unknown }) => void }) => (
    <button data-testid={dataKey} onClick={() => onClick({ payload: chart.mock.lastCall?.[0][0] })} />
  ),
  XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Tooltip: () => null, Legend: () => null,
}));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults(), formatCurrencyCompact: (n: number, currency: string) => `${currency} ${n}` }) };
});

const result = {
  currency: 'CAD', fxComplete: true, missingRatePairs: [],
  totals: { ordinaryIncome: 200.75, ordinaryExpenses: -30, netOrdinaryCashFlow: 230.75, unclassifiedCredits: 1000 },
  series: [{ period: '2026-02-16', startDate: '2026-02-17', endDate: '2026-02-22', ordinaryIncome: 40.25, ordinaryExpenses: -12.5 }],
};

function renderChart() {
  return render(<IncomeExpensesBarChart accounts={[]} isLoading={false} />);
}

describe('IncomeExpensesBarChart', () => {
  beforeEach(() => {
    request.mockReset();
    push.mockClear();
    chart.mockClear();
    config.range = '1m';
  });

  it('renders authoritative signed buckets and totals and drills into clipped dates and selected accounts', async () => {
    request.mockResolvedValue(result);
    renderChart();
    expect(await screen.findByText('CAD 200.75')).toBeInTheDocument();
    expect(screen.getByText('CAD -30')).toBeInTheDocument();
    expect(screen.getByText('CAD 230.75')).toBeInTheDocument();
    expect(screen.queryByText('CAD 1000')).not.toBeInTheDocument();
    expect(chart.mock.lastCall?.[0][0]).toMatchObject(result.series[0]);
    fireEvent.click(screen.getByTestId('ordinaryExpenses'));
    expect(request).toHaveBeenCalledWith({ startDate: '2026-02-17', endDate: '2026-03-17', accountIds: ['one'] }, 'week');
    expect(push).toHaveBeenCalledWith('/transactions?startDate=2026-02-17&endDate=2026-02-22&categoryType=expense&accountIds=one');
  });

  it('requests monthly values for longer windows', async () => {
    config.range = '3m';
    request.mockResolvedValue({ ...result, series: [] });
    renderChart();
    expect(await screen.findByTestId('bar-chart')).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ accountIds: ['one'] }), 'month');
  });

  it('withholds values and names the missing pair when FX is incomplete', async () => {
    request.mockResolvedValue({ ...result, fxComplete: false, missingRatePairs: ['EUR->CAD'] });
    renderChart();
    expect(await screen.findByText(/EUR->CAD/)).toBeInTheDocument();
    expect(screen.queryByTestId('bar-chart')).not.toBeInTheDocument();
    expect(screen.queryByText('CAD 200.75')).not.toBeInTheDocument();
  });

  it('renders a skeleton before surfacing a backend error', async () => {
    request.mockRejectedValue(new Error('test outage'));
    renderChart();
    expect(document.querySelector('.animate-pulse')).toBeInTheDocument();
    expect(await screen.findByText(/failed to load report data/i)).toBeInTheDocument();
    expect(screen.queryByTestId('bar-chart')).not.toBeInTheDocument();
  });
});
