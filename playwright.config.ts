import { defineConfig } from '@playwright/test';

/** Runs against scripts/local.mjs, which starts the emulators and serves the built app. */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5173',
    channel: 'chrome',
    acceptDownloads: true,
    permissions: ['microphone', 'clipboard-read', 'clipboard-write'],
    launchOptions: { args: ['--host-resolver-rules=MAP localhost 127.0.0.1', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
    screenshot: 'only-on-failure',
  },
});
