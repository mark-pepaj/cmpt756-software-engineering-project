const { test, expect } = require("../../packages/node_modules/@playwright/test");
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

test("an approver's Home shows the requests they review and opens them on Data Request Approvals", async ({ browser }) => {
    const requester = await openPageAs(browser, REQUESTER);
    const requestId = await submitRequest(requester, "Weekly bus ridership for the service review.");

    const approver = await openPageAs(browser, APPROVER);
    await approver.goto("/home/home.html");
    await expect(approver.getByRole("heading", { name: "Requests at a Glance" })).toBeVisible();
    await expect(approver.locator("#submitted-count")).not.toHaveText("–");

    // Other tests submit requests at the same time, so open the approver's newest request,
    // which is at least as new as this one.
    const newest = approver.locator("#recent-list").getByRole("listitem").first();
    await expect(newest).toBeVisible();
    const newestId = await newest.locator(".recent-item__rid").innerText();
    expect(newestId >= requestId).toBe(true);
    await newest.getByRole("link", { name: `Go to request ${newestId}` }).click();

    await expect(approver).toHaveURL(/request_approval\.html\?id=/);
    await expect(approver.locator("#request-title")).toHaveText(newestId);

    // View Pending Requests opens the list showing only submitted requests.
    await approver.goto("/home/home.html");
    await approver.getByRole("link", { name: "View Pending Requests" }).click();
    await expect(approver.locator("#status-filter")).toHaveValue("Submitted");
});

test("an approver's status counts open Data Request Approvals showing that status", async ({ browser }) => {
    const approver = await openPageAs(browser, APPROVER);
    for (const status of ["Submitted", "Approved", "Declined", "Completed"]) {
        await approver.goto("/home/home.html");
        // The heading changes once the links point to Data Request Approvals.
        await expect(approver.getByRole("heading", { name: "Requests at a Glance" })).toBeVisible();
        await approver.locator(".status-count", { hasText: status }).click();
        await expect(approver).toHaveURL(`/approvals/request_approval.html?status=${status}`);
        await expect(approver.locator("#status-filter")).toHaveValue(status);
    }
});

test("an approver's Home says when there is nothing to review", async ({ browser }) => {
    const approver = await openPageAs(browser, APPROVER);
    // Other tests keep submitting requests, so pretend none have been submitted yet.
    await approver.route((url) => url.pathname === "/api/review/requests",
        (route) => route.fulfill({ json: { requests: [] } }));
    await approver.goto("/home/home.html");

    await expect(approver.getByText("No requests have been submitted for you to review yet.")).toBeVisible();
    await expect(approver.locator("#recent-empty-link")).toBeHidden();
    await expect(approver.locator("#submitted-count")).toHaveText("0");
});

test("Home explains when requests can't load and offers to try again", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    await failRequestsApi(page);
    await page.goto("/home/home.html");
    await expect(page.getByText("We couldn’t load your requests.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try Again" })).toBeVisible();
});
