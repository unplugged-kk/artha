import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// Runs the suite against an already running stack (native install or any URL).
// Both required engines are first-class projects: the release gate runs
// chromium AND firefox and fails when either is missing.
//   BASE_URL=http://localhost:3000 PROJECT=chromium \
//     npx playwright test --config playwright.local.config.ts
// PROJECT accepts chromium, firefox, or a comma-separated list for both.
const executablePath = process.env.CHROMIUM_PATH || undefined;
const requested = (process.env.PROJECT || 'chromium')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);

const all = [
  {
    name: 'chromium',
    use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } },
  },
  {
    name: 'firefox',
    use: { ...devices['Desktop Firefox'] },
  },
];

const unknown = requested.filter((name) => !all.some((p) => p.name === name));
if (unknown.length > 0) {
  throw new Error(`unknown PROJECT: ${unknown.join(', ')}`);
}

export default defineConfig({
  ...base,
  workers: 1,
  retries: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  webServer: undefined,
  projects: all.filter((project) => requested.includes(project.name)),
});
