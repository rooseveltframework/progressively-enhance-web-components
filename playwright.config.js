// starts the express sample app and runs the browser tests against it
const { defineConfig, devices } = require('@playwright/test')

const port = 3000

module.exports = defineConfig({
  testDir: './test/browser',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? 'list' : 'line',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'on-first-retry'
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } }
  ],
  webServer: {
    command: 'node server.js',
    cwd: 'sampleApps/express',
    url: `http://localhost:${port}/pageWithForm`,
    reuseExistingServer: !process.env.CI,
    timeout: 120000
  }
})
