(function (window) {
    "use strict";

    const requestsPath = "/api/requests";
    const reviewPath = "/api/review/requests";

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

    // Builds the review API path for one request.
    function reviewPathFor(rid) {
        return `${reviewPath}/${encodeURIComponent(rid)}`;
    }

    // Request Data sequence: saveRequest(data, reason, duration). Resolves to the new request ID.
    async function saveRequest(data, reason, duration) {
        const result = await requestApi(requestsPath, { data, reason, duration });
        return result.rid;
    }

    function filterRequests(options) {
        return requestApi(`${requestsPath}?${new URLSearchParams(options)}`);
    }

    function getRequests() {
        return filterRequests({});
    }

    async function getDetails(rid) {
        try {
            return await requestApi(pathFor(rid));
        } catch (error) {
            if (error.status === 404) return null;
            throw error;
        }
    }

    function canCloseRequest(rid) {
        return requestApi(`${pathFor(rid)}/can-close`);
    }

    function closeRequest(rid, reason) {
        return requestApi(`${pathFor(rid)}/close`, { reason });
    }

    async function viewTokens(rid) {
        const result = await requestApi(`${pathFor(rid)}/token`);
        return { ...result, endpoint: new URL(result.endpoint, window.location.origin).href };
    }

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

    // Sends the access revocation to the review API.
    function revokeAccess(rid, reason) {
        return requestApi(`${reviewPathFor(rid)}/revoke`, { reason });
    }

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
