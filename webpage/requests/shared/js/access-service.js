/*
 * access-service.js
 * The list of datasets approvers can grant (getCatalog) and running a GraphQL query
 * with an approved request's API token (queryData).
 */

(function (window) {
    "use strict";

    const CATALOG_URL = "/requests/shared/data/access-catalog.json";

    async function fetchJson(url, options) {
        const response = await window.fetch(url, options);
        if (!response.ok) {
            const body = await response.json().catch(() => null);
            throw Object.assign(new Error(body?.error || "Could not reach the data access service."), {
                status: response.status,
            });
        }
        return response.json();
    }

    // The datasets and fields an approver can choose from.
    function getCatalog() {
        return fetchJson(CATALOG_URL);
    }

    // Runs a GraphQL query with the request's API token.
    function queryData(endpoint, token, query) {
        return fetchJson(endpoint, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ query }),
        });
    }

    window.idex.accessService = { getCatalog, queryData };
})(window);
