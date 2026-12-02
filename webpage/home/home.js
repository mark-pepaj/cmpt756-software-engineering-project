/*
 * home.js
 * Runs the Home page.
 *
 * - Welcomes the user by first name (Login sequence: "Load Home Page w/ User Data").
 * - For a requester, fills in the overview from their own requests, using the same calls
 *   as the View Requests sequence (getRequests, plus filterRequests for Completed ones):
 *     Your Requests at a Glance  how many requests have each status.
 *     Recent Requests            the three newest requests, each with View Details.
 * - For an approver, fills in the same overview from the requests they review
 *   (viewIncomingRequests): "Requests at a Glance" and the three newest submitted
 *   requests. Their links open Data Request Approvals instead of View Requests.
 *
 * The header links and Logout are set up by session.js.
 *
 * Only signed-in users can use this page; anyone else is sent to the login page.
 *
 * Needs: data-request.js, session.js and request-service.js.
 */

(function (window, document) {
    "use strict";

    const { requestService, REQUEST_STATUS, requestHelpers, dateUtils, session } = window.idex;

    const DETAILS_PAGE_URL = "../requests/view-requests/request-details.html";
    const APPROVAL_PAGE_URL = "../request_approval.html";

    const RECENT_REQUEST_COUNT = 3;

    const CHEVRON_ICON_URL = "../requests/shared/icons/chevron-right-icon.svg";


    // =====================================================================
    // Page elements, looked up once
    // =====================================================================

    const welcomeTitle = document.getElementById("welcome-title");
    const glanceHeading = document.getElementById("glance-heading");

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
    const recentEmptyText = document.getElementById("recent-empty-text");
    const recentEmptyLink = document.getElementById("recent-empty-link");
    const viewAllLink = document.getElementById("view-all-link");


    // =====================================================================
    // Page state
    // =====================================================================

    // Counts loads, so an older, slower response can't replace a newer one.
    let latestLoadNumber = 0;

    // Set once we know who is signed in.
    let isApprover = false;


    // =====================================================================
    // Small helpers
    // =====================================================================

    // Newest date first, then the highest ID first (the same order as View Requests).
    function compareNewestFirst(first, second) {
        if (first.date !== second.date) {
            return first.date < second.date ? 1 : -1;
        }
        return first.rid < second.rid ? 1 : -1;
    }

    // Approvers review a request on Data Request Approvals; requesters see it on Request Details.
    function getDetailsUrl(rid) {
        const page = isApprover ? APPROVAL_PAGE_URL : DETAILS_PAGE_URL;
        return `${page}?id=${encodeURIComponent(rid)}`;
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


    // =====================================================================
    // Loading the user's requests
    // =====================================================================

    // A requester's own requests. getRequests leaves out Completed requests,
    // so those are asked for separately.
    async function getRequesterRequests() {
        const [activeResult, completedResult] = await Promise.all([
            requestService.getRequests(),
            requestService.filterRequests({ statusFilter: REQUEST_STATUS.COMPLETED }),
        ]);
        return activeResult.requests.concat(completedResult.requests);
    }

    // Asks the server for the requests to show (the approver's incoming requests, or the
    // requester's own), then fills in the overview.
    function loadHome() {
        const loadNumber = ++latestLoadNumber;
        showLoading();

        const loading = isApprover ? requestService.viewIncomingRequests() : getRequesterRequests();
        loading
            .then((allRequests) => {
                if (loadNumber !== latestLoadNumber) {
                    return;
                }
                renderOverview(allRequests.sort(compareNewestFirst));
            })
            .catch(() => {
                if (loadNumber === latestLoadNumber) {
                    homeOverview.hidden = true;
                    homeOverview.setAttribute("aria-busy", "false");
                    homeAlert.hidden = false;
                }
            });
    }

    // While loading: dashes for the counts and a short "Loading…" message.
    function showLoading() {
        homeAlert.hidden = true;
        homeOverview.hidden = false;
        homeOverview.setAttribute("aria-busy", "true");

        Object.values(countElements).forEach((element) => { element.textContent = "–"; });
        recentList.textContent = "";
        recentEmpty.hidden = true;
        recentMessage.hidden = false;
    }

    function renderOverview(allRequests) {
        renderStatusCounts(allRequests);
        renderRecentRequests(allRequests.slice(0, RECENT_REQUEST_COUNT));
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

    // One row: request ID, data needed, date submitted, status badge and View Details
    // (Go to Request for approvers).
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

        // Approvers open the request on Data Request Approvals to review it.
        const link = isApprover
            ? createTextLink("Go to Request", getDetailsUrl(request.rid))
            : createTextLink("View Details", getDetailsUrl(request.rid));
        link.setAttribute("aria-label", isApprover ? `Go to request ${request.rid}` : `View details for ${request.rid}`);

        item.append(info, badge, link);
        return item;
    }


    // =====================================================================
    // Event listeners and start
    // =====================================================================

    // Approvers see the requests they review, so the wording and links change to match.
    function showApproverView() {
        glanceHeading.textContent = "Requests at a Glance";
        Object.entries(countElements).forEach(([status, element]) => {
            element.closest("a").href = `${APPROVAL_PAGE_URL}?status=${encodeURIComponent(status)}`;
        });
        recentEmptyText.textContent = "No requests have been submitted for you to review yet.";
        recentEmptyLink.hidden = true;
        viewAllLink.textContent = "View Pending Requests";
        viewAllLink.href = `${APPROVAL_PAGE_URL}?status=${encodeURIComponent(REQUEST_STATUS.SUBMITTED)}`;
    }

    retryButton.addEventListener("click", loadHome);

    // Start once we know who is signed in (signed-out visitors go to the login page).
    session.requireUser().then((user) => {
        if (user.firstName) welcomeTitle.textContent = `Welcome, ${user.firstName}`;
        isApprover = user.role === "Approver";
        if (isApprover) showApproverView();
        loadHome();
    });
})(window, document);
