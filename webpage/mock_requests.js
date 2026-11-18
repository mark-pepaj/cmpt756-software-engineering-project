// IDeX - mock data requests, shared by the Request Data, View Requests and Request Details pages.
// Frontend only: every function here stands in for a backend call and will be replaced by the real API.
// The function names follow the View Requests class and sequence diagrams (RequestManager).
//
// Changes (submitting or closing a request) and the Demo panel settings are kept in sessionStorage,
// so they survive moving between pages in the same tab. Delete this file once the backend exists.

(function () {
    "use strict";

    const STORE_KEY = "idex-mock-requests";
    const DEMO_KEY = "idex-mock-demo";
    const MOCK_UID = "U-1001";
    const LATENCY_MS = 700;
    const SLOW_LATENCY_MS = 2500;
    const DAY_MS = 24 * 60 * 60 * 1000;

    // ---- Dates ----

    // Dates are ISO strings ("2026-11-12") so they compare correctly as text.
    function toIso(date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, "0");
        const d = String(date.getDate()).padStart(2, "0");
        return y + "-" + m + "-" + d;
    }

    function today() {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }

    function daysFromToday(n) {
        return toIso(new Date(today().getTime() + n * DAY_MS));
    }

    // ---- Seed data ----
    // Dates are relative to today so the demo always looks current.

    function seedRequests() {
        return [
            {
                rid: "REQ-0421", date: daysFromToday(-5), status: "Submitted",
                data: "Monthly order totals by region (order date, region, product category, revenue) from Jan 2025 to Oct 2026.",
                reason: "I’m building the quarterly sales forecast and need two years of regional order history to model seasonal trends.",
                duration: { amount: 30, unit: "days" },
            },
            {
                rid: "REQ-0417", date: daysFromToday(-12), status: "Approved",
                data: "Weekly support ticket counts by product, Jan to Oct 2026.",
                reason: "To find which products create the most support work before the Q1 roadmap review.",
                duration: { amount: 4, unit: "weeks" },
                accessEndDate: daysFromToday(27),
            },
            {
                rid: "REQ-0398", date: daysFromToday(-20), status: "Declined",
                data: "Customer names, emails and phone numbers for all accounts created in 2026.",
                reason: "To send a satisfaction survey to new customers.",
                duration: { amount: 2, unit: "months" },
                declineReason: "This project isn’t cleared to use customer contact details. Ask the Marketing team to send the survey through the approved email tool instead.",
            },
            {
                rid: "REQ-0384", date: daysFromToday(-29), status: "Submitted",
                data: "Daily website sessions and sign-ups by traffic source for the last 12 months.",
                reason: "To measure how the spring campaign affected sign-ups compared with last year.",
                duration: { amount: 2, unit: "weeks" },
            },
            {
                rid: "REQ-0362", date: daysFromToday(-42), status: "Approved",
                data: "Warehouse inventory levels by SKU and location, updated daily, from Jul to Oct 2026.",
                reason: "To build a restocking model that flags items likely to run out.",
                duration: { amount: 3, unit: "months" },
                accessEndDate: daysFromToday(50),
            },
            {
                rid: "REQ-0347", date: daysFromToday(-56), status: "Declined",
                data: "Employee salary and bonus data for every department, 2024 to 2026.",
                reason: "To compare pay across departments for a team presentation.",
                duration: { amount: 1, unit: "months" },
                declineReason: "Pay data can only be shared with HR. Use the anonymized pay-band summary on the HR dashboard instead.",
            },
            {
                rid: "REQ-0331", date: daysFromToday(-68), status: "Approved",
                data: "Product return reasons and refund amounts by product line, Jan to Sep 2026.",
                reason: "To find which product lines have the most quality-related returns.",
                duration: { amount: 6, unit: "months" },
                accessEndDate: daysFromToday(112),
            },
            {
                rid: "REQ-0310", date: daysFromToday(-82), status: "Submitted",
                data: "Average delivery times by carrier and region for 2026.",
                reason: "To prepare for the carrier contract renewal meeting.",
                duration: { amount: 10, unit: "days" },
            },
            {
                rid: "REQ-0295", date: daysFromToday(-95), status: "Completed",
                data: "Mobile app crash reports by app version and device, May to Jul 2026.",
                reason: "To decide which devices to prioritize in the next app release.",
                duration: { amount: 1, unit: "months" },
                closeReason: "The release was planned with the data from the public crash dashboard, so I didn’t need this anymore.",
            },
            {
                rid: "REQ-0270", date: daysFromToday(-120), status: "Completed",
                data: "Store foot traffic by hour for the downtown locations, Q2 2026.",
                reason: "To plan staff schedules for the summer.",
                duration: { amount: 2, unit: "weeks" },
                closeReason: "The schedules are done.",
            },
        ];
    }

    // ---- Storage (falls back to memory when sessionStorage is blocked) ----

    let memoryRequests = null;
    let memoryDemo = { empty: false, fail: false, slow: false };

    function readStore(key) {
        try {
            const raw = window.sessionStorage.getItem(key);
            return raw ? JSON.parse(raw) : null;
        } catch (err) {
            return null;
        }
    }

    function writeStore(key, value) {
        try {
            window.sessionStorage.setItem(key, JSON.stringify(value));
        } catch (err) {
            // Storage is unavailable; the in-memory copy is used instead.
        }
    }

    function loadRequests() {
        const stored = readStore(STORE_KEY);
        if (Array.isArray(stored)) return stored;
        if (!memoryRequests) memoryRequests = seedRequests();
        return memoryRequests;
    }

    function saveRequests(requests) {
        memoryRequests = requests;
        writeStore(STORE_KEY, requests);
    }

    function getDemo() {
        const stored = readStore(DEMO_KEY);
        return stored ? Object.assign({}, memoryDemo, stored) : Object.assign({}, memoryDemo);
    }

    function setDemo(changes) {
        memoryDemo = Object.assign(getDemo(), changes);
        writeStore(DEMO_KEY, memoryDemo);
    }

    function resetDemoData() {
        memoryRequests = seedRequests();
        saveRequests(memoryRequests);
    }

    // ---- Fake network ----

    function respond(produce) {
        const demo = getDemo();
        return new Promise((resolve, reject) => {
            setTimeout(() => {
                if (demo.fail) {
                    reject(new Error("Simulated server failure"));
                    return;
                }
                try {
                    resolve(produce(demo));
                } catch (err) {
                    reject(err);
                }
            }, demo.slow ? SLOW_LATENCY_MS : LATENCY_MS);
        });
    }

    function newestFirst(a, b) {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return a.rid < b.rid ? 1 : -1;
    }

    function copy(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function userRequests(demo) {
        return demo.empty ? [] : loadRequests();
    }

    // ---- RequestManager stand-ins ----

    // Every request that isn't Completed, newest first.
    function getRequests(uid) {
        return filterRequests(uid, {});
    }

    // filters: { startDate, endDate, statusFilter, searchRID }. Empty values are ignored.
    // An empty statusFilter means "All active": everything except Completed.
    // Resolves to { requests, total } where total counts all of the user's requests.
    function filterRequests(uid, filters) {
        return respond((demo) => {
            const all = userRequests(demo);
            const search = (filters.searchRID || "").trim().toLowerCase();
            const matches = all.filter((r) => {
                if (filters.statusFilter) {
                    if (r.status !== filters.statusFilter) return false;
                } else if (r.status === "Completed") {
                    return false;
                }
                if (search && r.rid.toLowerCase().indexOf(search) === -1) return false;
                if (filters.startDate && r.date < filters.startDate) return false;
                if (filters.endDate && r.date > filters.endDate) return false;
                return true;
            });
            return { requests: copy(matches.sort(newestFirst)), total: all.length };
        });
    }

    // Resolves to the request, or null when the user has no request with that ID.
    function getDetails(uid, rid) {
        return respond((demo) => {
            const found = userRequests(demo).find((r) => r.rid.toLowerCase() === String(rid).toLowerCase());
            return found ? copy(found) : null;
        });
    }

    // Resolves to { allowed, status }. Only Submitted and Approved requests can be closed.
    function canCloseRequest(uid, rid) {
        return respond((demo) => {
            const found = userRequests(demo).find((r) => r.rid === rid);
            if (!found) throw new Error("Request not found");
            return { allowed: canBeClosed(found), status: found.status };
        });
    }

    // Marks the request Completed and saves the reason. Resolves to the updated request.
    function closeRequest(uid, rid, reason) {
        return respond(() => {
            const requests = loadRequests();
            const found = requests.find((r) => r.rid === rid);
            if (!found) throw new Error("Request not found");
            if (!canBeClosed(found)) throw new Error("Request cannot be closed");
            found.status = "Completed";
            found.closeReason = reason;
            delete found.accessEndDate;
            saveRequests(requests);
            console.info("[mock] " + rid + " closed. A \"Request Closed\" notification would be sent now.");
            return copy(found);
        });
    }

    // Called by the Request Data page so a newly submitted request shows up in My Requests.
    function addRequest(request) {
        const requests = loadRequests();
        requests.push({
            rid: request.id,
            date: toIso(today()),
            status: "Submitted",
            data: request.dataNeeded,
            reason: request.reason,
            duration: request.duration,
        });
        saveRequests(requests);
    }

    // ---- DataRequest helpers ----

    function canBeClosed(request) {
        return request.status === "Submitted" || request.status === "Approved";
    }

    // Whole days of access left for an Approved request, or null when it doesn't apply.
    function getDaysLeft(request) {
        if (request.status !== "Approved" || !request.accessEndDate) return null;
        const end = new Date(request.accessEndDate + "T00:00:00");
        return Math.max(0, Math.round((end - today()) / DAY_MS));
    }

    // ---- Formatting ----

    function formatDate(iso) {
        const date = new Date(iso + "T00:00:00");
        return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    }

    // { amount: 1, unit: "weeks" } -> "1 week"; { amount: 3, unit: "months" } -> "3 months".
    function formatDuration(duration) {
        const unit = duration.amount === 1 ? duration.unit.replace(/s$/, "") : duration.unit;
        return duration.amount + " " + unit;
    }

    window.IdexMock = {
        UID: MOCK_UID,
        getRequests,
        filterRequests,
        getDetails,
        canCloseRequest,
        closeRequest,
        addRequest,
        canBeClosed,
        getDaysLeft,
        formatDate,
        formatDuration,
        getDemo,
        setDemo,
        resetDemoData,
    };
})();
