/*
 * request-details.js
 * Runs the Request Details page, opened as request-details.html?id=REQ-0421.
 *
 * Shows the request ID, status, date submitted, access duration, data needed and reason
 * (View Request Details use case). Approved requests also show the days of access left;
 * Declined requests show the approver's reason; Completed requests show the closing reason.
 *
 * Approved requests also get a Data Access card with the API endpoint and API token
 * (viewTokens in the Token Issuance sequence). The requester uses these in their own tools,
 * or run a scoped GraphQL query from the Data Access card.
 *
 * Needs: data-request.js, request-service.js, demo-panel.js and clipboard.js.
 */

(function (window, document) {
    "use strict";

    const { accessService, requestService, REQUEST_STATUS, requestHelpers, dateUtils, demoPanel, copyText } = window.idex;

    // The signed-in user. The request is looked up for this user.
    const currentUserId = requestService.currentUserId;

    const CLOCK_ICON_URL = "../shared/icons/clock-icon.svg";
    const ERROR_ICON_URL = "../shared/icons/error-icon.svg";
    const INFO_ICON_URL = "../shared/icons/info-icon.svg";
    const EYE_ICON_URL = "../shared/icons/eye-icon.svg";
    const EYE_OFF_ICON_URL = "../shared/icons/eye-off-icon.svg";

    // How many characters of the token stay visible while it is hidden, and what replaces the rest.
    const VISIBLE_TOKEN_CHARACTERS = 4;
    const HIDDEN_CHARACTER = "•";
    const COPIED_TIP_DURATION_MS = 1500;

    // The request ID from the address bar, for example "REQ-0421".
    const rid = (new URLSearchParams(window.location.search).get("id") || "").trim();


    // =====================================================================
    // Page elements, looked up once
    // =====================================================================

    // Status card (loading / not found / failed)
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
    const dataAccessError = document.getElementById("data-access-error");
    const queryForm = document.getElementById("query-form");
    const queryEditor = document.getElementById("graphql-query");
    const queryButton = document.getElementById("run-query-button");
    const queryStatus = document.getElementById("query-status");
    const queryResult = document.getElementById("query-result");


    // =====================================================================
    // Page state
    // =====================================================================

    // The API endpoint and token for this request, once they have loaded.
    let apiEndpoint = "";
    let apiToken = "";

    // True while the full token is showing (after the user chooses Show).
    let isTokenShown = false;

    // Counts token loads, so an older, slower response can't replace a newer one.
    let latestTokenLoadNumber = 0;

    // The timer that hides each "Copied" tip, keyed by the tip element.
    const copiedTipTimers = new Map();


    // =====================================================================
    // Loading and showing the request
    // =====================================================================

    // Asks the server for the request (getDetails in the sequence diagram), then shows it.
    function loadDetails() {
        if (!rid) {
            showStatus({
                alertTitle: "No request was chosen.",
                alertBody: "Go back to View Requests and choose View More Details on a request.",
            });
            return;
        }

        showStatus({ message: "Loading request…" });

        requestService.getDetails(currentUserId, rid)
            .then((request) => {
                if (request) {
                    renderDetails(request);
                } else {
                    showStatus({
                        alertTitle: `We couldn’t find request ${rid}.`,
                        alertBody: "The link may be wrong. Go back to View Requests to see your requests.",
                    });
                }
            })
            .catch(() => {
                showStatus({
                    alertTitle: "We couldn’t load this request.",
                    alertBody: "Something went wrong on our end. Check your connection, then try again.",
                    shouldShowRetry: true,
                });
            });
    }

    // Fills in the details card for one request.
    function renderDetails(request) {
        document.title = `IDeX - ${request.rid}`;

        detailRid.textContent = request.rid;
        detailStatus.className = requestHelpers.getBadgeClassName(request.status);
        detailStatus.textContent = request.status;
        detailDate.textContent = dateUtils.formatDate(request.date);
        detailDuration.textContent = requestHelpers.formatDuration(request.duration);
        const duration = request.accessGrant?.duration;
        approvedDurationItem.hidden = !duration;
        approvedDuration.textContent = duration ? requestHelpers.formatDuration(duration) : "";
        detailData.textContent = request.data;
        detailReason.textContent = request.reason;

        const explanation = request.status === REQUEST_STATUS.APPROVED ? request.decision?.explanation : "";
        approvalDecision.hidden = !explanation;
        decisionExplanation.textContent = explanation || "";

        renderStatusNote(request);

        statusCard.hidden = true;
        detailsCard.hidden = false;

        // Only Approved requests have an API endpoint and token.
        if (request.status === REQUEST_STATUS.APPROVED) {
            loadDataAccess();
        } else {
            dataAccessCard.hidden = true;
        }
    }

    // The colored note under the ID. Which one shows depends on the status.
    function renderStatusNote(request) {
        detailNote.hidden = true;
        detailAccessEndItem.hidden = true;

        if (request.status === REQUEST_STATUS.APPROVED && request.accessEndDate) {
            const accessEndText = dateUtils.formatDate(request.accessEndDate);
            detailAccessEnd.textContent = accessEndText;
            detailAccessEndItem.hidden = false;
            const expired = request.accessGrant?.expiresAt
                ? Date.parse(request.accessGrant.expiresAt) <= Date.now()
                : request.accessEndDate < dateUtils.toIsoDate(dateUtils.getToday());
            showNote("approved", CLOCK_ICON_URL,
                expired ? "Access expired" : getDaysLeftTitle(requestHelpers.getDaysLeft(request)),
                expired ? `Your access ended on ${accessEndText}.` : `Your access ends automatically on ${accessEndText}.`);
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

    function showNote(type, iconUrl, title, body) {
        detailNote.className = `note note--${type}`;
        detailNoteIcon.src = iconUrl;
        detailNoteTitle.textContent = title;
        detailNoteBody.textContent = body;
        detailNote.hidden = false;
    }

    /**
     * Shows the status card instead of the details.
     * @param {Object} options
     * @param {string} [options.message]     Grey text, used while loading.
     * @param {string} [options.alertTitle]  Red banner title, used for errors.
     * @param {string} [options.alertBody]
     * @param {boolean} [options.shouldShowRetry]  Show the Try Again button.
     */
    function showStatus({ message, alertTitle, alertBody, shouldShowRetry }) {
        ++latestTokenLoadNumber;
        detailsCard.hidden = true;
        dataAccessCard.hidden = true;
        statusCard.hidden = false;

        statusAlert.hidden = !alertTitle;
        statusAlertTitle.textContent = alertTitle || "";
        statusAlertBody.textContent = alertBody || "";

        statusMessage.hidden = !message;
        statusMessage.textContent = message || "";

        retryButton.hidden = !shouldShowRetry;
    }


    // =====================================================================
    // Data Access card: API endpoint and token (viewTokens in the Token Issuance sequence)
    // =====================================================================

    // Asks the server for this request's endpoint and token, then shows them.
    function loadDataAccess() {
        const loadNumber = ++latestTokenLoadNumber;

        dataAccessCard.hidden = false;
        dataAccessMessage.hidden = false;
        dataAccessAlert.hidden = true;
        dataAccessFields.hidden = true;
        queryForm.hidden = true;
        queryButton.disabled = false;
        queryStatus.textContent = "";
        queryResult.textContent = "";
        queryResult.hidden = true;

        requestService.viewTokens(currentUserId, rid)
            .then((access) => {
                if (loadNumber === latestTokenLoadNumber) {
                    renderDataAccess(access);
                }
            })
            .catch((error) => {
                if (loadNumber === latestTokenLoadNumber) {
                    dataAccessMessage.hidden = true;
                    dataAccessError.textContent = error.message === "invalidAccess" || error.status === 403
                        ? "Access has expired or is unavailable for this request."
                        : "Try again, or contact an admin if it keeps happening.";
                    dataAccessAlert.hidden = false;
                }
            });
    }

    // Fills in the endpoint and the (hidden) token.
    function renderDataAccess({ endpoint, token, accessEndDate, query }) {
        apiEndpoint = endpoint;
        apiToken = token;

        endpointValue.textContent = apiEndpoint;
        setTokenShown(false);
        tokenHelp.textContent = accessEndDate
            ? `Your token stops working when your access ends on ${dateUtils.formatDate(accessEndDate)}.`
            : "Your token stops working when your access ends.";

        dataAccessMessage.hidden = true;
        dataAccessFields.hidden = false;
        queryForm.hidden = !query;
        queryEditor.value = query || "";
    }

    async function runQuery(event) {
        event.preventDefault();
        const loadNumber = latestTokenLoadNumber;
        queryButton.disabled = true;
        queryStatus.textContent = "Running query…";
        queryResult.hidden = true;
        try {
            const result = await accessService.queryData(apiEndpoint, apiToken, queryEditor.value);
            if (loadNumber !== latestTokenLoadNumber) return;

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
            if (loadNumber === latestTokenLoadNumber) {
                queryStatus.textContent = "We couldn’t reach the GraphQL API. Try again.";
            }
        } finally {
            if (loadNumber === latestTokenLoadNumber) queryButton.disabled = false;
        }
    }

    // "••••••••••••••••3f9a": only the last few characters are visible.
    function getHiddenToken(token) {
        const hiddenLength = Math.max(0, token.length - VISIBLE_TOKEN_CHARACTERS);
        return HIDDEN_CHARACTER.repeat(hiddenLength) + token.slice(hiddenLength);
    }

    // Shows or hides the full token, and updates the Show/Hide button to match.
    function setTokenShown(shouldShow) {
        isTokenShown = shouldShow;
        tokenValue.textContent = shouldShow ? apiToken : getHiddenToken(apiToken);
        toggleTokenLabel.textContent = shouldShow ? "Hide" : "Show";
        toggleTokenIcon.src = shouldShow ? EYE_OFF_ICON_URL : EYE_ICON_URL;
        toggleTokenButton.setAttribute("aria-pressed", String(shouldShow));
        toggleTokenButton.setAttribute("aria-label", shouldShow ? "Hide API token" : "Show API token");
    }

    // Copies a value (the full token is copied even while it is hidden) and briefly shows "Copied".
    async function copyAndShowTip(value, tipElement) {
        await copyText(value);
        tipElement.textContent = "Copied";
        tipElement.classList.add("is-visible");
        window.clearTimeout(copiedTipTimers.get(tipElement));
        copiedTipTimers.set(tipElement, window.setTimeout(() => {
            tipElement.classList.remove("is-visible");
            tipElement.textContent = "";
        }, COPIED_TIP_DURATION_MS));
    }


    // =====================================================================
    // Event listeners and start
    // =====================================================================

    queryForm.addEventListener("submit", runQuery);
    retryButton.addEventListener("click", loadDetails);
    toggleTokenButton.addEventListener("click", () => setTokenShown(!isTokenShown));
    copyEndpointButton.addEventListener("click", () => copyAndShowTip(apiEndpoint, endpointCopiedTip));
    copyTokenButton.addEventListener("click", () => copyAndShowTip(apiToken, tokenCopiedTip));

    loadDetails();

    // Turning "Simulate server failure" on or off reloads the request.
    demoPanel.init({
        onSettingChange: (settingName) => {
            if (settingName === "simulateServerFailure") {
                loadDetails();
            }
        },
    });
})(window, document);
