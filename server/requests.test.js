const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createApp } = require("./index");
const { createRequestService } = require("./requests");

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
