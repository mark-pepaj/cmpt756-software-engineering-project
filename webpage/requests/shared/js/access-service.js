(function (window) {
    "use strict";

    const grantRoute = "/demo/access/grants";

    async function fetchJson(url, options) {
        const response = await window.fetch(url, options);
        if (!response.ok) {
            const body = await response.json().catch(() => null);
            throw Object.assign(new Error(body?.error || "Could not reach the data access service."), {
                status: response.status,
            });
        }
        return response.status === 204 ? null : response.json();
    }

    async function getCatalog() {
        try {
            return { ...await fetchJson("/demo/access/catalog"), live: true };
        } catch (error) {
            if (error.status !== 404) throw error;
            return { ...await fetchJson("/requests/shared/data/access-catalog.json"), live: false };
        }
    }

    function grantUrl(uid, rid, grantId) {
        const params = new URLSearchParams({ uid, rid });
        return `${grantRoute}/${encodeURIComponent(grantId)}?${params}`;
    }

    function withEndpoint(grant) {
        return { ...grant, endpoint: new URL("/graphql", window.location.origin).href };
    }

    async function issueAccess(input) {
        return withEndpoint(await fetchJson(grantRoute, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
        }));
    }

    async function viewAccess(uid, rid, grantId = "sample") {
        return withEndpoint(await fetchJson(grantUrl(uid, rid, grantId)));
    }

    function revokeAccess(uid, rid, grantId = "sample") {
        return fetchJson(grantUrl(uid, rid, grantId), { method: "DELETE" });
    }

    function queryData(endpoint, token, query) {
        return fetchJson(endpoint, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ query }),
        });
    }

    window.idex.accessService = { getCatalog, issueAccess, viewAccess, revokeAccess, queryData };
})(window);
