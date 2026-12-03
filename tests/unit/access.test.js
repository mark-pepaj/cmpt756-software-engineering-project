const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createAccessService } = require("../../server/access");
const { createApp } = require("../../server/index");
const { createOrganizationReader } = require("../../server/organization-database");

const ridership = [
    { subwaysRidership: 100, busesRidership: 25 },
    { subwaysRidership: 200, busesRidership: 50 },
];

async function readRidership(dataset, fields) {
    assert.equal(dataset, "mtaDailyRidership");
    return ridership.map((row) => Object.fromEntries(fields.map((field) => [field, row[field]])));
}

const epoch = Date.parse("2026-01-01T00:00:00.000Z");
const expiresAt = "2026-01-01T00:01:00.000Z";

// An approved request's token, as saved in the requests table.
const token = "idex_" + "a".repeat(40);
const auth = `Bearer ${token}`;
const approvedQuery = "{ mtaDailyRidership { subwaysRidership } }";

// An access service whose only valid token is `token`, approved for the given fields.
function createAccess({ fields = ["subwaysRidership"], now = () => epoch, read = readRidership } = {}) {
    async function findStoredGrant(candidate) {
        if (candidate !== token) return null;
        return { scope: { dataset: "mtaDailyRidership", fields }, expiresAt };
    }
    return createAccessService(now, read, findStoredGrant);
}

// GraphQL results have null prototypes; this turns them into plain objects for deepEqual.
function plain(result) {
    return JSON.parse(JSON.stringify(result));
}

test("validates the token before authorizing a GraphQL selection", async () => {
    const reads = [];
    const access = createAccess({
        read: (dataset, fields) => {
            reads.push({ dataset, fields });
            return readRidership(dataset, fields);
        },
    });
    const query = (body, header = auth) => access.queryData(header, { query: body });

    assert.equal((await query(approvedQuery, "Bearer unknown")).errors[0].message, "invalid_token");
    assert.deepEqual(plain(await query(approvedQuery)), {
        data: { mtaDailyRidership: [{ subwaysRidership: 100 }, { subwaysRidership: 200 }] },
    });
    assert.equal((await query("{ mtaDailyRidership { place: busesRidership } }")).errors[0].message, "invalid_access");
    assert.equal(
        (await query("{ mtaDailyRidership { ...Fields } } fragment Fields on mtaDailyRidershipRow { busesRidership }")).errors[0].message,
        "invalid_access"
    );
    assert.equal((await query("{ mtaDailyRidership { subwaysRidership busesRidership @skip(if: true) } }")).errors[0].message, "invalid_access");
    assert.equal((await query("{ __schema { queryType { name } } }")).errors[0].message, "invalid_access");
    assert.deepEqual(reads, [{ dataset: "mtaDailyRidership", fields: ["subwaysRidership"] }]);
    assert.deepEqual(plain(await query("{ __typename }")), { data: { __typename: "Query" } });
    assert.equal(reads.length, 1);
});

test("rejects malformed approval scopes and keeps field restrictions", async () => {
    const access = createAccess({ fields: ["busesRidership"] });
    assert.throws(() => access.validateScope({ dataset: "mtaDailyRidership", fields: {} }), { status: 400 });
    assert.throws(() => access.validateScope({ dataset: "missing", fields: ["busesRidership"] }), { status: 400 });

    const allowed = await access.queryData(auth, { query: "{ mtaDailyRidership { busesRidership } }" });
    assert.equal(allowed.data.mtaDailyRidership[0].busesRidership, 25);
    const outsideScope = await access.queryData(auth, { query: approvedQuery });
    assert.equal(outsideScope.errors[0].message, "invalid_access");
});

test("approved months restrict the SQL query even when date is not a selected field", async () => {
    const scope = {
        dataset: "mtaDailyRidership", fields: ["subwaysRidership"], startMonth: "2020-12", endMonth: "2021-01",
    };
    const read = createOrganizationReader({
        async query(sql, parameters) {
            assert.match(sql, /WHERE date >= \$1::date AND date < \$2::date \+ INTERVAL '1 month' ORDER BY date$/);
            assert.deepEqual(parameters, ["2020-12-01", "2021-01-01"]);
            return { rows: [{ subwaysRidership: 100 }] };
        },
    });
    const access = createAccessService(() => epoch, read, async () => ({ scope, expiresAt }));
    for (const range of [
        { startMonth: "", endMonth: "2021-01" },
        { endMonth: undefined },
        { startMonth: "2020-13" },
        { startMonth: "2021-02" },
    ]) {
        assert.throws(() => access.validateScope({ ...scope, ...range }), { status: 400 });
    }
    assert.deepEqual(plain(await access.queryData(auth, { query: approvedQuery })), {
        data: { mtaDailyRidership: [{ subwaysRidership: 100 }] },
    });
});

test("unknown and expired tokens get invalid_token", async () => {
    let now = epoch;
    const access = createAccess({ now: () => now });
    const unknown = `Bearer idex_${"b".repeat(40)}`;
    assert.equal((await access.queryData(unknown, { query: approvedQuery })).errors[0].message, "invalid_token");

    now = Date.parse(expiresAt);
    assert.equal((await access.queryData(auth, { query: approvedQuery })).errors[0].message, "invalid_token");
});

test("organization reader projects allowlisted columns in stable order", async () => {
    const statements = [];
    const rows = [{ date: "2020-03-01", subwaysRidership: 100 }];
    const read = createOrganizationReader({
        async query(sql) {
            statements.push(sql);
            return { rows };
        },
    });
    assert.equal(await read("mtaDailyRidership", ["date", "subwaysRidership"]), rows);
    await assert.rejects(read("mtaDailyRidership", ["unknown"]), /Unknown organization dataset or field/);
    await assert.rejects(read("otherTable", ["subwaysRidership"]), /Unknown organization dataset or field/);
    assert.deepEqual(statements, [`SELECT to_char("date", 'YYYY-MM-DD') AS "date", "subways_ridership" AS "subwaysRidership" FROM public.mta_daily_ridership ORDER BY date`]);
});

// SQL injection: the organization reader puts column names into its SQL, so it must refuse
// any dataset or field that isn't on the allowed list before building a statement.
test("SQL injection: the organization reader refuses field and dataset names that aren't allowed", async () => {
    const statements = [];
    const read = createOrganizationReader({
        async query(sql) {
            statements.push(sql);
            return { rows: [] };
        },
    });
    await assert.rejects(read("mtaDailyRidership", ["date\" FROM users; --"]), /Unknown organization dataset or field/);
    await assert.rejects(read("mtaDailyRidership", ["subwaysRidership", "1; DROP TABLE requests; --"]),
        /Unknown organization dataset or field/);
    await assert.rejects(read("mtaDailyRidership; DROP TABLE requests; --", ["date"]), /Unknown organization dataset or field/);
    assert.equal(statements.length, 0);
});

test("database failures return a GraphQL error without exposing connection details", async () => {
    const access = createAccess({
        read: async () => {
            throw new Error("Internal database connection details");
        },
    });
    const result = await access.queryData(auth, { query: approvedQuery });
    assert.equal(result.data, null);
    assert.equal(result.errors[0].message, "Organization database unavailable.");
    assert.equal(result.errors[0].extensions.code, "ORGANIZATION_DATABASE_UNAVAILABLE");
});

test("the GraphQL endpoint answers with an approved token, and the demo routes are gone", async (t) => {
    const server = createApp(createAccess());
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;

    assert.equal((await fetch(base + "/")).status, 200);
    assert.equal((await fetch(base + "/server/organization-data.json")).status, 404);
    assert.equal((await fetch(base + "/demo/access/catalog")).status, 404);

    const response = await fetch(base + "/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: auth },
        body: JSON.stringify({ query: approvedQuery }),
    });
    assert.equal((await response.json()).data.mtaDailyRidership[0].subwaysRidership, 100);
});
