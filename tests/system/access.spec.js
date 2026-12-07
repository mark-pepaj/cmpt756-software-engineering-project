const { test, expect } = require("../../packages/node_modules/@playwright/test");
const { REQUESTER, APPROVER, openPageAs, submitRequest } = require("./helpers");

const allowedQuery = "{ mtaDailyRidership { subwaysRidership } }";
const approvalExplanation = "Daily subway ridership are approved for this report.";

// The requester submits a request; the approver opens it on Data Request Approvals.
async function submitAndOpenReview(browser, requestedData) {
    const requester = await openPageAs(browser, REQUESTER);
    const requestId = await submitRequest(requester, requestedData);

    const approver = await openPageAs(browser, APPROVER);
    await approver.goto("/approvals/request_approval.html");
    await approver.getByRole("button", { name: new RegExp(requestId) }).click();
    await expect(approver.locator("#requested-data")).toHaveText(requestedData);
    await expect(approver.locator("#requester")).toHaveText("Test Requester");
    await expect(approver.locator("#requester-email")).toHaveText("requester@idex.test");
    await expect(approver.locator("#requester-department")).toHaveText("Research");
    return { requester, approver, requestId };
}

// The requester opens the request's details to see the decision.
async function openRequestDetails(page, requestId) {
    await page.goto(`/requests/view-requests/request-details.html?id=${encodeURIComponent(requestId)}`);
    await expect(page.locator("#detail-rid")).toHaveText(requestId);
}

async function approveSubwayRidership(browser) {
    const { requester, approver, requestId } = await submitAndOpenReview(browser,
        "Daily subway ridership for the operations report.");
    await approver.getByRole("combobox", { name: "Decision", exact: true }).selectOption("Approved");
    await approver.getByLabel("Approved dataset").selectOption("mtaDailyRidership");
    await approver.getByLabel("Subway ridership", { exact: true }).check();
    await approver.getByLabel("First data month").fill("2020-03");
    await approver.getByLabel("Last data month").fill("2020-03");
    await approver.getByLabel("Decision explanation").fill(approvalExplanation);
    await approver.getByRole("button", { name: "Record decision" }).click();
    await expect(approver.locator("#request-status")).toHaveText("Approved");
    await expect(approver.locator("#decision-facts dd").first()).toHaveText("Test Approver, Audit");
    await approver.reload();
    await approver.locator("#status-filter").selectOption("Approved");
    await approver.getByRole("button", { name: new RegExp(requestId) }).click();
    await expect(approver.locator("#decision-facts dd").first()).toHaveText("Test Approver, Audit");

    await openRequestDetails(requester, requestId);
    await expect(requester.locator("#detail-status")).toHaveText("Approved");
    return { requester, approver, requestId };
}

async function runQuery(page, query, expectedStatus) {
    await page.getByLabel("GraphQL query").fill(query);
    await page.getByRole("button", { name: "Run query" }).click();
    await expect(page.locator("#query-status")).toHaveText(expectedStatus);
    const result = page.locator("#query-result");
    await expect(result).toBeVisible();
    return JSON.parse(await result.innerText());
}

test("approval grants access to the selected GraphQL field and data month", async ({ browser }) => {
    const { requester } = await approveSubwayRidership(browser);
    await expect(requester.locator("#decision-explanation")).toHaveText(approvalExplanation);
    await expect(requester.locator("#approved-data-months")).toHaveText("2020-03 through 2020-03");

    const allowed = await runQuery(requester, allowedQuery, "Query completed.");
    expect(allowed).toEqual({ data: { mtaDailyRidership: [{ subwaysRidership: 100 }, { subwaysRidership: 200 }] } });

    const denied = await runQuery(requester, "{ mtaDailyRidership { subwaysRidership busesRidership } }",
        "This query requests data outside the approved scope.");
    expect(denied.errors[0].extensions.code).toBe("INVALID_ACCESS");
    expect(denied).not.toHaveProperty("data");
});

test("requester sees the denial explanation without receiving API access", async ({ browser }) => {
    const explanation = "Sharing employee contact details was not approved.";
    const { requester, approver, requestId } = await submitAndOpenReview(browser, "Employee names and email addresses.");
    await approver.getByRole("combobox", { name: "Decision", exact: true }).selectOption("Declined");
    await approver.getByLabel("Decision explanation").fill(explanation);
    await approver.getByRole("button", { name: "Record decision" }).click();
    await expect(approver.locator("#request-status")).toHaveText("Declined");

    await openRequestDetails(requester, requestId);
    await expect(requester.locator("#detail-status")).toHaveText("Declined");
    await expect(requester.locator("#detail-note-body")).toContainText(explanation);
    await expect(requester.locator("#data-access-card")).toBeHidden();
    await expect(requester.getByLabel("GraphQL query")).toBeHidden();
});

test("closing a request turns off a previously working token", async ({ browser, request }) => {
    const { requester, requestId } = await approveSubwayRidership(browser);
    await requester.getByRole("button", { name: "Show API token" }).click();
    const token = await requester.locator("#token-value").innerText();
    const endpoint = await requester.locator("#endpoint-value").innerText();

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

    await requester.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "View Requests" }).click();
    await requester.getByRole("button", { name: `${requestId} options` }).click();
    await requester.getByRole("menuitem", { name: "Close Request" }).click();
    const closeDialog = requester.getByRole("dialog", { name: `Close request ${requestId}?` });
    await closeDialog.getByLabel("Reason for Closing Request").fill("The report is complete.");
    await closeDialog.getByRole("button", { name: "Close Request" }).click();
    await expect(requester.getByRole("dialog", { name: "Request Closed" })).toContainText(requestId);

    const revoked = await queryWithToken();
    expect(revoked.errors[0].extensions.code).toBe("INVALID_TOKEN");
    expect(revoked).not.toHaveProperty("data");
});

test("an approver can revoke access and invalidate a copied token", async ({ browser, request }) => {
    const { requester, approver, requestId } = await approveSubwayRidership(browser);
    await requester.getByRole("button", { name: "Show API token" }).click();
    const token = await requester.locator("#token-value").innerText();
    const endpoint = await requester.locator("#endpoint-value").innerText();
    const reason = "The requester no longer needs the data.";

    await approver.getByRole("button", { name: "Revoke access", exact: true }).click();
    await approver.getByRole("button", { name: "Confirm revocation" }).click();
    await expect(approver.getByRole("status").filter({ hasText: "Enter a reason for revoking access." })).toBeVisible();
    await approver.getByLabel("Reason for revoking access").fill(reason);
    await approver.getByRole("button", { name: "Confirm revocation" }).click();
    await expect(approver.locator("#request-status")).toHaveText("Completed");
    await expect(approver.locator("#decision-facts")).toContainText(reason);

    await openRequestDetails(requester, requestId);
    await expect(requester.locator("#detail-status")).toHaveText("Completed");
    await expect(requester.locator("#detail-note-body")).toContainText(reason);
    await expect(requester.locator("#data-access-card")).toBeHidden();

    const response = await request.post(endpoint, {
        headers: { Authorization: `Bearer ${token}` },
        data: { query: allowedQuery },
    });
    expect((await response.json()).errors[0].extensions.code).toBe("INVALID_TOKEN");
});
