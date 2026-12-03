/*
 * request-details.js
 * Runs the Request Details page, opened as request-details.html?id=REQ-0421
 * (the Request Details state in the View Requests diagrams: getDetails, then Back).
 *
 * Shows the request ID, status, date submitted, access duration, data needed and reason.
 * Approved requests also show the days of access left and the approver's explanation;
 * Declined requests show the reason for the decline; Completed requests show the reason for closing.
 *
 * Approved requests also get a Data Access card with the API endpoint and token (viewTokens),
 * and a form to run a GraphQL query with them.
 *
 * How it works:
 *   1. The request ID is read from the address (?id=...).
 *   2. At the bottom of this file, session.requireUser() checks that someone is signed in,
 *      then loadDetails() asks the server for the request (GET /api/requests/<id>).
 *      The status card shows "Loading request…" meanwhile, and an error there if it fails.
 *   3. showDetails() fills in the details card. For an Approved request it also runs
 *      loadDataAccess(), which asks for the API endpoint and token (GET /api/requests/<id>/token).
 *   4. Run query sends the GraphQL query with the token (runQuery) and shows the result.
 *   The page's Back button is a plain link to view-requests.html in the HTML, so it needs no code.
 *
 * Needs: data-request.js, access-service.js, session.js, request-service.js and clipboard.js.
 */

// Everything is wrapped in a function that runs right away, so these names stay private
// to this page instead of becoming globals that could clash with other scripts.
(function () {
    "use strict";

    // The shared helpers that the other scripts put on window.idex.
    const { accessService, requestService, REQUEST_STATUS, requestHelpers, dateUtils, session, copyText } = window.idex;

    const CLOCK_ICON_URL = "../shared/icons/clock-icon.svg";
    const ERROR_ICON_URL = "../shared/icons/error-icon.svg";
    const INFO_ICON_URL = "../shared/icons/info-icon.svg";
    const EYE_ICON_URL = "../shared/icons/eye-icon.svg";
    const EYE_OFF_ICON_URL = "../shared/icons/eye-off-icon.svg";

    // How many characters of the token stay visible while it is hidden, and what replaces the rest.
    const VISIBLE_TOKEN_CHARACTERS = 4;
    const HIDDEN_CHARACTER = "•";
    const COPIED_TIP_DURATION_MS = 1500;

    // The request ID from the address bar, for example "REQ-0421" (empty text when there is none).
    const rid = (new URLSearchParams(window.location.search).get("id") || "").trim();

    // Elements on request-details.html, looked up once by their IDs.

    // Status card (loading, not found or failed)
    const statusCard = document.getElementById("status-card");
    const statusAlert = document.getElementById("status-alert");
    const statusAlertTitle = document.getElementById("status-alert-title");
    const statusAlertBody = document.getElementById("status-alert-body");
    const statusMessage = document.getElementById("status-message");
    const retryButton = document.getElementById("retry-button");

    // Details card
    const detailsCard = document.getElementById("details-card");
    const detailRid = document.getElementById("detail-rid");
    const detailStatus = document.getElementById("detail-status");
    const detailNote = document.getElementById("detail-note");
    const detailNoteIcon = document.getElementById("detail-note-icon");
    const detailNoteTitle = document.getElementById("detail-note-title");
    const detailNoteBody = document.getElementById("detail-note-body");
    const detailDate = document.getElementById("detail-date");
    const detailDuration = document.getElementById("detail-duration");
    const approvedDurationItem = document.getElementById("approved-duration-item");
    const approvedDuration = document.getElementById("approved-duration");
    const approvedDataMonthsItem = document.getElementById("approved-data-months-item");
    const approvedDataMonths = document.getElementById("approved-data-months");
    const detailAccessEndItem = document.getElementById("detail-access-end-item");
    const detailAccessEnd = document.getElementById("detail-access-end");
    const detailData = document.getElementById("detail-data");
    const detailReason = document.getElementById("detail-reason");
    const approvalDecision = document.getElementById("approval-decision");
    const decisionExplanation = document.getElementById("decision-explanation");

    // Data Access card (Approved requests only)
    const dataAccessCard = document.getElementById("data-access-card");
    const dataAccessMessage = document.getElementById("data-access-message");
    const dataAccessAlert = document.getElementById("data-access-alert");
    const dataAccessError = document.getElementById("data-access-error");
    const dataAccessFields = document.getElementById("data-access-fields");
    const endpointValue = document.getElementById("endpoint-value");
    const copyEndpointButton = document.getElementById("copy-endpoint-button");
    const endpointCopiedTip = document.getElementById("endpoint-copied-tip");
    const tokenValue = document.getElementById("token-value");
    const toggleTokenButton = document.getElementById("toggle-token-button");
    const toggleTokenIcon = document.getElementById("toggle-token-icon");
    const toggleTokenLabel = document.getElementById("toggle-token-label");
    const copyTokenButton = document.getElementById("copy-token-button");
    const tokenCopiedTip = document.getElementById("token-copied-tip");
    const tokenHelp = document.getElementById("token-help");
    const queryForm = document.getElementById("query-form");
    const queryEditor = document.getElementById("graphql-query");
    const queryButton = document.getElementById("run-query-button");
    const queryStatus = document.getElementById("query-status");
    const queryResult = document.getElementById("query-result");

    // The API endpoint and token for this request, once they have loaded.
    let apiEndpoint = "";
    let apiToken = "";
    // True while the full token is showing (after the user chooses Show).
    let isTokenShown = false;
    // The timer that hides each "Copied" tip, keyed by the tip's ID.
    // There are two tips (endpoint and token), and each needs its own timer.
    const copiedTipTimers = {};


    // Asks the server for the request (getDetails), then shows it.
    // The HTML starts with only the status card showing "Loading request…".
    async function loadDetails() {
        if (!rid) {
            showStatus({
                alertTitle: "No request was chosen.",
                alertBody: "Go back to View Requests and choose View More Details on a request.",
            });
            return;
        }

        showStatus({ message: "Loading request…" });
        // getDetails answers the request, or null when the server says it doesn't exist (404)
        // or belongs to someone else. Any other failure lands in catch, with a Try Again button.
        let request;
        try {
            request = await requestService.getDetails(rid);
        } catch {
            showStatus({
                alertTitle: "We couldn’t load this request.",
                alertBody: "Something went wrong on our end. Check your connection, then try again.",
                shouldShowRetry: true,
            });
            return;
        }

        if (request) {
            showDetails(request);
        } else {
            showStatus({
                alertTitle: `We couldn’t find request ${rid}.`,
                alertBody: "The link may be wrong. Go back to View Requests to see your requests.",
            });
        }
    }

    // Shows a loading message (message) or an error (alertTitle and alertBody) in the status card.
    // Whatever isn't given is hidden. The Try Again button shows only when shouldShowRetry is true.
    function showStatus({ message, alertTitle, alertBody, shouldShowRetry }) {
        statusAlert.hidden = !alertTitle;
        statusAlertTitle.textContent = alertTitle || "";
        statusAlertBody.textContent = alertBody || "";
        statusMessage.hidden = !message;
        statusMessage.textContent = message || "";
        retryButton.hidden = !shouldShowRetry;
    }

    // Fills in the details card for one request, then swaps the status card for it.
    // Parts that only some requests have start hidden in the HTML and are shown here when needed.
    function showDetails(request) {
        document.title = `IDeX - ${request.rid}`;   // the browser tab's title

        detailRid.textContent = request.rid;
        detailStatus.className = requestHelpers.getBadgeClassName(request.status);   // the badge color
        detailStatus.textContent = request.status;
        detailDate.textContent = dateUtils.formatDate(request.date);
        detailDuration.textContent = requestHelpers.formatDuration(request.duration);
        detailData.textContent = request.data;
        detailReason.textContent = request.reason;

        // The duration the approver granted, which can differ from the one asked for.
        // ?. gives undefined instead of an error when the request has no accessGrant.
        if (request.accessGrant?.duration) {
            approvedDuration.textContent = requestHelpers.formatDuration(request.accessGrant.duration);
            approvedDurationItem.hidden = false;
        }

        const { startMonth, endMonth } = request.accessGrant?.scope ?? {};
        approvedDataMonthsItem.hidden = !startMonth;
        approvedDataMonths.textContent = startMonth
            ? `${startMonth} through ${endMonth}`
            : "";

        showStatusNote(request);

        statusCard.hidden = true;
        detailsCard.hidden = false;

        // Only Approved requests have an approver's explanation, an API endpoint and a token.
        if (request.status === REQUEST_STATUS.APPROVED) {
            if (request.decision?.explanation) {
                decisionExplanation.textContent = request.decision.explanation;
                approvalDecision.hidden = false;
            }
            loadDataAccess();
        }
    }

    // The colored note under the ID. Which one shows depends on the status:
    //   Approved   when access ends (or that it has expired), plus the access end date
    //   Declined   the approver's reason for declining
    //   Completed  the user's reason for closing
    // Submitted requests have no note.
    function showStatusNote(request) {
        if (request.status === REQUEST_STATUS.APPROVED && request.accessEndDate) {
            const accessEndText = dateUtils.formatDate(request.accessEndDate);
            detailAccessEnd.textContent = accessEndText;
            detailAccessEndItem.hidden = false;

            // Expired when the grant's exact end time has passed. Older requests without a grant
            // only have an end date: compare it with today's date (both "YYYY-MM-DD" text).
            const isExpired = request.accessGrant?.expiresAt
                ? Date.parse(request.accessGrant.expiresAt) <= Date.now()
                : request.accessEndDate < dateUtils.toIsoDate(dateUtils.getToday());
            if (isExpired) {
                showNote("approved", CLOCK_ICON_URL, "Access expired", `Your access ended on ${accessEndText}.`);
            } else {
                showNote("approved", CLOCK_ICON_URL, getDaysLeftTitle(requestHelpers.getDaysLeft(request)),
                    `Your access ends automatically on ${accessEndText}.`);
            }
        } else if (request.status === REQUEST_STATUS.DECLINED && request.declineReason) {
            showNote("declined", ERROR_ICON_URL, "Reason for decline", request.declineReason);
        } else if (request.status === REQUEST_STATUS.COMPLETED && request.closeReason) {
            showNote("completed", INFO_ICON_URL, "Reason for closing", request.closeReason);
        }
    }

    // "27 days of access left", "1 day of access left" or "Access ends today".
    function getDaysLeftTitle(daysLeft) {
        if (daysLeft === 0) {
            return "Access ends today";
        }
        return `${daysLeft} ${daysLeft === 1 ? "day" : "days"} of access left`;
    }

    // Fills in and shows the note. type picks its color: the CSS classes are note--approved,
    // note--declined and note--completed.
    function showNote(type, iconUrl, title, body) {
        detailNote.className = `note note--${type}`;
        detailNoteIcon.src = iconUrl;
        detailNoteTitle.textContent = title;
        detailNoteBody.textContent = body;
        detailNote.hidden = false;
    }


    // Asks the server for this request's API endpoint and token (viewTokens), then shows them.
    // The card shows "Loading your API access…" (from the HTML) until the answer arrives.
    async function loadDataAccess() {
        dataAccessCard.hidden = false;
        let access;
        try {
            access = await requestService.viewTokens(rid);
        } catch (error) {
            // 403 or 404: the server has no active API access for this request.
            dataAccessError.textContent = error.status === 403 || error.status === 404
                ? "Access has expired or is unavailable for this request."
                : "Try again, or contact an admin if it keeps happening.";
            dataAccessMessage.hidden = true;
            dataAccessAlert.hidden = false;
            return;
        }

        // access looks like { endpoint, token, accessEndDate, query }. The token starts hidden.
        apiEndpoint = access.endpoint;
        apiToken = access.token;
        endpointValue.textContent = apiEndpoint;
        setTokenShown(false);
        tokenHelp.textContent = access.accessEndDate
            ? `Your token stops working when your access ends on ${dateUtils.formatDate(access.accessEndDate)}.`
            : "Your token stops working when your access ends.";

        dataAccessMessage.hidden = true;
        dataAccessFields.hidden = false;
        // The server also sends a ready-made query for the approved data, which fills the query box.
        if (access.query) {
            queryEditor.value = access.query;
            queryForm.hidden = false;
        }
    }

    // Runs the GraphQL query with this request's token and shows the result.
    // GraphQL answers { data, errors }. The first error's code says why it failed, if it did.
    // The whole answer is shown as formatted JSON (JSON.stringify with 2-space indents).
    async function runQuery(event) {
        event.preventDefault();   // don't reload the page; the query is sent from here
        queryButton.disabled = true;
        queryStatus.textContent = "Running query…";
        queryResult.hidden = true;
        try {
            const result = await accessService.queryData(apiEndpoint, apiToken, queryEditor.value);
            const errorCode = result.errors?.[0]?.extensions?.code;
            if (errorCode === "INVALID_TOKEN") {
                queryStatus.textContent = "This token is invalid or has expired.";
            } else if (errorCode === "INVALID_ACCESS") {
                queryStatus.textContent = "This query requests data outside the approved scope.";
            } else {
                queryStatus.textContent = result.errors?.length ? "The query returned errors." : "Query completed.";
            }
            queryResult.textContent = JSON.stringify(result, null, 2);
            queryResult.hidden = false;
        } catch {
            queryStatus.textContent = "We couldn’t reach the GraphQL API. Try again.";
        }
        queryButton.disabled = false;
    }

    // Shows or hides the full token ("••••••••3f9a" while hidden), and updates the Show/Hide button.
    // While hidden, every character except the last VISIBLE_TOKEN_CHARACTERS becomes a dot.
    // aria-pressed and aria-label tell screen readers whether the token is showing.
    function setTokenShown(shouldShow) {
        isTokenShown = shouldShow;
        const hiddenLength = Math.max(0, apiToken.length - VISIBLE_TOKEN_CHARACTERS);
        tokenValue.textContent = shouldShow
            ? apiToken
            : HIDDEN_CHARACTER.repeat(hiddenLength) + apiToken.slice(hiddenLength);
        toggleTokenLabel.textContent = shouldShow ? "Hide" : "Show";
        toggleTokenIcon.src = shouldShow ? EYE_OFF_ICON_URL : EYE_ICON_URL;
        toggleTokenButton.setAttribute("aria-pressed", String(shouldShow));
        toggleTokenButton.setAttribute("aria-label", shouldShow ? "Hide API token" : "Show API token");
    }

    // Copies a value (the full token, even while it is hidden) and briefly shows "Copied".
    // copyText comes from clipboard.js. Clearing the old timer first restarts the wait
    // if the user clicks the same Copy button again.
    async function copyAndShowTip(value, tipElement) {
        await copyText(value);
        tipElement.textContent = "Copied";
        tipElement.classList.add("is-visible");
        window.clearTimeout(copiedTipTimers[tipElement.id]);
        copiedTipTimers[tipElement.id] = window.setTimeout(() => {
            tipElement.classList.remove("is-visible");
            tipElement.textContent = "";
        }, COPIED_TIP_DURATION_MS);
    }


    // Connect the page's buttons to the functions above.
    retryButton.addEventListener("click", loadDetails);
    queryForm.addEventListener("submit", runQuery);
    toggleTokenButton.addEventListener("click", () => setTokenShown(!isTokenShown));
    copyEndpointButton.addEventListener("click", () => copyAndShowTip(apiEndpoint, endpointCopiedTip));
    copyTokenButton.addEventListener("click", () => copyAndShowTip(apiToken, tokenCopiedTip));

    // Load the request once we know who is signed in (signed-out visitors go to the login page).
    session.requireUser().then(loadDetails);
})();
