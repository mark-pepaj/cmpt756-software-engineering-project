/*
 * home.js
 * Runs the Home page.
 *
 * Welcomes the user by first name and shows an overview of requests:
 *   - how many requests have each status, and
 *   - the three newest requests, each with a link to open it.
 *
 * Requesters see their own requests, and the links open Request Details and View Requests.
 * Approvers see the requests they review, and the links open Data Request Approvals.
 *
 * Needs: data-request.js, request-service.js and session.js.
 */

(function () {
    "use strict";

    const { requestService, REQUEST_STATUS, requestHelpers, dateUtils, session } = window.idex;

    const DETAILS_PAGE_URL = "../requests/view-requests/request-details.html";
    const APPROVAL_PAGE_URL = "../request_approval.html";
    const CHEVRON_ICON_URL = "../requests/shared/icons/chevron-right-icon.svg";
    const RECENT_REQUEST_COUNT = 3;

    const welcomeTitle = document.getElementById("welcome-title");
    const glanceHeading = document.getElementById("glance-heading");
    const homeAlert = document.getElementById("home-alert");
    const retryButton = document.getElementById("retry-button");
    const homeOverview = document.getElementById("home-overview");
    const recentList = document.getElementById("recent-list");
    const recentEmpty = document.getElementById("recent-empty");
    const recentMessage = document.getElementById("recent-message");
    const recentEmptyText = document.getElementById("recent-empty-text");
    const recentEmptyLink = document.getElementById("recent-empty-link");
    const viewAllLink = document.getElementById("view-all-link");

    // The four status counts, keyed by status.
    const countElements = {
        [REQUEST_STATUS.SUBMITTED]: document.getElementById("submitted-count"),
        [REQUEST_STATUS.APPROVED]: document.getElementById("approved-count"),
        [REQUEST_STATUS.DECLINED]: document.getElementById("declined-count"),
        [REQUEST_STATUS.COMPLETED]: document.getElementById("completed-count"),
    };

    // Set once we know who is signed in.
    let isApprover = false;

    // Approvers get the requests they review. Requesters get their own requests:
    // getRequests leaves out Completed ones, so those are asked for separately.
    async function getHomeRequests() {
        if (isApprover) {
            return requestService.viewIncomingRequests();
        }
        const [active, completed] = await Promise.all([
            requestService.getRequests(),
            requestService.filterRequests({ statusFilter: REQUEST_STATUS.COMPLETED }),
        ]);
        return active.requests.concat(completed.requests);
    }

    async function loadHome() {
        homeAlert.hidden = true;
        homeOverview.hidden = false;
        homeOverview.setAttribute("aria-busy", "true");

        let requests;
        try {
            requests = await getHomeRequests();
        } catch {
            homeOverview.hidden = true;
            homeOverview.setAttribute("aria-busy", "false");
            homeAlert.hidden = false;
            return;
        }

        // Newest date first, then the highest ID first (the same order as View Requests).
        requests.sort((a, b) => b.date.localeCompare(a.date) || b.rid.localeCompare(a.rid));
        showStatusCounts(requests);
        showRecentRequests(requests.slice(0, RECENT_REQUEST_COUNT));
        homeOverview.setAttribute("aria-busy", "false");
    }

    function showStatusCounts(requests) {
        Object.entries(countElements).forEach(([status, element]) => {
            element.textContent = String(requests.filter((request) => request.status === status).length);
        });
    }

    function showRecentRequests(recentRequests) {
        recentMessage.hidden = true;
        recentEmpty.hidden = recentRequests.length > 0;
        recentRequests.forEach((request) => recentList.appendChild(buildRecentItem(request)));
    }

    function createSpan(className, text) {
        const span = document.createElement("span");
        span.className = className;
        span.textContent = text;
        return span;
    }

    // One row: request ID, data needed, date submitted, status badge and a link to the request.
    function buildRecentItem(request) {
        const info = document.createElement("div");
        info.className = "recent-item__info";

        const data = createSpan("recent-item__data", request.data);
        data.title = request.data;   // full text on hover, since long text is cut to one line

        info.append(
            createSpan("recent-item__rid", request.rid),
            data,
            createSpan("recent-item__date", `Submitted ${dateUtils.formatDate(request.date)}`)
        );

        const badge = createSpan(requestHelpers.getBadgeClassName(request.status), request.status);

        // Approvers review the request on Data Request Approvals; requesters see Request Details.
        const link = document.createElement("a");
        link.className = "text-link";
        if (isApprover) {
            link.href = `${APPROVAL_PAGE_URL}?id=${encodeURIComponent(request.rid)}`;
            link.textContent = "Go to Request";
            link.setAttribute("aria-label", `Go to request ${request.rid}`);
        } else {
            link.href = `${DETAILS_PAGE_URL}?id=${encodeURIComponent(request.rid)}`;
            link.textContent = "View Details";
            link.setAttribute("aria-label", `View details for ${request.rid}`);
        }

        const chevron = document.createElement("img");
        chevron.src = CHEVRON_ICON_URL;
        chevron.alt = "";
        chevron.width = 16;
        chevron.height = 16;
        link.appendChild(chevron);

        const item = document.createElement("li");
        item.className = "recent-item";
        item.append(info, badge, link);
        return item;
    }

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
})();
