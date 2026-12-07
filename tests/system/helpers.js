// Shared steps for the browser tests.
const { expect } = require("../../packages/node_modules/@playwright/test");

const REQUESTER = "tests/.auth/requester.json";
const APPROVER = "tests/.auth/approver.json";
// A second requester. Only home.spec.js creates requests with it, so its counts are predictable.
const OTHER = "tests/.auth/other.json";

// Opens a new browser window that is already signed in with the saved session.
async function openPageAs(browser, sessionFile) {
    const context = await browser.newContext({ storageState: sessionFile });
    return context.newPage();
}

// Fills in and submits the Request Data form, then returns the new request ID (REQ-####).
async function submitRequest(page, data) {
    await page.goto("/requests/request-data/request-data.html");
    await page.getByLabel("Data Needed").fill(data);
    await page.getByLabel("Reason for Request").fill("Prepare a monthly operations report.");
    await page.getByLabel("Access Duration").fill("14");
    await page.getByRole("button", { name: "Submit Request" }).click();
    await expect(page.getByRole("heading", { name: "Request Submitted" })).toBeVisible();
    return page.locator("#request-id-value").innerText();
}

// Makes every call from the page to the requests API fail, to test the error messages.
// Pass a method ("POST") to fail only those calls.
async function failRequestsApi(page, method) {
    await page.route((url) => url.pathname === "/api/requests", (route) => {
        if (method && route.request().method() !== method) return route.continue();
        return route.fulfill({ status: 500, json: { error: "Internal server error." } });
    });
}

module.exports = { REQUESTER, APPROVER, OTHER, openPageAs, submitRequest, failRequestsApi };
