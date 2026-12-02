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
 *
 * The page header is set up here too:
 *   - Links marked data-nav-for="requester" show only for requesters, and links marked
 *     data-nav-for="approver" only for approvers.
 *   - #manage-account-link goes to the account page once it exists.
 *   - #logout-button signs the user out.
 */

(function (window) {
    "use strict";

    // Set this to the account management page's address (from the site root, such as
    // "/account/account.html") once it exists. While it is null, Manage Account shows a
    // "coming soon" message instead.
    const ACCOUNT_PAGE_URL = null;
    const TOAST_DURATION_MS = 2500;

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

    // Shows the header links for the user's role and hides the others.
    function showNavForRole(user) {
        const navRole = user.role === "Approver" ? "approver" : "requester";
        window.document.querySelectorAll("[data-nav-for]").forEach((item) => {
            item.hidden = item.dataset.navFor !== navRole;
        });
    }

    function showAccountComingSoon(event) {
        event.preventDefault();
        const toast = window.document.getElementById("toast");
        toast.textContent = "Account management is coming soon.";
        toast.classList.add("is-visible");
        window.setTimeout(() => toast.classList.remove("is-visible"), TOAST_DURATION_MS);
    }

    window.idex = window.idex || {};
    window.idex.session = { getCurrentUser, requireUser, logout };

    // The script loads with defer, so the header is already on the page.
    getCurrentUser().then((user) => {
        if (user) showNavForRole(user);
    });

    const manageAccountLink = window.document.getElementById("manage-account-link");
    if (manageAccountLink && ACCOUNT_PAGE_URL) {
        manageAccountLink.href = ACCOUNT_PAGE_URL;
    } else if (manageAccountLink) {
        manageAccountLink.addEventListener("click", showAccountComingSoon);
    }

    const logoutButton = window.document.getElementById("logout-button");
    if (logoutButton) {
        logoutButton.addEventListener("click", logout);
    }
})(window);
