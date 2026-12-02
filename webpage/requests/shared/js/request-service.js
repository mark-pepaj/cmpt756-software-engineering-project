/*
 * request-service.js
 * Talks to the IDeX server (the "Request Manager" in the sequence diagrams).
 * Every function returns a Promise and rejects with an Error that has the HTTP status
 * (and, when the server sends them, a code and the missing sections).
 *
 * The server takes the user from the session cookie, so no function needs a user ID.
 *
 * Needs: data-request.js (load it before this file).
 */

(function (window) {
    "use strict";

    const idex = window.idex;

    const requestsPath = "/api/requests";
    const reviewPath = "/api/review/requests";

    // Sends a GET (no body) or a POST (with body) and returns the JSON reply.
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

    function pathFor(rid) {
        return `${requestsPath}/${encodeURIComponent(rid)}`;
    }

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
    function filterRequests(options) {
        return requestApi(`${requestsPath}?${new URLSearchParams(options)}`);
    }

    // View Requests sequence: getRequests(). Every request that isn't Completed.
    function getRequests() {
        return filterRequests({});
    }

    // View Requests sequence: getDetails(RID). Resolves to the request, or null if there is none.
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
    async function viewTokens(rid) {
        const result = await requestApi(`${pathFor(rid)}/token`);
        return { ...result, endpoint: new URL(result.endpoint, window.location.origin).href };
    }

    // Approver pages: the incoming requests, one request's details, and recording a decision.
    async function viewIncomingRequests() {
        const result = await requestApi(reviewPath);
        return result.requests;
    }

    function viewReviewDetails(rid) {
        return requestApi(reviewPathFor(rid));
    }

    function recordDecision(rid, decision) {
        return requestApi(`${reviewPathFor(rid)}/decision`, decision);
    }

    idex.requestService = {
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
    };
})(window);
