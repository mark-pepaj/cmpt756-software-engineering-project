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
    const CURRENT_USER_FIRST_NAME = "Frankie The Dumbass";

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
                data: "Monthly order totals by region (order date, region, product category, revenue) from Jan 2025 to Oct 2026.",
                reason: "I’m building the quarterly sales forecast and need two years of regional order history to model seasonal trends.",
                duration: { amount: 30, unit: "days" },
            },
            {
                rid: "REQ-0417", date: dateUtils.addDaysToToday(-12), status: REQUEST_STATUS.APPROVED,
                data: "Weekly support ticket counts by product, Jan to Oct 2026.",
                reason: "To find which products create the most support work before the Q1 roadmap review.",
                duration: { amount: 4, unit: "weeks" },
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
                data: "Daily website sessions and sign-ups by traffic source for the last 12 months.",
                reason: "To measure how the spring campaign affected sign-ups compared with last year.",
                duration: { amount: 2, unit: "weeks" },
            },
            {
                rid: "REQ-0362", date: dateUtils.addDaysToToday(-42), status: REQUEST_STATUS.APPROVED,
                data: "Warehouse inventory levels by SKU and location, updated daily, from Jul to Oct 2026.",
                reason: "To build a restocking model that flags items likely to run out.",
                duration: { amount: 3, unit: "months" },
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
                data: "Product return reasons and refund amounts by product line, Jan to Sep 2026.",
                reason: "To find which product lines have the most quality-related returns.",
                duration: { amount: 6, unit: "months" },
                accessEndDate: dateUtils.addDaysToToday(112),
            },
            {
                rid: "REQ-0310", date: dateUtils.addDaysToToday(-82), status: REQUEST_STATUS.SUBMITTED,
                data: "Average delivery times by carrier and region for 2026.",
                reason: "To prepare for the carrier contract renewal meeting.",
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
    function generateRequestId(requests) {
        const highestNumber = requests.reduce((highest, request) => {
            const number = Number(request.rid.replace(/\D/g, ""));
            return Math.max(highest, number);
        }, 0);
        return "REQ-" + String(highestNumber + 1).padStart(4, "0");
    }


    // ---------------------------------------------------------------------
    // The functions the pages call (available as window.idex.requestService).
    // Names follow the sequence diagrams.
    // ---------------------------------------------------------------------

    const requestService = {
        // The signed-in user's ID (for the pages to pass into the functions below)
        // and first name (for the welcome on the Home page).
        currentUserId: CURRENT_USER_ID,
        currentUserFirstName: CURRENT_USER_FIRST_NAME,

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
            return simulateServerCall(() => {
                const requests = loadRequestTable();
                const row = requests.find((item) => item.uid === uid && item.rid === rid);
                if (!row || !requestHelpers.canBeClosed(row)) {
                    throw new Error("Request cannot be closed");
                }
                row.status = REQUEST_STATUS.COMPLETED;
                row.closeReason = reason;
                delete row.accessEndDate;
                saveRequestTable(requests);
                return copyRequest(row);
            });
        },

        /**
         * Token Issuance sequence: viewTokens(UID, RID) → display(token), or error(invalidAccess).
         * Only an Approved request has an API token. Resolves to { endpoint, token, accessEndDate },
         * or fails when the user isn't allowed to see a token for this request.
         */
        viewTokens(uid, rid) {
            return simulateServerCall((settings) => {
                const request = findUserRequests(uid, settings).find((item) => item.rid === rid);
                if (!request || request.status !== REQUEST_STATUS.APPROVED) {
                    throw new Error("invalidAccess");
                }
                return {
                    endpoint: API_ENDPOINT,
                    token: createSampleToken(rid),
                    accessEndDate: request.accessEndDate,
                };
            });
        },

        // Demo panel helpers (delete together with the demo panel).
        getDemoSettings,
        updateDemoSettings,
        resetDemoData,
    };

    idex.requestService = requestService;
})(window);
