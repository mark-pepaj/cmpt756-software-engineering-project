/*
 * session.js
 * Tells a page who is signed in:
 *
 *   const user = await idex.session.requireUser();   // { userId, firstName, role, ... }
 *
 * Visitors who aren't signed in are sent to the login page instead.
 *
 * The user comes from the server's session (GET /auth/me), so it can't be edited in the
 * browser. Use it for display and to decide what to show. Server routes take the user ID
 * from the session cookie themselves, so pages don't need to send it.
 *
 * The page header is set up here too:
 *   - Links marked data-nav-for="requester" show only for requesters, and links marked
 *     data-nav-for="approver" only for approvers. The tab remembers the role
 *     (sessionStorage), so later pages show the right links at once; until the role is known
 *     the nav stays invisible, so links never pop in and shift the header.
 *   - #manage-account-link goes to the Manage Account page.
 *   - #logout-button signs the user out.
 *
 * How it works:
 *   When this script loads, it asks the server who is signed in (getCurrentUser) and uses the
 *   answer to show the right header links. The page script calls requireUser() for the same
 *   answer; the server is only asked once, because the first request is kept in currentUser.
 */

// Wrapped in a function that runs right away, so only window.idex.session is shared.
(function (window) {
    "use strict";

    // The Manage Account page's address, from the site root.
    const ACCOUNT_PAGE_URL = "/account/account.html";
    // Where the tab remembers which header links to show ("requester" or "approver").
    const NAV_ROLE_KEY = "idex.navRole";

    // The signed-in user (or null), asked for once and shared by the header and the page.
    let currentUser;

    // Resolves to the signed-in user, or null when nobody is signed in or the server can't be reached.
    // "??=" only starts the request when currentUser is still empty, so later calls reuse the
    // first answer. cache: "no-store" makes the browser ask the server every time the page opens.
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

    // Resolves to the signed-in user. Nobody signed in: go to the login page ("/") instead.
    // The Promise that never resolves keeps the page script from running its .then() step
    // (and showing an empty page) while the browser is leaving for the login page.
    async function requireUser() {
        const user = await getCurrentUser();
        if (!user) {
            window.location.assign("/");
            return new Promise(() => {});
        }
        return user;
    }

    // Logout button: the server ends the session (and clears its cookie), then the login page opens.
    async function logout() {
        window.sessionStorage.removeItem(NAV_ROLE_KEY);
        await window.fetch("/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        window.location.assign("/");
    }

    // Shows the header links for navRole ("requester" or "approver") and hides the others.
    function showNav(navRole) {
        window.document.querySelectorAll("[data-nav-for]").forEach((item) => {
            item.hidden = item.dataset.navFor !== navRole;
        });
        window.document.querySelector(".site-nav")?.classList.add("is-ready");
    }

    // Share requireUser() with the page scripts (the other functions are only used here).
    window.idex = window.idex || {};
    window.idex.session = { requireUser };

    // Everything below runs once, when the script loads, to set up the header.
    // The script loads with defer, so the header is already on the page.
    // The role from the last page in this tab shows the links right away; the server's answer
    // then confirms it (or corrects it, if someone else has signed in since).
    const savedNavRole = window.sessionStorage.getItem(NAV_ROLE_KEY);
    if (savedNavRole) showNav(savedNavRole);
    getCurrentUser().then((user) => {
        if (!user) return;
        const navRole = user.role === "Approver" ? "approver" : "requester";
        window.sessionStorage.setItem(NAV_ROLE_KEY, navRole);
        showNav(navRole);
    });

    // Each header element is checked first, so the script doesn't fail on a page without it.
    const manageAccountLink = window.document.getElementById("manage-account-link");
    if (manageAccountLink) {
        manageAccountLink.href = ACCOUNT_PAGE_URL;
    }

    const logoutButton = window.document.getElementById("logout-button");
    if (logoutButton) {
        logoutButton.addEventListener("click", logout);
    }
})(window);
