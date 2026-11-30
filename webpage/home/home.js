/*
 * home.js
 * Runs the Home page for the data requester.
 *
 * - Welcomes the user by first name (Login sequence: "Load Home Page w/ User Data").
 * - Fills in the overview from the user's requests, using the same calls as the
 *   View Requests sequence (getRequests, plus filterRequests for Completed ones):
 *     Your Requests at a Glance  how many requests have each status.
 *     Recent Requests            the three newest requests, each with View Details.
 *     Needs Your Attention       recent decisions, access ending soon, and requests
 *                                waiting for review.
 * - Manage Account is a placeholder until the account management page exists.
 *
 * Needs: data-request.js, request-service.js and demo-panel.js.
 */

(function (window, document) {
    "use strict";

    const { requestService, REQUEST_STATUS, requestHelpers, dateUtils, demoPanel, session } = window.idex;

    // Request data still comes from the fake backend's sample user; the greeting uses the real
    // signed-in user from the server session.
    const currentUserId = requestService.currentUserId;

    const DETAILS_PAGE_URL = "../requests/view-requests/request-details.html";

    // Set this to the account management page's address once it exists.
    // While it is null, Manage Account shows a "coming soon" message instead.
    const ACCOUNT_PAGE_URL = null;

    const RECENT_REQUEST_COUNT = 3;
    const MAX_ATTENTION_ITEMS = 3;

    // How recent something must be to appear under Needs Your Attention.
    const EXPIRING_SOON_DAYS = 30;     // Approved requests whose access ends within this many days
    const RECENT_DECISION_DAYS = 30;
    const RECENT_WAITING_DAYS = 14;    // Submitted requests submitted within this many days

    const TOAST_DURATION_MS = 2500;
    const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

    const CHEVRON_ICON_URL = "../requests/shared/icons/chevron-right-icon.svg";

    // CSS modifier and icon for each kind of Needs Your Attention item.
    const ATTENTION_KIND = Object.freeze({
        APPROVED: { className: "approved", iconUrl: "../requests/shared/icons/success-icon.svg" },
        EXPIRING: { className: "expiring", iconUrl: "../requests/shared/icons/clock-icon.svg" },
        DECLINED: { className: "declined", iconUrl: "../requests/shared/icons/error-icon.svg" },
        WAITING: { className: "waiting", iconUrl: "../requests/shared/icons/hourglass-icon.svg" },
    });


    // =====================================================================
    // Page elements, looked up once
    // =====================================================================

    const welcomeTitle = document.getElementById("welcome-title");
    const manageAccountLink = document.getElementById("manage-account-link");

    const homeAlert = document.getElementById("home-alert");
    const retryButton = document.getElementById("retry-button");
    const homeOverview = document.getElementById("home-overview");

    // The four status counts, keyed by status.
    const countElements = {
        [REQUEST_STATUS.SUBMITTED]: document.getElementById("submitted-count"),
        [REQUEST_STATUS.APPROVED]: document.getElementById("approved-count"),
        [REQUEST_STATUS.DECLINED]: document.getElementById("declined-count"),
        [REQUEST_STATUS.COMPLETED]: document.getElementById("completed-count"),
    };

    const recentList = document.getElementById("recent-list");
    const recentEmpty = document.getElementById("recent-empty");
    const recentMessage = document.getElementById("recent-message");

    const attentionList = document.getElementById("attention-list");
    const attentionMessage = document.getElementById("attention-message");

    const toast = document.getElementById("toast");


    // =====================================================================
    // Page state
    // =====================================================================

    // Counts loads, so an older, slower response can't replace a newer one.
    let latestLoadNumber = 0;

    let toastTimer = null;


    // =====================================================================
    // Small helpers
    // =====================================================================

    // Whole days between a date ("YYYY-MM-DD") and today. 0 = today, 5 = five days ago.
    function getDaysAgo(isoDate) {
        return Math.round((dateUtils.getToday() - dateUtils.fromIsoDate(isoDate)) / MILLISECONDS_PER_DAY);
    }

    // pluralize(1, "day") -> "1 day"; pluralize(3, "day") -> "3 days"
    function pluralize(count, word) {
        return `${count} ${word}${count === 1 ? "" : "s"}`;
    }

    // Newest date first, then the highest ID first (the same order as View Requests).
    function compareNewestFirst(first, second) {
        if (first.date !== second.date) {
            return first.date < second.date ? 1 : -1;
        }
        return first.rid < second.rid ? 1 : -1;
    }

    function getDetailsUrl(rid) {
        return `${DETAILS_PAGE_URL}?id=${encodeURIComponent(rid)}`;
    }

    // An underlined text link with a small arrow, for row actions such as "View Details".
    function createTextLink(label, href) {
        const link = document.createElement("a");
        link.className = "text-link";
        link.href = href;
        link.textContent = label;

        const chevron = document.createElement("img");
        chevron.src = CHEVRON_ICON_URL;
        chevron.alt = "";
        chevron.width = 16;
        chevron.height = 16;
        link.appendChild(chevron);
        return link;
    }

    function showToast(message) {
        window.clearTimeout(toastTimer);
        toast.textContent = message;
        toast.classList.add("is-visible");
        toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), TOAST_DURATION_MS);
    }


    // =====================================================================
    // Loading the user's requests
    // =====================================================================

    // Asks the server for all of the user's requests, then fills in the overview.
    // getRequests leaves out Completed requests, so those are asked for separately.
    function loadHome() {
        const loadNumber = ++latestLoadNumber;
        showLoading();

        Promise.all([
            requestService.getRequests(currentUserId),
            requestService.filterRequests(currentUserId, { statusFilter: REQUEST_STATUS.COMPLETED }),
        ])
            .then(([activeResult, completedResult]) => {
                if (loadNumber !== latestLoadNumber) {
                    return;
                }
                const allRequests = activeResult.requests.concat(completedResult.requests).sort(compareNewestFirst);
                renderOverview(allRequests);
            })
            .catch(() => {
                if (loadNumber === latestLoadNumber) {
                    homeOverview.hidden = true;
                    homeOverview.setAttribute("aria-busy", "false");
                    homeAlert.hidden = false;
                }
            });
    }

    // While loading: dashes for the counts and short "Loading…" messages.
    function showLoading() {
        homeAlert.hidden = true;
        homeOverview.hidden = false;
        homeOverview.setAttribute("aria-busy", "true");

        Object.values(countElements).forEach((element) => { element.textContent = "–"; });
        recentList.textContent = "";
        recentEmpty.hidden = true;
        recentMessage.hidden = false;
        attentionList.textContent = "";
        attentionMessage.textContent = "Loading…";
        attentionMessage.hidden = false;
    }

    function renderOverview(allRequests) {
        renderStatusCounts(allRequests);
        renderRecentRequests(allRequests.slice(0, RECENT_REQUEST_COUNT));
        renderAttentionItems(allRequests);
        homeOverview.setAttribute("aria-busy", "false");
    }


    // =====================================================================
    // Your Requests at a Glance
    // =====================================================================

    function renderStatusCounts(allRequests) {
        Object.entries(countElements).forEach(([status, element]) => {
            element.textContent = String(allRequests.filter((request) => request.status === status).length);
        });
    }


    // =====================================================================
    // Recent Requests
    // =====================================================================

    function renderRecentRequests(recentRequests) {
        recentMessage.hidden = true;
        recentList.textContent = "";
        recentEmpty.hidden = recentRequests.length > 0;

        recentRequests.forEach((request) => recentList.appendChild(buildRecentItem(request)));
    }

    // One row: request ID, data needed, date submitted, status badge and View Details.
    function buildRecentItem(request) {
        const item = document.createElement("li");
        item.className = "recent-item";

        const info = document.createElement("div");
        info.className = "recent-item__info";

        const rid = document.createElement("span");
        rid.className = "recent-item__rid";
        rid.textContent = request.rid;

        const data = document.createElement("span");
        data.className = "recent-item__data";
        data.textContent = request.data;
        data.title = request.data;   // full text on hover, since long text is cut to one line

        const date = document.createElement("span");
        date.className = "recent-item__date";
        date.textContent = `Submitted ${dateUtils.formatDate(request.date)}`;

        info.append(rid, data, date);

        const badge = document.createElement("span");
        badge.className = requestHelpers.getBadgeClassName(request.status);
        badge.textContent = request.status;

        const link = createTextLink("View Details", getDetailsUrl(request.rid));
        link.setAttribute("aria-label", `View details for ${request.rid}`);

        item.append(info, badge, link);
        return item;
    }


    // =====================================================================
    // Needs Your Attention
    // =====================================================================

    function findAttentionItems(allRequests) {
        const decisions = allRequests
            .filter((request) => request.notification &&
                request.notification.status === request.status &&
                getDaysAgo(dateUtils.toIsoDate(new Date(request.notification.date))) <= RECENT_DECISION_DAYS)
            .sort((first, second) => second.notification.date.localeCompare(first.notification.date))
            .map((request) => {
                const approved = request.status === REQUEST_STATUS.APPROVED;
                return {
                    kind: approved ? ATTENTION_KIND.APPROVED : ATTENTION_KIND.DECLINED,
                    title: `${request.rid} was ${approved ? "approved" : "declined"}`,
                    text: approved
                        ? `Approved access ends ${dateUtils.formatDate(request.accessEndDate)}.`
                        : "The approver left a reason.",
                    actionLabel: approved ? "View API Token" : "See Reason",
                    rid: request.rid,
                };
            });
        const notified = new Set(decisions.map(({ rid }) => rid));

        const expiring = allRequests
            .filter((request) => {
                const daysLeft = requestHelpers.getDaysLeft(request);
                return !notified.has(request.rid) && daysLeft !== null && daysLeft <= EXPIRING_SOON_DAYS;
            })
            .map((request) => {
                const daysLeft = requestHelpers.getDaysLeft(request);
                return {
                    kind: ATTENTION_KIND.EXPIRING,
                    title: daysLeft === 0
                        ? `${request.rid} access ends today`
                        : `${request.rid} access ends in ${pluralize(daysLeft, "day")}`,
                    text: `Your API token stops working on ${dateUtils.formatDate(request.accessEndDate)}.`,
                    actionLabel: "View API Token",
                    rid: request.rid,
                };
            });

        const declined = allRequests
            .filter((request) => !notified.has(request.rid) && request.status === REQUEST_STATUS.DECLINED &&
                getDaysAgo(request.date) <= RECENT_DECISION_DAYS)
            .map((request) => ({
                kind: ATTENTION_KIND.DECLINED,
                title: `${request.rid} was declined`,
                text: "The approver left a reason. You can submit a new request.",
                actionLabel: "See Reason",
                rid: request.rid,
            }));

        const waiting = allRequests
            .filter((request) => request.status === REQUEST_STATUS.SUBMITTED && getDaysAgo(request.date) <= RECENT_WAITING_DAYS)
            .map((request) => ({
                kind: ATTENTION_KIND.WAITING,
                title: `${request.rid} is waiting for review`,
                text: `Submitted ${dateUtils.formatDate(request.date)}. You’ll be notified of the decision.`,
                actionLabel: "View Details",
                rid: request.rid,
            }));

        return decisions.concat(expiring, declined, waiting).slice(0, MAX_ATTENTION_ITEMS);
    }

    function renderAttentionItems(allRequests) {
        const items = findAttentionItems(allRequests);
        attentionList.textContent = "";
        items.forEach((item) => attentionList.appendChild(buildAttentionItem(item)));

        attentionMessage.hidden = items.length > 0;
        attentionMessage.textContent = "You’re all caught up. Nothing needs your attention right now.";
    }

    // One item: icon, colored title, short explanation and an action link to Request Details.
    function buildAttentionItem({ kind, title, text, actionLabel, rid }) {
        const item = document.createElement("li");
        item.className = `attention-item attention-item--${kind.className}`;

        const icon = document.createElement("img");
        icon.className = "attention-item__icon";
        icon.src = kind.iconUrl;
        icon.alt = "";
        icon.width = 20;
        icon.height = 20;

        const body = document.createElement("div");
        body.className = "attention-item__body";

        const titleElement = document.createElement("p");
        titleElement.className = "attention-item__title";
        titleElement.textContent = title;

        const textElement = document.createElement("p");
        textElement.className = "attention-item__text";
        textElement.textContent = text;

        const link = createTextLink(actionLabel, getDetailsUrl(rid));
        link.setAttribute("aria-label", `${actionLabel} for ${rid}`);

        body.append(titleElement, textElement, link);
        item.append(icon, body);
        return item;
    }


    // =====================================================================
    // Event listeners and start
    // =====================================================================

    // Manage Account: goes to the account page once it exists; until then, says it's coming.
    manageAccountLink.addEventListener("click", (event) => {
        if (ACCOUNT_PAGE_URL) {
            return;
        }
        event.preventDefault();
        showToast("Account management is coming soon.");
    });
    if (ACCOUNT_PAGE_URL) {
        manageAccountLink.href = ACCOUNT_PAGE_URL;
    }

    retryButton.addEventListener("click", loadHome);

    welcomeTitle.textContent = "Welcome back";
    session.getCurrentUser().then((user) => {
        if (!user) return;
        if (user.firstName) welcomeTitle.textContent = `Welcome back, ${user.firstName}`;
        const approvalsLink = document.getElementById("approvals-link");
        approvalsLink.hidden = user.role !== "Approver";
        approvalsLink.href = "../request_approval.html";
        approvalsLink.textContent = "Data Request Approvals";
    });
    loadHome();

    demoPanel.init({
        onSettingChange: loadHome,
        onReset: () => {
            loadHome();
            showToast("Demo data reset.");
        },
    });
})(window, document);
