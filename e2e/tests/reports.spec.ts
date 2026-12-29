import { test, expect } from '../fixtures';
import { createAccount, createCategory, createCustomReport, createTransaction } from '../helpers/factories';
import { uniqueId } from '../helpers/api';

// Reports, insights, and the dashboard net-worth roll-up. The built-in report
// catalogue is static, so the list/open coverage is deterministic. The custom
// report builder and Monte-Carlo projection are deferred (see ROADMAP Phase
// 2.3); this asserts the catalogue, opening a report, the net-worth surface,
// and the insights page.
test.describe('Reports & analytics', () => {
  test('lists the built-in report catalogue', async ({ authedPage: page }) => {
    await page.goto('/reports');

    await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
    await expect(page.getByText('Spending by Category').first()).toBeVisible();
    await expect(page.getByText('Income vs Expenses').first()).toBeVisible();
    await expect(page.getByText('Net Worth Over Time').first()).toBeVisible();
  });

  test('opens a built-in report', async ({ authedPage: page }) => {
    await page.goto('/reports');

    // Report cards are buttons whose accessible name includes the report title.
    await page
      .getByRole('button', { name: /Spending by Category/i })
      .first()
      .click();

    // Lands on the report's own route, whose header echoes the report name.
    await page.waitForURL(/\/reports\/spending-by-category/);
    await expect(
      page.getByRole('heading', { name: 'Spending by Category' }),
    ).toBeVisible();
  });

  test('renders the net-worth report', async ({ authedPage: page }) => {
    await page.goto('/reports/net-worth');

    await expect(
      page.getByRole('heading', { name: 'Net Worth Over Time' }),
    ).toBeVisible({ timeout: 15000 });
  });

  test('renders the Monte-Carlo simulation report', async ({ authedPage: page }) => {
    // The heavy projection component is lazy-loaded under Suspense; the route's
    // header renders immediately, so this is a deterministic render smoke.
    // Driving the projection inputs is deferred (see ROADMAP Phase 2.3).
    await page.goto('/reports/monte-carlo-simulation');

    await expect(
      page.getByRole('heading', { name: 'Monte Carlo Simulation' }),
    ).toBeVisible({ timeout: 15000 });
  });

  test('shows a net-worth surface on the dashboard', async ({
    authedPage: page,
    api,
  }) => {
    // Seed an asset and a liability so net worth has something to roll up.
    await createAccount(api, {
      name: `Savings ${uniqueId()}`,
      accountType: 'SAVINGS',
      openingBalance: 5000,
    });
    await createAccount(api, {
      name: `Chequing ${uniqueId()}`,
      accountType: 'CHEQUING',
      openingBalance: 800,
    });

    await page.goto('/dashboard');

    await expect(page.getByText('Net Worth').first()).toBeVisible({
      timeout: 15000,
    });
  });

  test('uses ordinary cash for dashboard spending and carries the query window into the register', async ({ authedPage: page, api }) => {
    const { defaultCurrency: currencyCode } = await api.get<{ defaultCurrency: string }>('/users/preferences');
    const account = await createAccount(api, { currencyCode });
    const category = await createCategory(api, { name: `Spending ${uniqueId()}` });
    const transactionDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    for (const [amount, status] of [[-125, undefined], [40, undefined], [-900, 'VOID']] as const) {
      await createTransaction(api, { accountId: account.id, categoryId: category.id, currencyCode, transactionDate, amount, status });
    }

    const ordinaryResponse = page.waitForResponse((response) =>
      response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/transactions/ordinary-category-breakdown'),
    );
    await page.goto('/dashboard');
    const response = await ordinaryResponse;
    expect(response.ok()).toBe(true);
    const { categories, fxComplete, totalSpending } = await response.json();
    expect(fxComplete).toBe(true);
    expect(totalSpending).toBe(85);
    expect(categories).toContainEqual(expect.objectContaining({ categoryId: category.id, netSpend: 85 }));
    const categoryButton = page.getByRole('button', { name: new RegExp(category.name) });
    await expect(categoryButton).toContainText('85');
    await categoryButton.click();
    const original = new URL(response.url()).searchParams;
    await expect(page).toHaveURL((url) => url.pathname === '/transactions'
      && url.searchParams.get('categoryIds') === category.id
      && ['startDate', 'endDate', 'accountIds'].every((key) => url.searchParams.get(key) === original.get(key)));
  });

  test('renders the insights page', async ({ authedPage: page }) => {
    await page.goto('/insights');

    await expect(
      page.getByRole('heading', { name: 'Spending Insights' }),
    ).toBeVisible();
  });

  test('opens a seeded custom report', async ({ authedPage: page, api }) => {
    const report = await createCustomReport(api, { name: `Custom ${uniqueId()}` });

    await page.goto(`/reports/custom/${report.id}`);

    await expect(page.getByRole('heading', { name: report.name })).toBeVisible({
      timeout: 15000,
    });
  });

  test('creates a custom report through the builder', async ({ authedPage: page }) => {
    // Only the name is required; every other builder field defaults. On save
    // the app routes to the new report's viewer, whose header echoes the name.
    const name = `Built ${uniqueId()}`;

    await page.goto('/reports/custom/new');
    await page.getByLabel('Report Name').fill(name);
    await page.getByRole('button', { name: 'Create Report' }).click();

    await page.waitForURL(/\/reports\/custom\/[\w-]+$/);
    await expect(page.getByRole('heading', { name })).toBeVisible({
      timeout: 15000,
    });
  });
});
