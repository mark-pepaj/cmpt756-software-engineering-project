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
 * How it works:
 *   1. At the bottom of this file, session.requireUser() asks the server who is signed in
 *      (signed-out visitors are sent to the login page instead).
 *   2. The welcome title gets the user's first name. For an approver, showApproverView()
 *      changes the wording and points the links at Data Request Approvals.
 *   3. loadHome() asks the server for the requests, sorts them newest first, then fills in
 *      the status counts (showStatusCounts) and the three newest requests (showRecentRequests).
 *   4. If the server can't be reached, an error banner with Try Again shows instead.
 *      Try Again simply runs loadHome() again.
 *
 * Needs: data-request.js, request-service.js and session.js.
 */

// Everything is wrapped in a function that runs right away, so these names stay private
// to this page instead of becoming globals that could clash with other scripts.
(function () {
    "use strict";

    // The shared helpers that the other scripts put on window.idex.
    const { requestService, REQUEST_STATUS, requestHelpers, dateUtils, session } = window.idex;

    const DETAILS_PAGE_URL = "../requests/view-requests/request-details.html";
    const APPROVAL_PAGE_URL = "../request_approval.html";
    const CHEVRON_ICON_URL = "../requests/shared/icons/chevron-right-icon.svg";
    const RECENT_REQUEST_COUNT = 3;

    // Elements on home.html, looked up once by their IDs.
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
    // For example, countElements["Approved"] is the number shown above the Approved badge.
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
    // Promise.all sends both calls at the same time and waits for both answers.
    // Each answer looks like { requests: [...], totalCount }, so the two lists are joined.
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

    // Loads the requests and fills in the page. Runs on start, and again from Try Again.
    async function loadHome() {
        // Show the overview (it shows dashes and "Loading requests…" from the HTML until
        // the counts arrive). aria-busy tells screen readers the area is still loading.
        homeAlert.hidden = true;
        homeOverview.hidden = false;
        homeOverview.setAttribute("aria-busy", "true");

        let requests;
        try {
            requests = await getHomeRequests();
        } catch {
            // The server couldn't be reached: swap the overview for the error banner.
            homeOverview.hidden = true;
            homeOverview.setAttribute("aria-busy", "false");
            homeAlert.hidden = false;
            return;
        }

        // Newest date first, then the highest ID first (the same order as View Requests).
        // Dates are "YYYY-MM-DD" text, so comparing them as text also compares them as dates.
        // localeCompare gives a negative, zero or positive number, as sort() expects;
        // when the dates are equal it gives 0, so the || moves on to compare the IDs.
        requests.sort((a, b) => b.date.localeCompare(a.date) || b.rid.localeCompare(a.rid));
        showStatusCounts(requests);
        showRecentRequests(requests.slice(0, RECENT_REQUEST_COUNT));
        homeOverview.setAttribute("aria-busy", "false");
    }

    // For each status, counts the requests that have it and shows the number.
    function showStatusCounts(requests) {
        Object.entries(countElements).forEach(([status, element]) => {
            element.textContent = String(requests.filter((request) => request.status === status).length);
        });
    }

    // Replaces "Loading requests…" with one list item per request,
    // or with the "no requests yet" message when the list is empty.
    function showRecentRequests(recentRequests) {
        recentMessage.hidden = true;
        recentEmpty.hidden = recentRequests.length > 0;
        recentRequests.forEach((request) => recentList.appendChild(buildRecentItem(request)));
    }

    // Makes a <span class="..."> with the given text. textContent (not innerHTML) is used,
    // so anything a user typed into a request is shown as plain text and never run as HTML.
    function createSpan(className, text) {
        const span = document.createElement("span");
        span.className = className;
        span.textContent = text;
        return span;
    }

    // One row: request ID, data needed, date submitted, status badge and a link to the request.
    // The CSS classes (recent-item__...) come from home.css.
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

        // The badge's classes (for example "badge badge--approved") give it its color.
        const badge = createSpan(requestHelpers.getBadgeClassName(request.status), request.status);

        // Approvers review the request on Data Request Approvals; requesters see Request Details.
        // The request ID goes in the address (?id=REQ-0421); encodeURIComponent keeps it safe in a URL.
        // aria-label gives screen readers a link name that includes the ID.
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

        // The small arrow after the link text. alt="" because it is only decoration.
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
    // In the HTML the links point to View Requests (the requester's page); here each status
    // count is pointed at Data Request Approvals filtered by that status instead.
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

    // Try Again (only visible after a failed load) loads everything again.
    retryButton.addEventListener("click", loadHome);

    // Start once we know who is signed in (signed-out visitors go to the login page).
    session.requireUser().then((user) => {
        if (user.firstName) welcomeTitle.textContent = `Welcome, ${user.firstName}`;
        isApprover = user.role === "Approver";
        if (isApprover) showApproverView();
        loadHome();
    });
})();
