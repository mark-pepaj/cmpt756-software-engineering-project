const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createAccessService } = require("./access");
const { createApp } = require("./index");
const { createOrganizationReader } = require("./organization-database");

const customers = [
    { region: "West", email: "mira@example.invalid" },
    { region: "North", email: "elliot@example.invalid" },
];

async function readCustomers(dataset, fields) {
    assert.equal(dataset, "customerAccounts");
    return customers.map((row) => Object.fromEntries(fields.map((field) => [field, row[field]])));
}

const uid = "U-1001";
const rid = "REQ-test";
const epoch = Date.parse("2026-01-01T00:00:00.000Z");
const expiresAt = "2026-01-01T00:01:00.000Z";
const initialApproval = {
    uid, rid, expiresAt,
    scope: { dataset: "customerAccounts", fields: ["region"] },
    allowPii: false,
};

test("validates credentials before authorizing a GraphQL selection", async () => {
    const reads = [];
    const access = createAccessService(() => epoch, (dataset, fields) => {
        reads.push({ dataset, fields });
        return readCustomers(dataset, fields);
    });
    const grant = access.issueAccess(initialApproval);
    const auth = `Bearer ${grant.token}`;
    const query = (body, header = auth) => access.queryData(header, { query: body });

    assert.equal(query("malformed", "Bearer unknown").errors[0].message, "invalid_token");
    assert.deepEqual(JSON.parse(JSON.stringify(await query(grant.query))), {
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
    assert.deepEqual(reads, [{ dataset: "customerAccounts", fields: ["region"] }]);
    assert.deepEqual(JSON.parse(JSON.stringify(await query("{ __typename }"))), { data: { __typename: "Query" } });
    assert.equal(reads.length, 1);
});

test("rejects malformed and unauthorized approval scopes", async () => {
    const access = createAccessService(() => epoch, readCustomers);
    assert.throws(() => access.issueAccess({ ...initialApproval, scope: { dataset: "customerAccounts", fields: {} } }),
        { status: 400 });
    assert.throws(() => access.issueAccess({ ...initialApproval, scope: { dataset: "missing", fields: ["email"] } }),
        { status: 400 });
    const piiApproval = { ...initialApproval, scope: { dataset: "customerAccounts", fields: ["email"] } };
    assert.throws(() => access.issueAccess(piiApproval), { status: 400 });
    const grant = access.issueAccess({ ...piiApproval, allowPii: true });
    const result = await access.queryData(`Bearer ${grant.token}`, { query: grant.query });
    assert.equal(result.data.customerAccounts[0].email, "mira@example.invalid");
});

test("token viewing checks both request and requester ownership, and expiration stops queries", () => {
    let now = epoch;
    const access = createAccessService(() => now, readCustomers);
    const grant = access.issueAccess(initialApproval);
    assert.throws(() => access.viewAccess("U-1002", rid, grant.grantId), { status: 403 });
    assert.throws(() => access.viewAccess(uid, "another-request", grant.grantId), { status: 403 });
    assert.deepEqual(access.viewAccess(uid, rid, grant.grantId), grant);
    now = Date.parse(expiresAt);
    const query = () => access.queryData(`Bearer ${grant.token}`, { query: grant.query });
    assert.equal(query().errors[0].message, "invalid_token");
    assert.throws(() => access.viewAccess(uid, rid, grant.grantId), { status: 403 });
});

test("expiry scheduler deactivates expired grants and skips still-current grants", async () => {
    const access = createAccessService(() => epoch, readCustomers);
    const expired = access.issueAccess(initialApproval);
    const active = access.issueAccess({ ...initialApproval, rid: "REQ-later", expiresAt: "2026-01-01T00:02:00.000Z" });
    access.expireAccess(Date.parse(expiresAt));
    assert.equal(access.queryData(`Bearer ${expired.token}`, { query: expired.query }).errors[0].message, "invalid_token");
    assert.ok((await access.queryData(`Bearer ${active.token}`, { query: active.query })).data);
});

test("organization reader projects allowlisted columns in stable order", async () => {
    const statements = [];
    const rows = [{ count: 18 }];
    const read = createOrganizationReader({
        async query(sql) {
            statements.push(sql);
            return { rows };
        },
    });
    assert.equal(await read("supportTickets", ["count"]), rows);
    await assert.rejects(read("supportTickets", ["unknown"]), /Unknown organization dataset or field/);
    await assert.rejects(read("otherTable", ["count"]), /Unknown organization dataset or field/);
    assert.deepEqual(statements, ['SELECT "count" FROM organization_data."supportTickets" ORDER BY id']);
});

test("database failures return a GraphQL error without exposing connection details", async () => {
    const access = createAccessService(() => epoch, async () => {
        throw new Error("Internal database connection details");
    });
    const grant = access.issueAccess(initialApproval);
    const result = await access.queryData(`Bearer ${grant.token}`, { query: grant.query });
    assert.equal(result.data, null);
    assert.equal(result.errors[0].message, "Organization database unavailable.");
    assert.equal(result.errors[0].extensions.code, "ORGANIZATION_DATABASE_UNAVAILABLE");
});

test("HTTP routes issue, display, query and revoke an approved grant", async (t) => {
    const server = createApp(createAccessService(() => epoch, readCustomers));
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
