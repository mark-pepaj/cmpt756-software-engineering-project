const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createApp } = require("../../server/index");
const { createRequestService } = require("../../server/requests");
const { createAccessService } = require("../../server/access");

// A pretend requests table with one Submitted request. The UPDATE that records a decision
// only succeeds while the request is still Submitted, like the real query.
function fakeRequestsTable(data) {
    let row = {
        request_id: "REQ-0001", user_id: "requester-id", status: "Submitted", data, reason: "Planning",
        duration_amount: 1, duration_unit: "months", date_of_request: "2026-12-01", access_end_date: null,
        decline_reason: null, close_reason: null, assigned_approver_id: null, api_token: null,
    };
    const updates = [];
    async function query(sql, params) {
        if (!sql.trim().startsWith("UPDATE")) return { rows: [row] };
        updates.push(params);
        if (row.status !== "Submitted") return { rows: [] };
        const [approverId, , status, declineReason, accessEndDate, , apiToken] = params;
        row = { ...row, status, assigned_approver_id: approverId, decline_reason: declineReason,
            access_end_date: accessEndDate, api_token: apiToken };
        return { rows: [row] };
    }
    return { query, updates };
}

test("recording a decision approves with a token, declines with a reason, and refuses bad or repeated decisions", async () => {
    const tokenKey = "ab".repeat(32);
    const access = createAccessService();
    const approval = {
        status: "Approved",
        explanation: "Share the subway counts.",
        piiStatus: "none",
        scope: { dataset: "mtaDailyRidership", fields: ["subwaysRidership"] },
        duration: { amount: 1, unit: "months" },
    };

    // Approval: the request becomes Approved and gets a token for the chosen field only.
    const approvedTable = fakeRequestsTable("Daily subway ridership");
    const requests = createRequestService(approvedTable.query, tokenKey);
    const approved = await requests.decide("approver-id", "REQ-0001", approval, access);
    assert.equal(approved.status, "Approved");
    assert.deepEqual(approved.accessGrant.scope, { dataset: "mtaDailyRidership", fields: ["subwaysRidership"] });
    assert.match(approvedTable.updates[0][6], /^idex_/);

    // A second decision on the same request is refused.
    await assert.rejects(requests.decide("approver-id", "REQ-0001", approval, access), { status: 409, code: "ALREADY_DECIDED" });

    // Decline: the explanation is saved as the decline reason, and there is no token.
    const declinedTable = fakeRequestsTable("Employee names and email addresses");
    const declined = await createRequestService(declinedTable.query, tokenKey).decide("approver-id", "REQ-0001",
        { status: "Declined", explanation: "Personal data is out of scope." }, access);
    assert.equal(declined.status, "Declined");
    assert.equal(declined.declineReason, "Personal data is out of scope.");
    assert.equal(declinedTable.updates[0][6], null);

    // Approving a request that mentions personal data needs a PII decision first; nothing is saved.
    const piiTable = fakeRequestsTable("Customer email addresses");
    await assert.rejects(createRequestService(piiTable.query, tokenKey).decide("approver-id", "REQ-0001", approval, access),
        /Resolve the PII requirement/);
    assert.equal(piiTable.updates.length, 0);
});

test("submitting a request with empty sections returns the missing sections and saves nothing", async (t) => {
    const queries = [];
    const auth = { getUser: () => ({ userId: "requester-id", role: "External Requester" }), pruneExpired() {} };
    const requests = createRequestService(async (sql) => {
        queries.push(sql);
        return { rows: [{ request_id: "REQ-0001" }] };
    });
    const server = createApp(undefined, auth, requests);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));

    const send = (body) => fetch(`http://127.0.0.1:${server.address().port}/api/requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: "idex_session=requester" },
        body: JSON.stringify(body),
    });

    const empty = await send({ data: " ", duration: { amount: 0, unit: "days" } });
    assert.equal(empty.status, 400);
    assert.deepEqual((await empty.json()).missingSections, ["data", "reason", "duration"]);
    assert.equal(queries.length, 0);

    const complete = await send({ data: "Daily ridership", reason: "Report", duration: { amount: 14, unit: "days" } });
    assert.equal(complete.status, 201);
    assert.deepEqual(await complete.json(), { rid: "REQ-0001" });
    assert.equal(queries.length, 1);
});

test("view requests filters in the database and checks whether a request can be closed", async (t) => {
    const queries = [];
    const auth = { getUser: () => ({ userId: "requester-id", role: "External Requester" }), pruneExpired() {} };
    const requests = createRequestService(async (sql, params) => {
        queries.push({ sql, params });
        if (sql.includes("count(*)")) return { rows: [{ total: 5 }] };
        if (sql.startsWith("SELECT status")) return { rows: [{ status: "Declined" }] };
        return { rows: [] };
    });
    const server = createApp(undefined, auth, requests);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const get = (path) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        headers: { Cookie: "idex_session=requester" },
    });

    // getRequests: every request that isn't Completed, for the signed-in user only.
    const list = await get("/api/requests");
    assert.equal(list.status, 200);
    assert.deepEqual(await list.json(), { requests: [], totalCount: 5 });
    assert.match(queries[0].sql, /status <> 'Completed'/);
    assert.deepEqual(queries[0].params, ["requester-id"]);

    // filterRequests: the chosen options become part of the query.
    queries.length = 0;
    await get("/api/requests?statusFilter=Approved&searchRid=0019&startDate=2026-11-01&endDate=2026-12-31");
    assert.deepEqual(queries[0].params, ["requester-id", "Approved", "%0019%", "2026-11-01", "2026-12-31"]);

    assert.equal((await get("/api/requests?statusFilter=Bogus")).status, 400);

    // canCloseRequest: a Declined request can't be closed.
    const check = await get("/api/requests/REQ-0001/can-close");
    assert.deepEqual(await check.json(), { isAllowed: false, status: "Declined" });
});

// Starts the app with a fake signed-in requester and the given fake database query.
// Returns send(path, body): a GET without a body, a POST with one.
async function startRequesterApp(t, query) {
    const auth = { getUser: () => ({ userId: "requester-id", role: "External Requester" }), pruneExpired() {} };
    const server = createApp(undefined, auth, createRequestService(query));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    return (path, body) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", Cookie: "idex_session=requester" },
        body: body ? JSON.stringify(body) : undefined,
    });
}

test("each section must be within its limits, not just filled in", async (t) => {
    const send = await startRequesterApp(t, async () => ({ rows: [{ request_id: "REQ-0001" }] }));
    const missing = async (body) => (await (await send("/api/requests", body)).json()).missingSections;

    assert.deepEqual(await missing({ data: "x", reason: "y", duration: { amount: 1000, unit: "days" } }), ["duration"]);
    assert.deepEqual(await missing({ data: "x", reason: "y", duration: { amount: 2.5, unit: "days" } }), ["duration"]);
    assert.deepEqual(await missing({ data: "x", reason: "y", duration: { amount: 3, unit: "years" } }), ["duration"]);
    assert.deepEqual(await missing({ data: 42, reason: "y", duration: { amount: 3, unit: "weeks" } }), ["data"]);
    assert.deepEqual(await missing({ data: "x", reason: "y" }), ["duration"]);
});

test("filters with badly formatted dates are rejected before reaching the database", async (t) => {
    const queries = [];
    const send = await startRequesterApp(t, async (sql) => {
        queries.push(sql);
        return { rows: [{ total: 0 }] };
    });

    assert.equal((await send("/api/requests?startDate=12/01/2026")).status, 400);
    assert.equal((await send("/api/requests?endDate=tomorrow")).status, 400);
    assert.equal(queries.length, 0);
});

test("closing a request needs a reason and only works while it is Submitted or Approved", async (t) => {
    let canClose = true;
    const updates = [];
    const send = await startRequesterApp(t, async (sql, params) => {
        updates.push({ sql, params });
        if (!canClose) return { rows: [] };
        return { rows: [{ request_id: "REQ-0001", user_id: "requester-id", status: "Completed", close_reason: params[2],
            duration_amount: 1, duration_unit: "days" }] };
    });

    assert.equal((await send("/api/requests/REQ-0001/close", { reason: "  " })).status, 400);
    assert.equal(updates.length, 0);

    const closed = await send("/api/requests/REQ-0001/close", { reason: "No longer needed." });
    assert.equal(closed.status, 200);
    assert.equal((await closed.json()).status, "Completed");
    assert.match(updates[0].sql, /status IN \('Submitted', 'Approved'\)/);
    assert.deepEqual(updates[0].params, ["requester-id", "REQ-0001", "No longer needed."]);

    // Declined or Completed: the database updates nothing, so the server refuses.
    canClose = false;
    assert.equal((await send("/api/requests/REQ-0001/close", { reason: "Again." })).status, 409);
});

test("a request the user doesn't have is not found, whatever is asked about it", async (t) => {
    const params = [];
    const send = await startRequesterApp(t, async (sql, values) => {
        params.push(values);
        return { rows: [] };
    });

    assert.equal((await send("/api/requests/REQ-9999")).status, 404);
    assert.equal((await send("/api/requests/REQ-9999/can-close")).status, 404);
    assert.equal((await send("/api/requests/REQ-9999/token")).status, 404);
    // Every lookup is limited to the signed-in user.
    assert.ok(params.every((values) => values[0] === "requester-id"));
});

// SQL injection: text a user types must reach the database only as a value ($1, $2, ...),
// never as part of the SQL statement itself. This text would break out of a quoted value,
// match every row and delete the table if it were pasted into the SQL.
const SQL_ATTACK = "x' OR '1'='1'; DROP TABLE requests; --";

// True when none of the SQL statements contains any part of the attack.
function sqlIsClean(statements) {
    return statements.every((sql) => !sql.includes(SQL_ATTACK) && !sql.includes("DROP TABLE") && !sql.includes("'1'='1'"));
}

test("SQL injection: filter values are sent as values, never as SQL", async (t) => {
    const queries = [];
    const send = await startRequesterApp(t, async (sql, params) => {
        queries.push({ sql, params });
        return { rows: sql.includes("count(*)") ? [{ total: 0 }] : [] };
    });

    // The Request ID search is the one free-text filter: it goes to the database as a value.
    const search = await send(`/api/requests?searchRid=${encodeURIComponent(SQL_ATTACK)}`);
    assert.equal(search.status, 200);
    assert.deepEqual(queries[0].params, ["requester-id", `%${SQL_ATTACK}%`]);
    assert.ok(sqlIsClean(queries.map(({ sql }) => sql)));

    // A status or date with SQL in it is refused before anything reaches the database.
    queries.length = 0;
    assert.equal((await send(`/api/requests?statusFilter=${encodeURIComponent("Submitted' OR '1'='1")}`)).status, 400);
    assert.equal((await send(`/api/requests?startDate=${encodeURIComponent("2026-01-01' OR '1'='1")}`)).status, 400);
    assert.equal((await send(`/api/requests?endDate=${encodeURIComponent("2026-12-31'; DROP TABLE requests; --")}`)).status, 400);
    assert.equal(queries.length, 0);
});

test("SQL injection: typed request text and close reasons are saved as values, never as SQL", async (t) => {
    const queries = [];
    const send = await startRequesterApp(t, async (sql, params) => {
        queries.push({ sql, params });
        return { rows: [{ request_id: "REQ-0001", user_id: "requester-id", status: "Completed",
            duration_amount: 7, duration_unit: "days" }] };
    });

    // Request Data: the data needed and the reason are saved exactly as typed, as values.
    const saved = await send("/api/requests", { data: SQL_ATTACK, reason: SQL_ATTACK, duration: { amount: 7, unit: "days" } });
    assert.equal(saved.status, 201);
    assert.deepEqual(queries[0].params, ["requester-id", SQL_ATTACK, SQL_ATTACK, 7, "days"]);

    // Close Request: the reason for closing is saved as a value too.
    const closed = await send("/api/requests/REQ-0001/close", { reason: SQL_ATTACK });
    assert.equal(closed.status, 200);
    assert.deepEqual(queries[1].params, ["requester-id", "REQ-0001", SQL_ATTACK]);
    assert.ok(sqlIsClean(queries.map(({ sql }) => sql)));

    // A duration unit with SQL in it isn't one of days, weeks or months, so nothing is saved.
    queries.length = 0;
    const badUnit = await send("/api/requests", { data: "x", reason: "y", duration: { amount: 7, unit: "days'; DROP TABLE requests; --" } });
    assert.deepEqual((await badUnit.json()).missingSections, ["duration"]);
    assert.equal(queries.length, 0);
});

test("SQL injection: a request ID with SQL in it is refused before reaching the database", async (t) => {
    const queries = [];
    const send = await startRequesterApp(t, async (sql) => {
        queries.push(sql);
        return { rows: [] };
    });

    // Request IDs in the address may only contain letters, digits, "-" and "_".
    const rid = encodeURIComponent("REQ-0001' OR '1'='1");
    assert.equal((await send(`/api/requests/${rid}`)).status, 404);
    assert.equal((await send(`/api/requests/${rid}/can-close`)).status, 404);
    assert.equal((await send(`/api/requests/${rid}/close`, { reason: "No longer needed." })).status, 404);
    assert.equal(queries.length, 0);
});

test("when two approvers decide at once, only one decision is recorded", async () => {
    const table = fakeRequestsTable("Daily subway ridership");
    const requests = createRequestService(table.query, "ab".repeat(32));
    const decline = { status: "Declined", explanation: "Not needed." };

    const results = await Promise.allSettled([
        requests.decide("approver-id", "REQ-0001", decline, createAccessService()),
        requests.decide("approver-id", "REQ-0001", decline, createAccessService()),
    ]);
    assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
    assert.equal(results.find(({ status }) => status === "rejected").reason.code, "ALREADY_DECIDED");
});

test("personal data can be approved only when the approver authorizes and confirms it", async () => {
    const approval = {
        status: "Approved",
        explanation: "Contact details are needed for the survey.",
        piiStatus: "authorized",
        scope: { dataset: "mtaDailyRidership", fields: ["subwaysRidership"] },
        duration: { amount: 1, unit: "weeks" },
    };
    const access = createAccessService();

    const unconfirmed = fakeRequestsTable("Customer email addresses");
    await assert.rejects(createRequestService(unconfirmed.query, "ab".repeat(32))
        .decide("approver-id", "REQ-0001", approval, access), /Resolve the PII requirement/);
    assert.equal(unconfirmed.updates.length, 0);

    const confirmed = fakeRequestsTable("Customer email addresses");
    const approved = await createRequestService(confirmed.query, "ab".repeat(32))
        .decide("approver-id", "REQ-0001", { ...approval, piiConfirmed: true }, access);
    assert.equal(approved.status, "Approved");
    assert.equal(approved.accessGrant.allowPii, true);
});

test("request routes use session identities and restrict access to adjudication", async (t) => {
    const calls = [];
    const users = new Map([
        ["requester", { userId: "requester-id", role: "External Requester" }],
        ["approver", { userId: "approver-id", role: "Approver" }],
    ]);
    const auth = { getUser: (sessionId) => users.get(sessionId), pruneExpired() {} };
    const requests = {
        async list(uid, review) {
            calls.push({ uid, review });
            return [];
        },
        async decide(uid, rid, input) {
            calls.push({ uid, rid });
            return { rid, status: input.status };
        },
        async submit(uid) {
            calls.push({ uid });
            return "REQ-0001";
        },
    };
    const server = createApp(undefined, auth, requests);
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const reviewPath = "/api/review/requests";
    const decisionPath = reviewPath + "/REQ-0001/decision";
    const send = (path, session, body) => fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: {
            "Content-Type": "application/json",
            ...(session ? { Cookie: `idex_session=${session}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });

    assert.equal((await send(reviewPath)).status, 401);
    assert.equal((await send(reviewPath, "requester")).status, 403);
    assert.equal((await send(decisionPath, "requester", { status: "Approved" })).status, 403);
    assert.equal((await send("/api/requests", "requester", { uid: "spoofed" })).status, 201);
    assert.deepEqual(await (await send(reviewPath, "approver")).json(), { requests: [] });
    const decision = await send(decisionPath, "approver", { status: "Declined", uid: "spoofed" });
    assert.equal(decision.status, 200);
    assert.deepEqual(await decision.json(), { rid: "REQ-0001", status: "Declined" });
    assert.deepEqual(calls, [
        { uid: "requester-id" },
        { uid: "approver-id", review: true },
        { uid: "approver-id", rid: "REQ-0001" },
    ]);
});
