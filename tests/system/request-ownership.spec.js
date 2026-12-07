// One requester must never see, check, close or get the token of another requester's request.
const { test, expect } = require("../../packages/node_modules/@playwright/test");
const { REQUESTER, OTHER, openPageAs, submitRequest } = require("./helpers");

test("another requester can't reach someone else's request in any way", async ({ browser }) => {
    const owner = await openPageAs(browser, REQUESTER);
    const requestId = await submitRequest(owner, "Daily subway ridership for the owner only.");

    const other = await openPageAs(browser, OTHER);
    const api = other.context().request;
    const path = `/api/requests/${requestId}`;

    expect((await api.get(path)).status()).toBe(404);
    expect((await api.get(`${path}/can-close`)).status()).toBe(404);
    expect((await api.get(`${path}/token`)).status()).toBe(404);
    expect((await api.post(`${path}/close`, { data: { reason: "Not mine." } })).status()).toBe(409);

    const list = await (await api.get(`/api/requests?searchRid=${requestId}`)).json();
    expect(list.requests).toEqual([]);

    // The details page says the request can't be found.
    await other.goto(`/requests/view-requests/request-details.html?id=${requestId}`);
    await expect(other.getByText(`We couldn’t find request ${requestId}.`)).toBeVisible();

    // The owner's request is untouched.
    const ownerApi = owner.context().request;
    expect((await (await ownerApi.get(path)).json()).status).toBe("Submitted");
});

test("a requester can't open the approvals inbox or record a decision", async ({ browser }) => {
    const page = await openPageAs(browser, REQUESTER);
    const api = page.context().request;
    expect((await api.get("/api/review/requests")).status()).toBe(403);
    expect((await api.post("/api/review/requests/REQ-0001/decision",
        { data: { status: "Approved", explanation: "Approving my own request." } })).status()).toBe(403);
});
