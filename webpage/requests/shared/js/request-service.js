/*
 * request-service.js
 * Talks to the IDeX server (the "Request Manager" in the sequence diagrams).
 * Every function returns a Promise and rejects with an Error that has the HTTP status
 * (and, when the server sends them, a code and the missing sections).
 *
 * The server takes the user from the session cookie, so no function needs a user ID.
 *
 * Needs: data-request.js (load it before this file).
 *
 * How it works:
 *   Each function below builds the address for one server route and calls requestApi(),
 *   which sends the request with fetch() and reads the JSON answer. The routes are handled
 *   by handleRequests() in server/index.js, which calls the matching function in
 *   server/requests.js. For example:
 *     saveRequest()      POST /api/requests                 -> submit()
 *     getRequests()      GET  /api/requests                 -> filterRequests()
 *     getDetails(rid)    GET  /api/requests/<rid>           -> details()
 *     canCloseRequest()  GET  /api/requests/<rid>/can-close -> canCloseRequest()
 *     closeRequest()     POST /api/requests/<rid>/close     -> close()
 */

// Wrapped in a function that runs right away, so only window.idex.requestService is shared.
(function (window) {
    "use strict";

    // Requesters use /api/requests; approvers use /api/review/requests.
    const requestsPath = "/api/requests";
    const reviewPath = "/api/review/requests";

    // Sends a GET (no body) or a POST (with body) and returns the JSON reply.
    // fetch() only fails by itself when the server can't be reached at all, so the status is
    // checked too: anything that isn't OK (such as 400 or 404) becomes an Error carrying the
    // server's status, code and missing sections, which the pages read in their catch blocks.
    // .catch(() => null) covers an answer with no JSON in it.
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

    // The address for one request, for example "/api/requests/REQ-0421".
    // encodeURIComponent keeps the ID safe in a URL.
    function pathFor(rid) {
        return `${requestsPath}/${encodeURIComponent(rid)}`;
    }

    // Builds the review API path for one request.
    function reviewPathFor(rid) {
        return `${reviewPath}/${encodeURIComponent(rid)}`;
    }

    // Request Data sequence: saveRequest(data, reason, duration). Resolves to the new request ID.
    async function saveRequest(data, reason, duration) {
        const result = await requestApi(requestsPath, { data, reason, duration });
        return result.rid;
    }

    // View Requests sequence: filterRequests(options).
    // options = { searchRid, statusFilter, startDate, endDate }; empty values are ignored.
    // Resolves to { requests, totalCount }.
    // URLSearchParams turns the options into "?searchRid=...&statusFilter=...&startDate=...&endDate=...".
    function filterRequests(options) {
        return requestApi(`${requestsPath}?${new URLSearchParams(options)}`);
    }

    // View Requests sequence: getRequests(). Every one of the user's requests, whatever the status.
    // It is filterRequests with no filters.
    function getRequests() {
        return filterRequests({});
    }

    // View Requests sequence: getDetails(RID). Resolves to the request, or null if there is none.
    // The server answers 404 both when the ID doesn't exist and when it is someone else's request.
    async function getDetails(rid) {
        try {
            return await requestApi(pathFor(rid));
        } catch (error) {
            if (error.status === 404) return null;
            throw error;
        }
    }

    // View Requests sequence: canCloseRequest(RID). Resolves to { isAllowed, status }.
    function canCloseRequest(rid) {
        return requestApi(`${pathFor(rid)}/can-close`);
    }

    // View Requests sequence: close(RID, reason). Resolves to the updated request.
    function closeRequest(rid, reason) {
        return requestApi(`${pathFor(rid)}/close`, { reason });
    }

    // Token Issuance sequence: viewTokens(RID). Resolves to { endpoint, token, query, ... }.
    // The server sends the endpoint as a path ("/graphql"); new URL(...) turns it into a full
    // address ("http://127.0.0.1:8000/graphql") that the user can copy into their own tools.
    async function viewTokens(rid) {
        const result = await requestApi(`${pathFor(rid)}/token`);
        return { ...result, endpoint: new URL(result.endpoint, window.location.origin).href };
    }

    // Approver pages: the incoming requests, one request's details, and recording a decision.
    async function viewIncomingRequests() {
        const result = await requestApi(reviewPath);
        return result.requests;
    }

    // Loads one request from the approver’s view.
    function viewReviewDetails(rid) {
        return requestApi(reviewPathFor(rid));
    }

    // Sends the approval or denial to the review API.
    function recordDecision(rid, decision) {
        return requestApi(`${reviewPathFor(rid)}/decision`, decision);
    }

    function revokeAccess(rid, reason) {
        return requestApi(`${reviewPathFor(rid)}/revoke`, { reason });
    }

    // Share these with the page scripts as idex.requestService.
    window.idex.requestService = {
        saveRequest,
        getRequests,
        filterRequests,
        getDetails,
        canCloseRequest,
        closeRequest,
        viewTokens,
        viewIncomingRequests,
        viewReviewDetails,
        recordDecision,
        revokeAccess,
    };
})(window);
