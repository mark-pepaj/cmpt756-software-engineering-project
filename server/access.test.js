const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createAccessService } = require("./access");
const { createApp } = require("./index");

const uid = "U-1001";
const rid = "REQ-test";
const epoch = Date.parse("2026-01-01T00:00:00.000Z");
const expiresAt = "2026-01-01T00:01:00.000Z";
const initialApproval = {
    uid, rid, expiresAt,
    scope: { dataset: "customerAccounts", fields: ["region"] },
    allowPii: false,
};

test("validates credentials before authorizing a GraphQL selection", () => {
    const access = createAccessService(() => epoch);
    const grant = access.issueAccess(initialApproval);
    const auth = `Bearer ${grant.token}`;
    const query = (body, header = auth) => access.queryData(header, { query: body });

    assert.equal(query("malformed", "Bearer unknown").errors[0].message, "invalid_token");
    assert.deepEqual(JSON.parse(JSON.stringify(query(grant.query))), {
        data: { customerAccounts: [{ region: "West" }, { region: "North" }] },
    });
    assert.equal(query("{ regionalOrders { region } }").errors[0].message, "invalid_access");
    assert.equal(query("{ customerAccounts { place: email } }").errors[0].message, "invalid_access");
    assert.equal(
        query("{ customerAccounts { ...Fields } } fragment Fields on customerAccountsRow { email }").errors[0].message,
        "invalid_access"
    );
    assert.equal(query("{ customerAccounts { region email @skip(if: true) } }").errors[0].message, "invalid_access");
    assert.equal(query("{ __schema { queryType { name } } }").errors[0].message, "invalid_access");
});

test("rejects malformed and unauthorized approval scopes", () => {
    const access = createAccessService(() => epoch);
    assert.throws(() => access.issueAccess({ ...initialApproval, scope: { dataset: "customerAccounts", fields: {} } }),
        { status: 400 });
    assert.throws(() => access.issueAccess({ ...initialApproval, scope: { dataset: "missing", fields: ["email"] } }),
        { status: 400 });
    const piiApproval = { ...initialApproval, scope: { dataset: "customerAccounts", fields: ["email"] } };
    assert.throws(() => access.issueAccess(piiApproval), { status: 400 });
    const grant = access.issueAccess({ ...piiApproval, allowPii: true });
    const result = access.queryData(`Bearer ${grant.token}`, { query: grant.query });
    assert.equal(result.data.customerAccounts[0].email, "mira@example.invalid");
});

test("token viewing checks both request and requester ownership, and expiration stops queries", () => {
    let now = epoch;
    const access = createAccessService(() => now);
    const grant = access.issueAccess(initialApproval);
    assert.throws(() => access.viewAccess("U-1002", rid, grant.grantId), { status: 403 });
    assert.throws(() => access.viewAccess(uid, "another-request", grant.grantId), { status: 403 });
    assert.deepEqual(access.viewAccess(uid, rid, grant.grantId), grant);
    now = Date.parse(expiresAt);
    const query = () => access.queryData(`Bearer ${grant.token}`, { query: grant.query });
    assert.equal(query().errors[0].message, "invalid_token");
    assert.throws(() => access.viewAccess(uid, rid, grant.grantId), { status: 403 });
});

test("expiry scheduler deactivates expired grants and skips still-current grants", () => {
    const access = createAccessService(() => epoch);
    const expired = access.issueAccess(initialApproval);
    const active = access.issueAccess({ ...initialApproval, rid: "REQ-later", expiresAt: "2026-01-01T00:02:00.000Z" });
    access.expireAccess(Date.parse(expiresAt));
    assert.equal(access.queryData(`Bearer ${expired.token}`, { query: expired.query }).errors[0].message, "invalid_token");
    assert.ok(access.queryData(`Bearer ${active.token}`, { query: active.query }).data);
});

test("HTTP routes issue, display, query and revoke an approved grant", async (t) => {
    const server = createApp(createAccessService(() => epoch));
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(base + "/")).status, 200);
    assert.equal((await fetch(base + "/server/organization-data.json")).status, 404);
    assert.equal((await fetch(base + "/demo/access/catalog", { headers: { Origin: "https://other.example" } })).status, 403);

    const post = (route, body, headers = {}) => fetch(base + route, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
    });
    const response = await post("/demo/access/grants", initialApproval);
    assert.equal(response.status, 201);
    const grant = await response.json();
    const grantRoute = `/demo/access/grants/${grant.grantId}?uid=${uid}&rid=${rid}`;
    const view = await fetch(base + grantRoute);
    assert.equal(view.status, 200);
    assert.deepEqual(await view.json(), grant);

    const query = async () => (await post("/graphql", { query: grant.query }, {
        Authorization: `Bearer ${grant.token}`,
    })).json();
    assert.equal((await query()).data.customerAccounts[0].region, "West");
    assert.equal((await fetch(base + grantRoute, { method: "DELETE" })).status, 204);
    assert.equal((await fetch(base + grantRoute, { method: "DELETE" })).status, 204);
    assert.equal((await query()).errors[0].message, "invalid_token");
});
