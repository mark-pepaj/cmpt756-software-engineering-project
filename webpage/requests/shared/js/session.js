(function (window) {
    "use strict";

    const ACCOUNT_PAGE_URL = "/account/account.html";

    const NAV_ROLE_KEY = "idex.navRole";

    let currentUser;

    function getCurrentUser() {
        currentUser ??= window.fetch("/auth/me", { cache: "no-store" })
            .then(async (response) => {
                const body = await response.json().catch(() => null);
                return response.ok ? body?.user ?? null : null;
            })
            .catch(() => null);
        return currentUser;
    }

    // Send signed-out users to the login page.
    async function requireUser() {
        const user = await getCurrentUser();
        if (!user) {
            window.location.assign("/");
            return new Promise(() => {});
        }
        return user;
    }

    async function logout() {
        window.sessionStorage.removeItem(NAV_ROLE_KEY);
        await window.fetch("/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        window.location.assign("/");
    }

    function showNav(navRole) {
        window.document.querySelectorAll("[data-nav-for]").forEach((item) => {
            item.hidden = item.dataset.navFor !== navRole;
        });
        window.document.querySelector(".site-nav")?.classList.add("is-ready");
    }

    window.idex = window.idex || {};
    window.idex.session = { requireUser };

    // Show the saved nav links first so the nav doesn't flicker.
    const savedNavRole = window.sessionStorage.getItem(NAV_ROLE_KEY);
    if (savedNavRole) showNav(savedNavRole);
    getCurrentUser().then((user) => {
        if (!user) return;
        const navRole = user.role === "Approver" ? "approver" : "requester";
        window.sessionStorage.setItem(NAV_ROLE_KEY, navRole);
        showNav(navRole);
    });

    const manageAccountLink = window.document.getElementById("manage-account-link");
    if (manageAccountLink) {
        manageAccountLink.href = ACCOUNT_PAGE_URL;
    }

    const logoutButton = window.document.getElementById("logout-button");
    if (logoutButton) {
        logoutButton.addEventListener("click", logout);
    }
})(window);
