const { defineConfig } = require("@playwright/test");

const testPort = "18080";
const baseURL = `http://127.0.0.1:${testPort}`;

module.exports = defineConfig({
    testDir: "../tests/system",
    outputDir: "../tests/results",
    forbidOnly: Boolean(process.env.CI),
    use: {
        baseURL,
        browserName: "chromium",
        trace: "retain-on-failure",
    },
    projects: [
        // Signs in once as each test account and saves the sessions (tests/system/auth.setup.js).
        { name: "setup", testMatch: /.*\.setup\.js/ },
        // The browser tests, which reuse those saved sessions.
        { name: "system", testMatch: /.*\.spec\.js/, dependencies: ["setup"] },
    ],
    webServer: {
        command: "npm start",
        cwd: __dirname,
        env: { PORT: testPort },
        url: baseURL,
        reuseExistingServer: false,
    },
});
