const { test, expect } = require("../../packages/node_modules/@playwright/test");
const { REQUESTER, openPageAs, submitRequest, failRequestsApi } = require("./helpers");

// Searches the list for one request ID with the given status filter ("" = all requests).
async function filterList(page, requestId, status) {
    await page.getByLabel("Request ID").fill(requestId);
    await page.getByLabel("Status").selectOption(status);
    await page.getByRole("button", { name: "Apply Filters" }).click();
}

test("a new request is listed and the status filter works", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    const requestId = await submitRequest(page, "Daily Access-A-Ride trip counts.");
    await page.goto("/requests/view-requests/view-requests.html");
    const idButton = page.getByRole("button", { name: `${requestId} options` });

    await expect(idButton).toBeVisible();
    await filterList(page, requestId, "Approved");
    await expect(page.getByText("No Requests Found")).toBeVisible();
    await filterList(page, requestId, "Submitted");
    await expect(idButton).toBeVisible();
});

test("a request can be closed once, and then cannot be closed again", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    const requestId = await submitRequest(page, "Daily bridges and tunnels traffic.");
    await page.goto("/requests/view-requests/view-requests.html");
    const idButton = page.getByRole("button", { name: `${requestId} options` });

    await idButton.click();
    await page.getByRole("menuitem", { name: "Close Request" }).click();
    const closeDialog = page.getByRole("dialog", { name: `Close request ${requestId}?` });
    await closeDialog.getByLabel("Reason for Closing Request").fill("No longer needed.");
    await closeDialog.getByRole("button", { name: "Close Request" }).click();
    await expect(page.getByRole("dialog", { name: "Request Closed" })).toContainText(requestId);
    await page.getByRole("dialog", { name: "Request Closed" }).getByRole("button", { name: "Back" }).click();

    // The default list shows all requests, so the closed one stays there as Completed.
    await expect(page.getByRole("row").filter({ has: idButton })).toContainText("Completed");
    await filterList(page, requestId, "Completed");
    await idButton.click();
    await page.getByRole("menuitem", { name: "Close Request" }).click();
    await expect(page.getByRole("dialog", { name: "This Request Cannot Be Closed" })).toBeVisible();
});

test("the date filters find a request by its date, and reject a To date before the From date", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    const requestId = await submitRequest(page, "Daily LIRR ridership.");
    await page.goto("/requests/view-requests/view-requests.html");
    const idButton = page.getByRole("button", { name: `${requestId} options` });
    await page.getByLabel("Request ID").fill(requestId);

    // A range that ends before the request was made doesn't include it.
    await page.getByLabel("From", { exact: true }).fill("2020-01-01");
    await page.getByLabel("To", { exact: true }).fill("2020-12-31");
    await page.getByRole("button", { name: "Apply Filters" }).click();
    await expect(page.getByText("No Requests Found")).toBeVisible();

    // A range from 2020 to far in the future includes it.
    await page.getByLabel("To", { exact: true }).fill("2099-12-31");
    await page.getByRole("button", { name: "Apply Filters" }).click();
    await expect(idButton).toBeVisible();

    // To before From is refused, and the list stays as it was.
    await page.getByLabel("From", { exact: true }).fill("2099-12-31");
    await page.getByLabel("To", { exact: true }).fill("2020-01-01");
    await page.getByRole("button", { name: "Apply Filters" }).click();
    await expect(page.getByText("The To date can’t be before the From date.")).toBeVisible();
    await expect(idButton).toBeVisible();
});

test("View Requests explains when the list can't load and offers to try again", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    await failRequestsApi(page);
    await page.goto("/requests/view-requests/view-requests.html");
    await expect(page.getByText("We couldn’t load your requests.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try Again" })).toBeVisible();
});
