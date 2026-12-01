import { defineConfig } from '@playwright/test';

const deployedURL = process.env.RESUMEPOINT_TEST_URL;
const localURL = 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 75000,
  use: {
    baseURL: deployedURL ?? localURL,
    actionTimeout: 10000,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  webServer: deployedURL ? undefined : {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: localURL,
    reuseExistingServer: true,
  },
});
