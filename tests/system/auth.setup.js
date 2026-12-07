// Signs in once as each test account (from tests/fixtures/test-users.sql) and saves the
// session, so the browser tests can start already signed in. This is Playwright's
// standard authentication setup: https://playwright.dev/docs/auth
const { test: setup, expect } = require("../../packages/node_modules/@playwright/test");

const accounts = [
    { email: "requester@idex.test", password: "requester-test-password", file: "tests/.auth/requester.json" },
    { email: "approver@idex.test", password: "approver-test-password", file: "tests/.auth/approver.json" },
    { email: "other@idex.test", password: "other-test-password", file: "tests/.auth/other.json" },
];

for (const { email, password, file } of accounts) {
    setup(`sign in as ${email}`, async ({ page }) => {
        await page.goto("/");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill(password);
        await page.getByRole("button", { name: "Login" }).click();
        await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
        await page.context().storageState({ path: file });
    });
}
