/*
 * session.js
 * Tells a page who is signed in.
 *
 *   const user = await idex.session.getCurrentUser();
 *   user.userId   // users.user_id (a UUID), the same value as requests.user_id
 *
 * The user comes from the server's session (GET /auth/me), so it can't be edited in the
 * browser. Use it for display and to decide what to show. Server routes that read the
 * users or requests tables take the user ID from the session cookie themselves, so pages
 * don't need to send it.
 *
 * getCurrentUser() resolves to null when nobody is signed in. requireUser() sends the
 * visitor to the login page instead.
 */

(function (window) {
    "use strict";

    let currentUser;

    function getCurrentUser() {
        currentUser ??= window.fetch("/auth/me", { cache: "no-store" })
            .then(async (response) => {
                // Read the body even on a 401 so the browser can finish the request.
                const body = await response.json().catch(() => null);
                return response.ok ? body?.user ?? null : null;
            })
            .catch(() => null);
        return currentUser;
    }

    async function requireUser() {
        const user = await getCurrentUser();
        if (!user) {
            window.location.assign("/");
            return new Promise(() => {});
        }
        return user;
    }

    async function logout() {
        await window.fetch("/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        currentUser = undefined;
        window.location.assign("/");
    }

    window.idex = window.idex || {};
    window.idex.session = { getCurrentUser, requireUser, logout };
})(window);
