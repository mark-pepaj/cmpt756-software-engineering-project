(function () {
    "use strict";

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

    const rid = (new URLSearchParams(window.location.search).get("id") || "").trim();

    // Status card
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

    let apiEndpoint = "";
    let apiToken = "";
    let isTokenShown = false;
    const copiedTipTimers = {};

    async function loadDetails() {
        if (!rid) {
            showStatus({
                alertTitle: "No request was chosen.",
                alertBody: "Go back to View Requests and choose View More Details on a request.",
            });
            return;
        }

        showStatus({ message: "Loading request…" });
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

    function showStatus({ message, alertTitle, alertBody, shouldShowRetry }) {
        statusAlert.hidden = !alertTitle;
        statusAlertTitle.textContent = alertTitle || "";
        statusAlertBody.textContent = alertBody || "";
        statusMessage.hidden = !message;
        statusMessage.textContent = message || "";
        retryButton.hidden = !shouldShowRetry;
    }

    
    function showDetails(request) {
        document.title = `IDeX - ${request.rid}`;  

        detailRid.textContent = request.rid;
        detailStatus.className = requestHelpers.getBadgeClassName(request.status); 
        detailStatus.textContent = request.status;
        detailDate.textContent = dateUtils.formatDate(request.date);
        detailDuration.textContent = requestHelpers.formatDuration(request.duration);
        detailData.textContent = request.data;
        detailReason.textContent = request.reason;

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

        if (request.status === REQUEST_STATUS.APPROVED) {
            if (request.decision?.explanation) {
                decisionExplanation.textContent = request.decision.explanation;
                approvalDecision.hidden = false;
            }
            loadDataAccess();
        }
    }

    function showStatusNote(request) {
        if (request.status === REQUEST_STATUS.APPROVED && request.accessEndDate) {
            const accessEndText = dateUtils.formatDate(request.accessEndDate);
            detailAccessEnd.textContent = accessEndText;
            detailAccessEndItem.hidden = false;

            // Use the exact expiry time if there is one, otherwise the end date.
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

    function getDaysLeftTitle(daysLeft) {
        if (daysLeft === 0) {
            return "Access ends today";
        }
        return `${daysLeft} ${daysLeft === 1 ? "day" : "days"} of access left`;
    }

    function showNote(type, iconUrl, title, body) {
        detailNote.className = `note note--${type}`;
        detailNoteIcon.src = iconUrl;
        detailNoteTitle.textContent = title;
        detailNoteBody.textContent = body;
        detailNote.hidden = false;
    }


    async function loadDataAccess() {
        dataAccessCard.hidden = false;
        let access;
        try {
            access = await requestService.viewTokens(rid);
        } catch (error) {
            dataAccessError.textContent = error.status === 403 || error.status === 404
                ? "Access has expired or is unavailable for this request."
                : "Try again, or contact an admin if it keeps happening.";
            dataAccessMessage.hidden = true;
            dataAccessAlert.hidden = false;
            return;
        }

        apiEndpoint = access.endpoint;
        apiToken = access.token;
        endpointValue.textContent = apiEndpoint;
        setTokenShown(false);
        tokenHelp.textContent = access.accessEndDate
            ? `Your token stops working when your access ends on ${dateUtils.formatDate(access.accessEndDate)}.`
            : "Your token stops working when your access ends.";

        dataAccessMessage.hidden = true;
        dataAccessFields.hidden = false;
        if (access.query) {
            queryEditor.value = access.query;
            queryForm.hidden = false;
        }
    }

    async function runQuery(event) {
        event.preventDefault(); 
        queryButton.disabled = true;
        queryStatus.textContent = "Running query…";
        queryResult.hidden = true;
        try {
            const result = await accessService.queryData(apiEndpoint, apiToken, queryEditor.value);
            // GraphQL errors come back inside the result, not as an HTTP error.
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
