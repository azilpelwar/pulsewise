import { defineConfig, devices } from '@playwright/test';

const API_PORT = Number(process.env.E2E_API_PORT ?? 3100);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5174);
const CSP_PORT = Number(process.env.E2E_CSP_PORT ?? 5175);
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
        COACH_PROVIDERS: 'rules',
        // Specs register many users from one IP; the production limits (AB-3, AB-4) are covered by API tests.
        REGISTER_LIMIT_PER_HOUR: '10000',
        LOGIN_LIMIT_PER_15MIN: '10000',
        // history.spec.ts seeds 25 sessions for one user; the production cap (20 per hour) is covered by API tests.
        SESSION_START_HOURLY_LIMIT: '10000',
        // Sign-in emails go to Mailpit (docker compose up -d mailpit); helpers/auth.ts reads them (D-46).
        MAIL_TRANSPORT: 'smtp',
        MAIL_SMTP_URL: process.env.E2E_MAIL_SMTP_URL ?? 'smtp://127.0.0.1:1025',
        PUBLIC_BASE_URL: `http://localhost:${WEB_PORT}`,
        COOKIE_SECURE: 'false',
        // Every spec signs in by email from one IP, often several times per account; production limits (CR-1.1)
        // are covered by API tests.
        EMAIL_START_EMAIL_LIMIT_PER_HOUR: '10000',
        EMAIL_START_IP_LIMIT_PER_HOUR: '10000',
        EMAIL_VERIFY_IP_LIMIT_PER_15MIN: '10000',
        AUTH_REFRESH_IP_LIMIT_PER_HOUR: '10000',
        AUTH_REFRESH_FAMILY_LIMIT_PER_HOUR: '10000',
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
    {
      // The production build behind the production Content-Security-Policy (from security-headers.conf, added by
      // vite.config.ts when E2E_CSP=1), to prove MediaPipe loads under it. Same API proxy as the dev server.
      command: `npx vite build --outDir .cache/csp-dist --emptyOutDir && npx vite preview --outDir .cache/csp-dist --port ${CSP_PORT} --strictPort`,
      url: `http://localhost:${CSP_PORT}`,
      env: { API_PORT: String(API_PORT), E2E_CSP: '1' },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
