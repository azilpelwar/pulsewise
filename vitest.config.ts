import { defineConfig } from 'vitest/config';

process.env.DATABASE_URL ??= process.env.TEST_DATABASE_URL ?? 'postgres://app:app@localhost:55432/app_test';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    fileParallelism: false,
    environment: 'node',
  },
});
