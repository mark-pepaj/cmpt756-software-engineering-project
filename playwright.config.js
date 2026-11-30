const { defineConfig } = require("@playwright/test");

const testPort = "18080";
const baseURL = `http://127.0.0.1:${testPort}`;

module.exports = defineConfig({
    testDir: "./tests/system",
    forbidOnly: Boolean(process.env.CI),
    use: {
        baseURL,
        browserName: "chromium",
        trace: "retain-on-failure",
    },
    webServer: {
        command: "npm start",
        env: { PORT: testPort },
        url: baseURL,
        reuseExistingServer: false,
    },
});
