const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const { createContext, Script } = require("node:vm");

const sharedScripts = resolve(__dirname, "../webpage/requests/shared/js");
const scripts = ["data-request.js", "request-service.js"].map((filename) =>
    new Script(readFileSync(resolve(sharedScripts, filename), "utf8"), { filename })
);

const reviewTime = new Date(2025, 0, 31, 12);
class ReviewDate extends Date {
    constructor(...args) {
        super(...(args.length ? args : [reviewTime.getTime()]));
    }

    static now() {
        return reviewTime.getTime();
    }
}

function createFixture({ issueAccess = async () => ({ grantId: "test-grant" }) } = {}) {
    const storage = new Map();
    const window = {
        setTimeout: queueMicrotask,
        sessionStorage: {
            getItem: (key) => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value),
        },
    };
    const context = createContext({ window, Date: ReviewDate });
    scripts.forEach((script) => script.runInContext(context));

    const issued = [];
    const revoked = [];
    window.idex.accessService = {
        async getCatalog() {
            return {
                live: true,
                datasets: [{ id: "customers", fields: [{ id: "region" }, { id: "email", pii: true }] }],
            };
        },
        async issueAccess(input) {
            issued.push(input);
            return issueAccess(input);
        },
        async revokeAccess(...args) {
            revoked.push(args);
        },
    };

    const service = window.idex.requestService;
    const requester = service.currentUserId;
    const approver = service.demoApproverId;
    const duration = { amount: 1, unit: "months" };
    return {
        service,
        requester,
        approver,
        issued,
        revoked,
        submit: (data = "Customer counts by region") => service.saveRequest(requester, data, "Planning", duration),
        getRequest: (rid) => service.getDetails(requester, rid),
        approve: (rid, overrides = {}) => service.recordDecision(approver, rid, {
            status: "Approved",
            explanation: "  Share aggregate data.  ",
            piiStatus: "none",
            scope: { dataset: "customers", fields: ["region"] },
            duration,
            ...overrides,
        }),
    };
}

function plain(record) {
    // Objects returned by the browser scripts have prototypes from a separate VM realm.
    return JSON.parse(JSON.stringify(record));
}

test("only the approver can read incoming requests and record decisions", async () => {
    const { service, requester, approver, submit, getRequest, issued } = createFixture();
    const rid = await submit("Customer email addresses");

    await assert.rejects(service.viewIncomingRequests(requester), /need a data approver account/);
    await assert.rejects(service.viewReviewDetails(requester, rid), /need a data approver account/);
    await assert.rejects(service.recordDecision(requester, rid, {
        status: "Declined",
        explanation: "Leave this pending",
    }), /need a data approver account/);

    const inbox = await service.viewIncomingRequests(approver);
    assert.ok(inbox.some((request) => request.rid === rid && request.status === "Submitted"));
    const details = await service.viewReviewDetails(approver, rid);
    assert.equal(details.uid, requester);
    assert.equal(details.containsPii, true);
    assert.equal((await getRequest(rid)).status, "Submitted");
    assert.equal(issued.length, 0);
});

test("invalid approvals leave the request pending and issue no grant", async () => {
    const { submit, approve, getRequest, issued } = createFixture();
    const rid = await submit("Customer email addresses");

    const cases = [
        [{ explanation: "  " }, /Enter a decision explanation/],
        [{ piiStatus: "excluded", duration: { amount: 0, unit: "days" } }, /positive whole-number duration/],
        [{ piiStatus: "none" }, /Resolve the PII requirement/],
        [{ piiStatus: "authorized", piiConfirmed: false }, /Resolve the PII requirement/],
        [{ piiStatus: "excluded", scope: { dataset: "customers", fields: ["email"] } }, /Remove the PII fields/],
        [{ piiStatus: "excluded", scope: { dataset: "customers", fields: ["missing"] } }, /valid permitted field/],
    ];
    for (const [overrides, error] of cases) {
        await assert.rejects(approve(rid, overrides), error);
        const request = await getRequest(rid);
        assert.equal(request.status, "Submitted");
        assert.equal(request.decision, undefined);
        assert.equal(request.notification, undefined);
        assert.equal(request.accessGrant, undefined);
    }
    assert.equal(issued.length, 0);
});

test("approval stores a scoped, expiring grant and notifies the requester", async () => {
    const { requester, approver, submit, approve, getRequest, issued } = createFixture();
    const rid = await submit();
    await approve(rid);

    const request = await getRequest(rid);
    const expiresAt = new Date(2025, 1, 28, 12).toISOString();
    const scope = { dataset: "customers", fields: ["region"] };
    assert.equal(request.status, "Approved");
    assert.deepEqual(plain(request.decision), {
        explanation: "Share aggregate data.",
        approverId: approver,
        piiStatus: "none",
        date: reviewTime.toISOString(),
    });
    assert.deepEqual(plain(request.notification), {
        uid: requester, rid, status: "Approved", date: reviewTime.toISOString(),
    });
    assert.deepEqual(plain(request.accessGrant), {
        scope, duration: { amount: 1, unit: "months" }, grantId: "test-grant", expiresAt, allowPii: false,
    });
    assert.equal(request.accessEndDate, "2025-02-28");
    assert.deepEqual(plain(issued), [{ uid: requester, rid, expiresAt, scope, allowPii: false }]);

    await assert.rejects(approve(rid), { code: "ALREADY_DECIDED" });
    assert.equal(issued.length, 1);
});

test("denial saves the explanation and notification without granting access", async () => {
    const { service, requester, approver, submit, getRequest, issued } = createFixture();
    const rid = await submit("Customer email addresses");
    const decision = { status: "Declined", explanation: "  Personal data is out of scope.  " };

    await assert.rejects(service.recordDecision(approver, rid, { ...decision, explanation: "" }),
        /Enter a decision explanation/);
    assert.equal((await getRequest(rid)).status, "Submitted");
    await service.recordDecision(approver, rid, decision);

    const request = await getRequest(rid);
    assert.equal(request.status, "Declined");
    assert.equal(request.declineReason, "Personal data is out of scope.");
    assert.equal(request.decision.piiStatus, "not-released");
    assert.deepEqual(plain(request.notification), {
        uid: requester, rid, status: "Declined", date: reviewTime.toISOString(),
    });
    assert.equal(request.accessGrant, undefined);
    assert.equal(issued.length, 0);
    await assert.rejects(service.viewTokens(requester, rid), /invalidAccess/);
});

test("failed grant issuance leaves the request pending and retryable", async () => {
    let failIssuance = true;
    const { submit, approve, getRequest, issued } = createFixture({
        async issueAccess() {
            if (failIssuance) {
                throw new Error("Access service unavailable");
            }
            return { grantId: "retry-grant" };
        },
    });
    const rid = await submit();

    await assert.rejects(approve(rid), /Access service unavailable/);
    const pending = await getRequest(rid);
    assert.equal(pending.status, "Submitted");
    assert.equal(pending.decision, undefined);
    assert.equal(pending.notification, undefined);
    assert.equal(pending.accessGrant, undefined);

    failIssuance = false;
    await approve(rid);
    assert.equal((await getRequest(rid)).accessGrant.grantId, "retry-grant");
    assert.equal(issued.length, 2);
});

function deferIssuance() {
    let markStarted;
    let resolveGrant;
    const started = new Promise((resolve) => { markStarted = resolve; });
    const grant = new Promise((resolve) => { resolveGrant = resolve; });
    return {
        started,
        issueAccess() {
            markStarted();
            return grant;
        },
        finish: () => resolveGrant({ grantId: "deferred-grant" }),
    };
}

test("concurrent approvals issue only one grant", async () => {
    const issuance = deferIssuance();
    const { submit, approve, getRequest, issued } = createFixture({ issueAccess: issuance.issueAccess });
    const rid = await submit();

    const first = approve(rid);
    await issuance.started;
    await assert.rejects(approve(rid), /already being recorded/);
    issuance.finish();
    await first;

    assert.equal((await getRequest(rid)).accessGrant.grantId, "deferred-grant");
    assert.equal(issued.length, 1);
});

test("closing during grant issuance rolls back the new grant and preserves closure", async () => {
    const issuance = deferIssuance();
    const { service, requester, submit, approve, getRequest, issued, revoked } = createFixture({
        issueAccess: issuance.issueAccess,
    });
    const rid = await submit();

    const approval = approve(rid);
    await issuance.started;
    await service.closeRequest(requester, rid, "Data is no longer needed.");
    const rejectedApproval = assert.rejects(approval, { code: "ALREADY_DECIDED" });
    issuance.finish();
    await rejectedApproval;

    const request = await getRequest(rid);
    assert.equal(request.status, "Completed");
    assert.equal(request.closeReason, "Data is no longer needed.");
    assert.equal(request.accessGrant, undefined);
    assert.equal(request.notification, undefined);
    assert.equal(issued.length, 1);
    assert.deepEqual(revoked, [[requester, rid, "deferred-grant"]]);
});
