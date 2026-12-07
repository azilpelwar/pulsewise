import { defineConfig, devices } from '@playwright/test';

const API_PORT = Number(process.env.E2E_API_PORT ?? 3100);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5174);
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgres://app:app@localhost:55432/app_e2e';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  workers: Number(process.env.E2E_WORKERS ?? 1),
  reporter: [['list']],
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          // Optional: use an installed Chrome/Chromium when the bundled download is unavailable.
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
          // Fake camera/microphone for capture tests (a recorded y4m fixture is added by a later slice).
          args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
        },
      },
    },
  ],
  webServer: [
    {
      command: 'npm run dev',
      cwd: '..',
      url: `http://localhost:${API_PORT}/api/healthz`,
      env: {
        PORT: String(API_PORT),
        DATABASE_URL,
        LOG_LEVEL: 'warn',
        // Specs register many users from one IP; the production limits (AB-3, AB-4) are covered by API tests.
        REGISTER_LIMIT_PER_HOUR: '10000',
        LOGIN_LIMIT_PER_15MIN: '10000',
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      env: { API_PORT: String(API_PORT) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
