const { test, expect } = require("@playwright/test");
const { REQUESTER, APPROVER, OTHER, openPageAs, submitRequest, failRequestsApi } = require("./helpers");

test("a new request raises the Submitted count and appears first in Recent Requests", async ({ browser }) => {
    // Only this test creates requests as the "other" account, so its counts are predictable.
    const page = await openPageAs(browser, OTHER);
    const submittedCount = page.locator("#submitted-count");

    await page.goto("/home/home.html");
    await expect(submittedCount).not.toHaveText("–");
    const before = Number(await submittedCount.innerText());

    const requestId = await submitRequest(page, "Daily Metro-North ridership.");
    await page.goto("/home/home.html");
    await expect(submittedCount).toHaveText(String(before + 1));
    await expect(page.locator("#recent-list").getByRole("listitem").first()).toContainText(requestId);
});

test("the approvals link shows only for approvers", async ({ browser }) => {
    const requester = await openPageAs(browser, REQUESTER);
    await requester.goto("/home/home.html");
    await expect(requester.getByRole("heading", { name: /Welcome back, Test/ })).toBeVisible();
    await expect(requester.getByRole("link", { name: "Data Request Approvals" })).toBeHidden();

    const approver = await openPageAs(browser, APPROVER);
    await approver.goto("/home/home.html");
    await expect(approver.getByRole("link", { name: "Data Request Approvals" })).toBeVisible();
});

test("Home explains when requests can't load and offers to try again", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    await failRequestsApi(page);
    await page.goto("/home/home.html");
    await expect(page.getByText("We couldn’t load your requests.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try Again" })).toBeVisible();
});
