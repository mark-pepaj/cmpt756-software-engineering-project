/*
 * request-service.js
 * A stand-in for the backend (the "Request Manager" and "IDeX-DB" in the sequence diagrams).
 * Every function the pages call returns a Promise, the same way a real API call would,
 * so the pages won't need to change much when this file is swapped for real fetch() calls.
 *
 * The requests are kept in sessionStorage, so a request you submit or close stays that way
 * while you move between pages in the same browser tab.
 *
 * Needs: data-request.js (load it before this file).
 */

(function (window) {
    "use strict";

    const idex = window.idex;
    const { dateUtils, REQUEST_STATUS, requestHelpers } = idex;

    // Until login is connected, every page acts as this one signed-in user.
    const CURRENT_USER_ID = "U-1001";
    const DEMO_APPROVER_ID = "A-1001";

    // Placeholder address of the GraphQL API that approved requesters call from their own tools.
    // The backend team will provide the real one.
    const API_ENDPOINT = "https://api.idex.example/graphql";

    const REQUESTS_STORAGE_KEY = "idex-requests";
    const DEMO_SETTINGS_STORAGE_KEY = "idex-demo-settings";

    // How long the fake server takes to answer, in milliseconds.
    const NORMAL_DELAY_MS = 700;
    const SLOW_DELAY_MS = 2500;

    const DEFAULT_DEMO_SETTINGS = Object.freeze({
        simulateNoRequests: false,
        simulateServerFailure: false,
        simulateSlowLoading: false,
    });


    // ---------------------------------------------------------------------
    // Sample requests shown when the page first opens.
    // Dates are relative to today so the sample data always looks current.
    // ---------------------------------------------------------------------

    function createSampleRequests() {
        const samples = [
            {
                rid: "REQ-0421", date: dateUtils.addDaysToToday(-5), status: REQUEST_STATUS.SUBMITTED,
                data: "Daily subway and bus ridership by date.",
                reason: "To compare seasonal travel patterns across subway and bus routes.",
                duration: { amount: 30, unit: "days" },
            },
            {
                rid: "REQ-0417", date: dateUtils.addDaysToToday(-12), status: REQUEST_STATUS.APPROVED,
                data: "Daily subway ridership by date.",
                reason: "To track changes in subway ridership over time.",
                duration: { amount: 4, unit: "weeks" },
                sampleDataset: "mtaDailyRidership",
                accessEndDate: dateUtils.addDaysToToday(27),
            },
            {
                rid: "REQ-0398", date: dateUtils.addDaysToToday(-20), status: REQUEST_STATUS.DECLINED,
                data: "Customer names, emails and phone numbers for all accounts created in 2026.",
                reason: "To send a satisfaction survey to new customers.",
                duration: { amount: 2, unit: "months" },
                declineReason: "This project isn’t cleared to use customer contact details. Ask the Marketing team to send the survey through the approved email tool instead.",
            },
            {
                rid: "REQ-0384", date: dateUtils.addDaysToToday(-29), status: REQUEST_STATUS.SUBMITTED,
                data: "Daily Access-A-Ride trip counts by date.",
                reason: "To understand changes in paratransit demand.",
                duration: { amount: 2, unit: "weeks" },
            },
            {
                rid: "REQ-0362", date: dateUtils.addDaysToToday(-42), status: REQUEST_STATUS.APPROVED,
                data: "Daily bus ridership by date.",
                reason: "To compare weekday and weekend bus demand.",
                duration: { amount: 3, unit: "months" },
                sampleDataset: "mtaDailyRidership",
                accessEndDate: dateUtils.addDaysToToday(50),
            },
            {
                rid: "REQ-0347", date: dateUtils.addDaysToToday(-56), status: REQUEST_STATUS.DECLINED,
                data: "Employee salary and bonus data for every department, 2024 to 2026.",
                reason: "To compare pay across departments for a team presentation.",
                duration: { amount: 1, unit: "months" },
                declineReason: "Pay data can only be shared with HR. Use the anonymized pay-band summary on the HR dashboard instead.",
            },
            {
                rid: "REQ-0331", date: dateUtils.addDaysToToday(-68), status: REQUEST_STATUS.APPROVED,
                data: "Daily Long Island Rail Road and Metro-North ridership by date.",
                reason: "To compare ridership trends across the commuter rail systems.",
                duration: { amount: 6, unit: "months" },
                sampleDataset: "mtaDailyRidership",
                accessEndDate: dateUtils.addDaysToToday(112),
            },
            {
                rid: "REQ-0310", date: dateUtils.addDaysToToday(-82), status: REQUEST_STATUS.SUBMITTED,
                data: "Daily bridges and tunnels traffic by date.",
                reason: "To identify seasonal traffic patterns.",
                duration: { amount: 10, unit: "days" },
            },
            {
                rid: "REQ-0295", date: dateUtils.addDaysToToday(-95), status: REQUEST_STATUS.COMPLETED,
                data: "Mobile app crash reports by app version and device, May to Jul 2026.",
                reason: "To decide which devices to prioritize in the next app release.",
                duration: { amount: 1, unit: "months" },
                closeReason: "The release was planned with the data from the public crash dashboard, so I didn’t need this anymore.",
            },
            {
                rid: "REQ-0270", date: dateUtils.addDaysToToday(-120), status: REQUEST_STATUS.COMPLETED,
                data: "Store foot traffic by hour for the downtown locations, Q2 2026.",
                reason: "To plan staff schedules for the summer.",
                duration: { amount: 2, unit: "weeks" },
                closeReason: "The schedules are done.",
            },
        ];

        return samples.map((sample) => Object.assign({ uid: CURRENT_USER_ID }, sample));
    }


    // ---------------------------------------------------------------------
    // Storage helpers. If the browser blocks sessionStorage (some private
    // windows do), the data is kept in memory for as long as the page is open.
    // ---------------------------------------------------------------------

    const memoryStore = {};

    function readFromStorage(key) {
        try {
            const savedText = window.sessionStorage.getItem(key);
            if (savedText) {
                return JSON.parse(savedText);
            }
        } catch (error) {
            // Storage is blocked or the saved text is broken, so fall back to memory.
        }
        return memoryStore[key] || null;
    }

    function writeToStorage(key, value) {
        memoryStore[key] = value;
        try {
            window.sessionStorage.setItem(key, JSON.stringify(value));
        } catch (error) {
            // Storage is blocked; the in-memory copy above is used instead.
        }
    }

    // The fake IDeX-DB table: a list of plain request objects.
    function loadRequestTable() {
        const savedRequests = readFromStorage(REQUESTS_STORAGE_KEY);
        if (Array.isArray(savedRequests)) {
            return savedRequests;
        }
        const sampleRequests = createSampleRequests();
        writeToStorage(REQUESTS_STORAGE_KEY, sampleRequests);
        return sampleRequests;
    }

    function saveRequestTable(requests) {
        writeToStorage(REQUESTS_STORAGE_KEY, requests);
    }


    // ---------------------------------------------------------------------
    // Fake network: waits a moment, then answers or fails based on the demo settings.
    // ---------------------------------------------------------------------

    function getDemoSettings() {
        return Object.assign({}, DEFAULT_DEMO_SETTINGS, readFromStorage(DEMO_SETTINGS_STORAGE_KEY));
    }

    function updateDemoSettings(changes) {
        writeToStorage(DEMO_SETTINGS_STORAGE_KEY, Object.assign(getDemoSettings(), changes));
    }

    function resetDemoData() {
        saveRequestTable(createSampleRequests());
    }

    // Runs "handleRequest" after a short delay, like a server would.
    function simulateServerCall(handleRequest) {
        const settings = getDemoSettings();
        const delay = settings.simulateSlowLoading ? SLOW_DELAY_MS : NORMAL_DELAY_MS;

        return new Promise((resolve, reject) => {
            window.setTimeout(() => {
                if (settings.simulateServerFailure) {
                    reject(new Error("Simulated server failure"));
                    return;
                }
                try {
                    resolve(handleRequest(settings));
                } catch (error) {
                    reject(error);
                }
            }, delay);
        });
    }

    // Makes a copy of a request, so a page can't change the stored one by accident.
    function copyRequest(row) {
        return JSON.parse(JSON.stringify(row));
    }

    // All requests that belong to one user, as copies.
    function findUserRequests(uid, settings) {
        if (settings.simulateNoRequests) {
            return [];
        }
        return loadRequestTable()
            .filter((row) => row.uid === uid)
            .map(copyRequest);
    }

    // Sort order for the request window: newest date first, then highest ID first.
    function compareNewestFirst(first, second) {
        if (first.date !== second.date) {
            return first.date < second.date ? 1 : -1;
        }
        return first.rid < second.rid ? 1 : -1;
    }

    // A made-up API token for a request. The real token is created by the backend when the
    // request is approved (generateToken in the Token Issuance sequence).
    function createSampleToken(rid) {
        const digits = rid.replace(/\D/g, "");
        return `idx_demo_${digits}_7Hq2LmZr9vK4tW8pXc1N${digits.slice(-2)}f9a`;
    }

    // Makes the next ID after the highest one in use, for example REQ-0422 after REQ-0421.
    function filterRequestRows(allRequests, options) {
        const searchText = (options.searchRid || "").trim().toLowerCase();

        const matchingRequests = allRequests.filter((request) => {
            const isStatusMatch = options.statusFilter
                ? request.status === options.statusFilter
                : request.status !== REQUEST_STATUS.COMPLETED;
            const isIdMatch = !searchText || request.rid.toLowerCase().includes(searchText);
            const isAfterStart = !options.startDate || request.date >= options.startDate;
            const isBeforeEnd = !options.endDate || request.date <= options.endDate;
            return isStatusMatch && isIdMatch && isAfterStart && isBeforeEnd;
        });

        return {
            requests: matchingRequests.sort(compareNewestFirst),
            totalCount: allRequests.length,
        };
    }

    function generateRequestId(requests) {
        const highestNumber = requests.reduce((highest, request) => {
            const number = Number(request.rid.replace(/\D/g, ""));
            return Math.max(highest, number);
        }, 0);
        return "REQ-" + String(highestNumber + 1).padStart(4, "0");
    }

    function authorizeApprover(uid) {
        if (uid !== DEMO_APPROVER_ID) {
            throw new Error("You need a data approver account to review incoming requests.");
        }
    }

    function containsPotentialPii(request) {
        return /\b(?:pii|personal(?:ly identifiable)?|names?|e[- ]?mails?|phone|addresses?|salary|salaries|passport|ssn|contact|payment|license plates?)\b/i.test(request.data);
    }

    function findPendingReview(requests, rid) {
        const request = requests.find((row) => row.rid === rid);
        if (!request) {
            throw new Error("This request could not be found.");
        }
        if (request.status !== REQUEST_STATUS.SUBMITTED) {
            const error = new Error("This request has already been decided or closed.");
            error.code = "ALREADY_DECIDED";
            throw error;
        }
        return request;
    }

    function getReviewExpiry({ amount, unit }, now) {
        if (!Number.isSafeInteger(amount) || amount < 1 || !["days", "weeks", "months"].includes(unit)) {
            throw new Error("Enter a positive whole-number duration.");
        }
        const expiry = new Date(now);
        if (unit === "months") {
            const day = expiry.getDate();
            expiry.setDate(1);
            expiry.setMonth(expiry.getMonth() + amount + 1, 0);
            expiry.setDate(Math.min(day, expiry.getDate()));
        } else {
            expiry.setDate(expiry.getDate() + amount * (unit === "weeks" ? 7 : 1));
        }
        if (!Number.isFinite(expiry.getTime()) || expiry.getFullYear() > 9999) {
            throw new Error("Enter a shorter duration.");
        }
        return expiry;
    }

    const pendingDecisions = new Set();


    // ---------------------------------------------------------------------
    // The functions the pages call (available as window.idex.requestService).
    // Names follow the sequence diagrams.
    // ---------------------------------------------------------------------

    const requestService = {
        // The signed-in user's ID (for the pages to pass into the functions below)
        // and first name (for the welcome on the Home page).
        currentUserId: CURRENT_USER_ID,
        demoApproverId: DEMO_APPROVER_ID,

        /**
         * Request Data sequence: saveRequest(UID, data, reason, duration).
         * Saves a new request with the status Submitted and resolves to its new unique ID.
         */
        saveRequest(uid, data, reason, duration) {
            return simulateServerCall(() => {
                const requests = loadRequestTable();
                const rid = generateRequestId(requests);
                requests.push({
                    rid,
                    uid,
                    data,
                    reason,
                    duration,
                    status: REQUEST_STATUS.SUBMITTED,
                    date: dateUtils.toIsoDate(dateUtils.getToday()),
                });
                saveRequestTable(requests);
                return rid;
            });
        },

        viewIncomingRequests(uid) {
            return simulateServerCall((settings) => {
                authorizeApprover(uid);
                return settings.simulateNoRequests ? [] : loadRequestTable()
                    .map(({ rid, uid, data, date, status }) => ({ rid, uid, data, date, status }))
                    .sort(compareNewestFirst);
            });
        },

        viewReviewDetails(uid, rid) {
            return simulateServerCall((settings) => {
                authorizeApprover(uid);
                const request = !settings.simulateNoRequests && loadRequestTable().find((row) => row.rid === rid);
                if (!request) {
                    throw new Error("This request could not be found.");
                }
                return { ...copyRequest(request), containsPii: containsPotentialPii(request) };
            });
        },

        recordDecision(uid, rid, decision) {
            return simulateServerCall(async () => {
                authorizeApprover(uid);
                if (pendingDecisions.has(rid)) {
                    throw new Error("A decision is already being recorded for this request.");
                }
                pendingDecisions.add(rid);
                try {
                    let requests = loadRequestTable();
                    let request = findPendingReview(requests, rid);
                    const { status, piiStatus, piiConfirmed, scope, duration } = decision;
                    const explanation = decision.explanation.trim();
                    if (!explanation) {
                        throw new Error("Enter a decision explanation.");
                    }
                    if (![REQUEST_STATUS.APPROVED, REQUEST_STATUS.DECLINED].includes(status)) {
                        throw new Error("Select approval or denial.");
                    }

                    const now = new Date();
                    let accessGrant;
                    let accessEndDate;
                    if (status === REQUEST_STATUS.APPROVED) {
                        const piiFlagged = containsPotentialPii(request);
                        if (!["none", "excluded", "authorized"].includes(piiStatus)
                            || (piiFlagged && piiStatus === "none")
                            || (piiStatus === "authorized" && !piiConfirmed)) {
                            throw new Error("Resolve the PII requirement before approving this request.");
                        }

                        const expiry = getReviewExpiry(duration, now);
                        const expiresAt = expiry.toISOString();
                        const access = idex.accessService;
                        const catalog = await access.getCatalog();
                        const dataset = catalog.datasets.find((item) => item.id === scope.dataset);
                        const fields = new Set(scope.fields);
                        if (!dataset || !fields.size || [...fields].some((id) => !dataset.fields.find((field) => field.id === id))) {
                            throw new Error("Select a dataset and at least one valid permitted field.");
                        }
                        const allowPii = piiStatus === "authorized";
                        if (!allowPii && dataset.fields.some((field) => field.pii && fields.has(field.id))) {
                            throw new Error("Remove the PII fields from the scope or authorize their inclusion.");
                        }

                        const approvedScope = { dataset: dataset.id, fields: [...fields] };
                        const grant = catalog.live
                            ? await access.issueAccess({ uid: request.uid, rid, expiresAt, scope: approvedScope, allowPii })
                            : null;
                        try {
                            requests = loadRequestTable();
                            request = findPendingReview(requests, rid);
                        } catch (error) {
                            if (grant) {
                                await access.revokeAccess(request.uid, rid, grant.grantId);
                            }
                            throw error;
                        }
                        accessGrant = { scope: approvedScope, duration, grantId: grant?.grantId, expiresAt, allowPii };
                        accessEndDate = dateUtils.toIsoDate(expiry);
                    }

                    request.status = status;
                    request.decision = {
                        explanation,
                        approverId: uid,
                        piiStatus: accessGrant ? piiStatus : "not-released",
                        date: now.toISOString(),
                    };
                    request.notification = { uid: request.uid, rid, status, date: now.toISOString() };
                    if (accessGrant) {
                        request.accessGrant = accessGrant;
                        request.accessEndDate = accessEndDate;
                    } else {
                        request.declineReason = explanation;
                    }
                    saveRequestTable(requests);
                    return copyRequest(request);
                } finally {
                    pendingDecisions.delete(rid);
                }
            });
        },

        /**
         * View Requests sequence: getRequests(UID).
         * The default list: every request that isn't Completed, newest first.
         * Resolves to { requests, totalCount } where totalCount counts all of the user's requests.
         */
        getRequests(uid) {
            return requestService.filterRequests(uid, {});
        },

        /**
         * View Requests sequence: filterRequests(UID, options).
         * options = { searchRid, statusFilter, startDate, endDate }; empty values are ignored.
         * An empty statusFilter means "All active", which leaves out Completed requests.
         */
        filterRequests(uid, options) {
            return simulateServerCall((settings) => {
                const allRequests = findUserRequests(uid, settings);
                return filterRequestRows(allRequests, options);
            });
        },

        /**
         * View Requests sequence: getDetails(UID, RID).
         * Resolves to the request, or null when the user has no request with that ID.
         */
        getDetails(uid, rid) {
            return simulateServerCall((settings) => {
                const wantedId = String(rid).toLowerCase();
                const request = findUserRequests(uid, settings).find((item) => item.rid.toLowerCase() === wantedId);
                return request || null;
            });
        },

        /**
         * View Requests sequence: canCloseRequest(UID, RID), which checks the request status.
         * Resolves to { isAllowed, status }.
         */
        canCloseRequest(uid, rid) {
            return simulateServerCall((settings) => {
                const request = findUserRequests(uid, settings).find((item) => item.rid === rid);
                if (!request) {
                    throw new Error("Request not found");
                }
                return { isAllowed: requestHelpers.canBeClosed(request), status: request.status };
            });
        },

        /**
         * View Requests sequence: close(UID, RID, reason), which updates the status in IDeX-DB.
         * Marks the request Completed, saves the reason and resolves to the updated request.
         */
        closeRequest(uid, rid, reason) {
            return simulateServerCall(async () => {
                const row = loadRequestTable().find((item) => item.uid === uid && item.rid === rid);
                if (!row || !requestHelpers.canBeClosed(row)) {
                    throw new Error("Request cannot be closed");
                }
                if (row.status === REQUEST_STATUS.APPROVED && (row.accessGrant?.grantId || row.sampleDataset === "mtaDailyRidership")) {
                    try {
                        await idex.accessService.revokeAccess(uid, rid, row.accessGrant?.grantId);
                    } catch (error) {
                        // Static-server demos and grants lost on server restart have no live token to revoke.
                        if (error.status !== 404 && (row.accessGrant || error.status !== 501)) throw error;
                    }
                }
                const requests = loadRequestTable();
                const current = requests.find((item) => item.uid === uid && item.rid === rid);
                if (!current || !requestHelpers.canBeClosed(current)) {
                    throw new Error("Request cannot be closed");
                }
                current.status = REQUEST_STATUS.COMPLETED;
                current.closeReason = reason;
                delete current.accessEndDate;
                saveRequestTable(requests);
                return copyRequest(current);
            });
        },

        /**
         * Token Issuance sequence: viewTokens(UID, RID) → display(token), or error(invalidAccess).
         * An approved request must belong to the requester and have a live grant.
         */
        viewTokens(uid, rid) {
            return simulateServerCall(async (settings) => {
                const request = findUserRequests(uid, settings).find((item) => item.rid.toLowerCase() === rid.toLowerCase());
                if (!request || request.status !== REQUEST_STATUS.APPROVED || (
                    request.accessGrant?.expiresAt && Date.parse(request.accessGrant.expiresAt) <= Date.now()
                ) || (!request.accessGrant && request.accessEndDate < dateUtils.toIsoDate(dateUtils.getToday()))) {
                    throw new Error("invalidAccess");
                }
                if (!request.accessGrant && request.sampleDataset !== "mtaDailyRidership") {
                    throw new Error("invalidAccess");
                }
                if (request.accessGrant?.grantId || request.sampleDataset === "mtaDailyRidership") {
                    try {
                        const access = await idex.accessService.viewAccess(uid, request.rid, request.accessGrant?.grantId);
                        return { ...access, accessEndDate: request.accessEndDate };
                    } catch (error) {
                        if (request.accessGrant?.grantId || error.status !== 404) throw error;
                    }
                }
                return {
                    endpoint: API_ENDPOINT,
                    token: createSampleToken(request.rid),
                    accessEndDate: request.accessEndDate,
                };
            });
        },

        // Demo panel helpers (delete together with the demo panel).
        getDemoSettings,
        updateDemoSettings,
        resetDemoData,
    };

    async function requestApi(path, body) {
        const options = body === undefined ? {} : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        };
        const response = await window.fetch(path, options);
        const result = await response.json().catch(() => null);
        if (!response.ok) {
            throw Object.assign(new Error(result?.error || "Could not reach the request service."),
                { status: response.status, code: result?.code, missingSections: result?.missingSections });
        }
        return result;
    }

    const pathFor = (rid) => `/api/requests/${encodeURIComponent(rid)}`;
    const reviewPath = "/api/review/requests";
    function getReviewPath(rid) {
        return `${reviewPath}/${encodeURIComponent(rid)}`;
    }

    const signedInMethods = {
        saveRequest: async (data, reason, duration) => (await requestApi("/api/requests", { data, reason, duration })).rid,
        filterRequests: async (options) => filterRequestRows((await requestApi("/api/requests")).requests, options),
        async getDetails(rid) {
            try {
                return await requestApi(pathFor(rid));
            } catch (error) {
                if (error.status === 404) return null;
                throw error;
            }
        },
        async canCloseRequest(rid) {
            const request = await requestApi(pathFor(rid));
            return { isAllowed: requestHelpers.canBeClosed(request), status: request.status };
        },
        closeRequest: (rid, reason) => requestApi(`${pathFor(rid)}/close`, { reason }),
        async viewTokens(rid) {
            const result = await requestApi(`${pathFor(rid)}/token`);
            return { ...result, endpoint: new URL(result.endpoint, window.location.origin).href };
        },
        viewIncomingRequests: async () => (await requestApi(reviewPath)).requests,
        viewReviewDetails: (rid) => requestApi(getReviewPath(rid)),
        recordDecision: (rid, decision) => requestApi(`${getReviewPath(rid)}/decision`, decision),
    };

    for (const [name, signedIn] of Object.entries(signedInMethods)) {
        const demo = requestService[name];
        requestService[name] = async (uid, ...args) => {
            const user = await idex.session?.getCurrentUser();
            return user ? signedIn(...args) : demo(uid, ...args);
        };
    }

    idex.requestService = requestService;
})(window);
