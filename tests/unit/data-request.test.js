// Tests the browser helpers in webpage/requests/shared/js/data-request.js.
// The file is written for the browser, so it runs here with a stand-in `window`.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const source = readFileSync(resolve(__dirname, "../../webpage/requests/shared/js/data-request.js"), "utf8");
const window = {};
runInNewContext(source, { window });
const { REQUEST_STATUS, requestHelpers, dateUtils } = window.idex;

test("only Submitted and Approved requests can be closed", () => {
    assert.equal(requestHelpers.canBeClosed({ status: REQUEST_STATUS.SUBMITTED }), true);
    assert.equal(requestHelpers.canBeClosed({ status: REQUEST_STATUS.APPROVED }), true);
    assert.equal(requestHelpers.canBeClosed({ status: REQUEST_STATUS.DECLINED }), false);
    assert.equal(requestHelpers.canBeClosed({ status: REQUEST_STATUS.COMPLETED }), false);
});

test("durations read naturally in the singular and plural", () => {
    assert.equal(requestHelpers.formatDuration({ amount: 1, unit: "weeks" }), "1 week");
    assert.equal(requestHelpers.formatDuration({ amount: 3, unit: "months" }), "3 months");
    assert.equal(requestHelpers.formatDuration({ amount: 1, unit: "days" }), "1 day");
});

test("days of access left count only for Approved requests and never go below zero", () => {
    const approved = (accessEndDate) => ({ status: REQUEST_STATUS.APPROVED, accessEndDate });
    assert.equal(requestHelpers.getDaysLeft(approved(dateUtils.addDaysToToday(10))), 10);
    assert.equal(requestHelpers.getDaysLeft(approved(dateUtils.addDaysToToday(0))), 0);
    assert.equal(requestHelpers.getDaysLeft(approved(dateUtils.addDaysToToday(-5))), 0);
    assert.equal(requestHelpers.getDaysLeft({ status: REQUEST_STATUS.SUBMITTED, accessEndDate: "2030-01-01" }), null);
    assert.equal(requestHelpers.getDaysLeft({ status: REQUEST_STATUS.APPROVED }), null);
});

test("dates are stored as YYYY-MM-DD and shown like Nov 18, 2026", () => {
    assert.equal(dateUtils.toIsoDate(new Date(2026, 10, 8)), "2026-11-08");
    assert.equal(dateUtils.formatDate("2026-11-18"), "Nov 18, 2026");
    assert.equal(requestHelpers.getBadgeClassName("Approved"), "badge badge--approved");
});
