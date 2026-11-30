const { test, expect } = require("@playwright/test");

const allowedQuery = "{ mtaDailyRidership { subwaysRidership } }";
const approvalExplanation = "Daily subway ridership are approved for this report.";

async function submitAndOpenReview(page, requestedData) {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "Open requester demo" }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Request Data" }).click();
    await page.getByLabel("Data Needed").fill(requestedData);
    await page.getByLabel("Reason for Request").fill("Prepare a monthly operations report.");
    await page.getByLabel("Access Duration").fill("14");
    await page.getByRole("button", { name: "Submit Request" }).click();
    await expect(page.getByRole("heading", { name: "Request Submitted" })).toBeVisible();

    const requestId = await page.locator("#request-id-value").innerText();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" }).click();
    await page.getByRole("link", { name: "Approver Demo" }).click();
    await page.getByRole("button", { name: new RegExp(requestId) }).click();
    await expect(page.locator("#requested-data")).toHaveText(requestedData);
    return requestId;
}

async function openDecisionFromHome(page, requestId, decision, linkName) {
    await page.getByRole("link", { name: "IDeX Home" }).click();
    const notification = page.locator("#attention-list").getByRole("listitem")
        .filter({ hasText: `${requestId} was ${decision}` });
    await notification.getByRole("link", { name: linkName }).click();
    await expect(page.locator("#detail-rid")).toHaveText(requestId);
}

async function approveSubwayRidership(page) {
    const requestId = await submitAndOpenReview(page, "Daily subway ridership for the operations report.");
    await page.getByLabel("Decision", { exact: true }).selectOption("Approved");
    await page.getByLabel("Approved dataset").selectOption("mtaDailyRidership");
    await page.getByLabel("Subway ridership", { exact: true }).check();
    await page.getByLabel("PII determination").selectOption("none");
    await page.getByLabel("Decision explanation").fill(approvalExplanation);
    await page.getByRole("button", { name: "Record decision" }).click();
    await expect(page.locator("#request-status")).toHaveText("Approved");
    await openDecisionFromHome(page, requestId, "approved", "View API Token");
    await expect(page.locator("#detail-status")).toHaveText("Approved");
    return requestId;
}

async function runQuery(page, query, expectedStatus) {
    await page.getByLabel("GraphQL query").fill(query);
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(page.locator("#query-status")).toHaveText(expectedStatus);
    const result = page.locator("#query-result");
    await expect(result).toBeVisible();
    return JSON.parse(await result.innerText());
}

test("approval grants access to the selected GraphQL field only", async ({ page }) => {
    await approveSubwayRidership(page);
    await expect(page.locator("#decision-explanation")).toHaveText(approvalExplanation);

    const allowed = await runQuery(page, allowedQuery, "Query completed.");
    expect(allowed).toEqual({ data: { mtaDailyRidership: [{ subwaysRidership: 100 }, { subwaysRidership: 200 }] } });

    const denied = await runQuery(page, "{ mtaDailyRidership { subwaysRidership busesRidership } }",
        "This query requests data outside the approved scope.");
    expect(denied.errors[0].extensions.code).toBe("INVALID_ACCESS");
    expect(denied).not.toHaveProperty("data");
});

test("requester sees the denial explanation without receiving API access", async ({ page }) => {
    const explanation = "Sharing employee contact details was not approved.";
    const requestId = await submitAndOpenReview(page, "Employee names and email addresses.");
    await page.getByLabel("Decision", { exact: true }).selectOption("Declined");
    await page.getByLabel("Decision explanation").fill(explanation);
    await page.getByRole("button", { name: "Record decision" }).click();
    await expect(page.locator("#request-status")).toHaveText("Declined");

    await openDecisionFromHome(page, requestId, "declined", "See Reason");
    await expect(page.locator("#detail-status")).toHaveText("Declined");
    await expect(page.locator("#detail-note-body")).toContainText(explanation);
    await expect(page.locator("#data-access-card")).toBeHidden();
    await expect(page.getByLabel("GraphQL query")).toBeHidden();
});

test("closing a request revokes a previously working token", async ({ page, request }) => {
    const requestId = await approveSubwayRidership(page);
    await page.getByRole("button", { name: "Show API token" }).click();
    const token = await page.locator("#token-value").innerText();
    const endpoint = await page.locator("#endpoint-value").innerText();

    async function queryWithToken() {
        const response = await request.post(endpoint, {
            headers: { Authorization: `Bearer ${token}` },
            data: { query: allowedQuery },
        });
        expect(response.ok()).toBeTruthy();
        return response.json();
    }

    const active = await queryWithToken();
    expect(active.data.mtaDailyRidership).not.toHaveLength(0);

    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "View Requests" }).click();
    await page.getByRole("button", { name: `${requestId} options` }).click();
    await page.getByRole("menuitem", { name: "Close Request" }).click();
    const closeDialog = page.getByRole("dialog", { name: `Close request ${requestId}?` });
    await closeDialog.getByLabel("Reason for Closing Request").fill("The report is complete.");
    await closeDialog.getByRole("button", { name: "Close Request" }).click();
    await expect(page.getByRole("dialog", { name: "Request Closed" })).toContainText(requestId);

    const revoked = await queryWithToken();
    expect(revoked.errors[0].extensions.code).toBe("INVALID_TOKEN");
    expect(revoked).not.toHaveProperty("data");
});
