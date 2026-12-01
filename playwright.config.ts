import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  // Node tests use package exports, not consumers' browser-source type aliases.
  tsconfig: fileURLToPath(new URL('./tsconfig.json', import.meta.url)),
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: true,
  workers: 1,
  globalTimeout: 300_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
  },
  projects: [
    {
      name: 'web-database',
      outputDir: 'test-results/playwright/web-database',
      testMatch: 'peer-database.spec.ts',
      use: {
        baseURL: process.env.INKCRE_E2E_WEB_URL,
      },
    },
    {
      name: 'mail-info-base',
      outputDir: 'test-results/playwright/mail-info-base',
      testMatch: 'mail-info-base.spec.ts',
      use: {
        baseURL: process.env.INKCRE_E2E_WEB_URL,
      },
    },
    {
      name: 'browser-extension',
      outputDir: 'test-results/playwright/browser-extension',
      testMatch: ['browser-extension.spec.ts', 'browser-extension-database.spec.ts'],
    },
  ],
})
