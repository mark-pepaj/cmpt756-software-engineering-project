const { test, expect } = require("../../packages/node_modules/@playwright/test");
const { REQUESTER, openPageAs, submitRequest, failRequestsApi } = require("./helpers");

test("an empty form highlights every missing section", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    await page.goto("/requests/request-data/request-data.html");
    await page.getByRole("button", { name: "Submit Request" }).click();

    await expect(page.locator("#form-alert-title")).toHaveText("3 required fields are empty.");
    for (const label of ["Data Needed", "Reason for Request", "Access Duration"]) {
        await expect(page.getByLabel(label)).toHaveAttribute("aria-invalid", "true");
    }
});

test("a complete request is saved and its new ID is shown", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    const requestId = await submitRequest(page, "Daily bus ridership for 2024.");
    expect(requestId).toMatch(/^REQ-\d{4,}$/);
});

test("Cancel asks before throwing away what was typed", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    await page.goto("/requests/request-data/request-data.html");
    await page.getByLabel("Data Needed").fill("Daily subway ridership.");
    const dialog = page.getByRole("dialog", { name: "Discard this request?" });

    await page.getByRole("button", { name: "Cancel" }).click();
    await dialog.getByRole("button", { name: "Keep Editing" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel("Data Needed")).toHaveValue("Daily subway ridership.");

    await page.getByRole("button", { name: "Cancel" }).click();
    await dialog.getByRole("button", { name: "Discard" }).click();
    await expect(page).toHaveURL(/\/home\/home\.html$/);
});

test("if saving fails, the form says so and keeps what was typed", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    await failRequestsApi(page, "POST");
    await page.goto("/requests/request-data/request-data.html");
    await page.getByLabel("Data Needed").fill("Daily bus ridership.");
    await page.getByLabel("Reason for Request").fill("Planning.");
    await page.getByLabel("Access Duration").fill("7");
    await page.getByRole("button", { name: "Submit Request" }).click();

    await expect(page.locator("#form-alert-title")).toHaveText("Your request wasn’t submitted.");
    await expect(page.getByLabel("Data Needed")).toHaveValue("Daily bus ridership.");
    await expect(page.getByRole("button", { name: "Submit Request" })).toBeEnabled();
});

test("signed-out visitors are sent to the login page", async ({ page }) => {
    await page.goto("/requests/request-data/request-data.html");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("button", { name: "Login" })).toBeVisible();
});
