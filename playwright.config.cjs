const { defineConfig, devices } = require("@playwright/test");

const localBrowser = process.env.SKATOCHKA_TEST_BROWSER;

module.exports = defineConfig({
  testDir: "./test/e2e",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 1000 },
    launchOptions: localBrowser ? { executablePath: localBrowser } : {},
  },
});
