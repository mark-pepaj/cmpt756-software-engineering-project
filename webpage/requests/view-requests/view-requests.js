/*
 * view-requests.js
 * Runs the View Requests page. Opened as view-requests.html, or as
 * view-requests.html?status=Approved to start filtered by one status (the Home page's links).
 *
 * Follows the View Requests diagrams:
 *   Display Window  viewRequests() lists the requests that aren't Completed (getRequests).
 *   Filter          applyFilters() lists only the matching requests (filterRequests).
 *   View Details    viewDetails() opens the Request Details page.
 *   Checking        closeRequest() asks the server whether the request can be closed (canCloseRequest).
 *   Cancelation     openCloseDialog() asks for the reason for closing.
 *   Closed          submitCloseReason() closes the request (close) and shows a confirmation.
 *   Cannot Close    a message says why the request can't be closed.
 *   Back            each dialog's Back button returns to the Display Window.
 *
 * Needs: data-request.js, session.js and request-service.js.
 */

(function () {
    "use strict";

    const { requestService, REQUEST_STATUS, requestHelpers, dateUtils, session } = window.idex;

    const DETAILS_PAGE_URL = "request-details.html";
    const SAVED_FILTERS_KEY = "idex-view-requests-filters";
    const TOAST_DURATION_MS = 2500;
    // Only say "Checking…" if the check takes longer than this, so a quick check doesn't flash a message.
    const SLOW_CHECK_DELAY_MS = 400;
    // Space between the ID button and its menu, and between the menu and the screen edge.
    const MENU_OFFSET_PX = 4;
    const SCREEN_MARGIN_PX = 8;

    const CHEVRON_ICON_URL = "../shared/icons/chevron-down-icon.svg";
    const INBOX_ICON_URL = "../shared/icons/inbox-icon.svg";
    const NO_RESULTS_ICON_URL = "../shared/icons/no-results-icon.svg";

    // Filter card
    const filterForm = document.getElementById("filter-form");
    const searchRidInput = document.getElementById("search-rid-input");
    const statusFilterSelect = document.getElementById("status-filter-select");
    const startDateInput = document.getElementById("start-date-input");
    const endDateInput = document.getElementById("end-date-input");
    const endDateError = document.getElementById("end-date-error");
    const applyFiltersButton = document.getElementById("apply-filters-button");
    const clearFiltersButton = document.getElementById("clear-filters-button");

    // Requests card, and the message shown in the window instead of rows
    const requestsHeading = document.getElementById("requests-heading");
    const resultCount = document.getElementById("result-count");
    const loadAlert = document.getElementById("load-alert");
    const requestWindow = document.getElementById("request-window");
    const requestRows = document.getElementById("request-rows");
    const windowMessage = document.getElementById("window-message");
    const windowMessageIcon = document.getElementById("window-message-icon");
    const windowMessageTitle = document.getElementById("window-message-title");
    const windowMessageText = document.getElementById("window-message-text");
    const windowRequestDataLink = document.getElementById("window-request-data-link");
    const windowClearButton = document.getElementById("window-clear-button");
    const windowRetryButton = document.getElementById("window-retry-button");

    // ID menu (View More Details / Close Request)
    const idMenu = document.getElementById("id-menu");
    const idMenuItems = Array.from(idMenu.querySelectorAll("[role='menuitem']"));
    const viewDetailsOption = document.getElementById("view-details-option");
    const closeRequestOption = document.getElementById("close-request-option");

    // Close Request, Request Closed and Cannot Close dialogs
    const closeDialog = document.getElementById("close-dialog");
    const closeForm = document.getElementById("close-form");
    const closeDialogRid = document.getElementById("close-dialog-rid");
    const closeAlert = document.getElementById("close-alert");
    const closeReasonInput = document.getElementById("close-reason-input");
    const closeReasonError = document.getElementById("close-reason-error");
    const closeBackButton = document.getElementById("close-back-button");
    const closeSubmitButton = document.getElementById("close-submit-button");
    const closedDialog = document.getElementById("closed-dialog");
    const closedDialogMessage = document.getElementById("closed-dialog-message");
    const closedBackButton = document.getElementById("closed-back-button");
    const cannotCloseDialog = document.getElementById("cannot-close-dialog");
    const cannotCloseDialogMessage = document.getElementById("cannot-close-dialog-message");
    const cannotCloseBackButton = document.getElementById("cannot-close-back-button");

    const toast = document.getElementById("toast");

    // The filters behind the list on screen. They change only on Apply Filters, Clear or Clear Filters.
    let appliedFilters = readSavedFilters();
    // Counts list loads, so an older, slower response can't replace a newer one.
    let latestLoadNumber = 0;
    // The ID button whose menu is open, or null when the menu is closed.
    let idButtonWithOpenMenu = null;
    // The request being closed and the ID button that started it (focus goes back there).
    let requestToClose = null;
    let closeTriggerButton = null;
    // True while the server is closing the request (the dialog can't be dismissed then).
    let isClosingRequest = false;
    // True once the close succeeded, so the Close Request dialog doesn't move focus when it closes.
    let wasRequestClosed = false;
    let toastTimer = null;


    // Display Window: every request that isn't Completed, newest first.
    function viewRequests() {
        appliedFilters = createEmptyFilters();
        loadRequestWindow();
    }

    // Filter: only the requests that match the chosen options.
    function applyFilters() {
        if (!areDatesValid()) {
            endDateInput.focus();
            return;
        }
        appliedFilters = readFilterInputs();
        saveFilters();
        loadRequestWindow();
    }

    // Clear (and Clear Filters): empty the filter boxes, then show the default list.
    function clearFilters() {
        writeFilterInputs(createEmptyFilters());
        setDateError(false);
        viewRequests();
        saveFilters();
    }

    // View Details: open the Request Details page for one request.
    function viewDetails(rid) {
        window.location.href = `${DETAILS_PAGE_URL}?id=${encodeURIComponent(rid)}`;
    }

    // Checking: ask the server whether the request can be closed,
    // then show the reason box (Allowed) or the Cannot Close message (Completed or Declined).
    async function closeRequest(idButton) {
        const rid = idButton.dataset.rid;
        closeTriggerButton = idButton;
        idButton.disabled = true;

        const slowCheckTimer = window.setTimeout(() => {
            showToast(`Checking whether ${rid} can be closed…`, { stayOpen: true });
        }, SLOW_CHECK_DELAY_MS);
        const checkResult = await requestService.canCloseRequest(rid).catch(() => null);
        window.clearTimeout(slowCheckTimer);
        hideToast();
        idButton.disabled = false;

        if (!checkResult) {
            showToast(`We couldn’t check ${rid}. Please try again.`);
            focusIfOnPage(idButton);
        } else if (checkResult.isAllowed) {
            openCloseDialog(rid);
        } else {
            showMessage(cannotCloseDialog, cannotCloseDialogMessage, getCannotCloseMessage(rid, checkResult.status));
        }
    }

    // Cancelation: an empty reason box for this request.
    function openCloseDialog(rid) {
        requestToClose = rid;
        wasRequestClosed = false;
        closeDialogRid.textContent = rid;
        closeReasonInput.value = "";
        closeAlert.hidden = true;
        setCloseReasonError(false);
        closeDialog.showModal();
        closeReasonInput.focus();
    }

    // Submit (the dialog's Close Request button): the server closes the request,
    // or answers 400 when the reason is empty.
    async function submitCloseReason() {
        closeAlert.hidden = true;
        setCloseReasonError(false);
        setClosingRequest(true);
        try {
            const closedRequest = await requestService.closeRequest(requestToClose, closeReasonInput.value);
            // Closed: swap the reason box for the confirmation message.
            wasRequestClosed = true;
            closeDialog.close();
            showMessage(closedDialog, closedDialogMessage,
                `${closedRequest.rid} was closed successfully. Its status is now Completed.`);
        } catch (error) {
            if (error.status === 400) {
                setCloseReasonError(true);
                closeReasonInput.focus();
            } else {
                closeAlert.hidden = false;
                closeAlert.focus();
            }
        }
        setClosingRequest(false);
    }

    // Back: closes the dialog and returns to the request window.
    // Ignored while the server is still closing the request.
    function goBack(dialog) {
        if (dialog === closeDialog && isClosingRequest) {
            return;
        }
        dialog.close();
    }

    // Opens the Request Closed or Cannot Close dialog with the given text.
    function showMessage(dialog, messageElement, message) {
        messageElement.textContent = message;
        dialog.showModal();
    }


    // Asks the server for the requests that match the applied filters, then draws them.
    async function loadRequestWindow() {
        const loadNumber = ++latestLoadNumber;
        closeIdMenu(false);
        loadAlert.hidden = true;
        resultCount.textContent = "";
        showWindowMessage({ text: "Loading your requests…" });
        setLoading(true);

        // No filters: getRequests (the default list). Otherwise filterRequests.
        const loading = hasActiveFilters(appliedFilters)
            ? requestService.filterRequests(appliedFilters)
            : requestService.getRequests();
        const result = await loading.catch(() => null);
        if (loadNumber !== latestLoadNumber) {
            return;
        }

        setLoading(false);
        if (result) {
            renderRequests(result);
        } else {
            renderLoadFailed();
        }
    }

    // Draws the rows, or the right message when there are none.
    function renderRequests({ requests, totalCount }) {
        const isFiltered = hasActiveFilters(appliedFilters);
        const countText = isFiltered
            ? `Showing ${requests.length} of ${pluralize(totalCount, "request")}`
            : `Showing ${pluralize(requests.length, "request")}`;

        if (requests.length === 0) {
            resultCount.textContent = countText;
            showEmptyWindow(isFiltered, totalCount);
            return;
        }

        resultCount.textContent = `${countText} · Newest first`;
        windowMessage.hidden = true;
        requestRows.textContent = "";
        requests.forEach((request) => requestRows.appendChild(buildRequestRow(request)));
        requestWindow.scrollTop = 0;
    }

    function showEmptyWindow(isFiltered, totalCount) {
        if (isFiltered) {
            showWindowMessage({
                icon: NO_RESULTS_ICON_URL,
                title: "No Requests Found",
                text: "No requests match these filters. Try a different request ID, status or date range.",
                button: windowClearButton,
            });
        } else if (totalCount === 0) {
            showWindowMessage({
                icon: INBOX_ICON_URL,
                title: "No Requests Were Made",
                text: "When you submit a data request, it will show up here so you can track it.",
                button: windowRequestDataLink,
            });
        } else {
            showWindowMessage({
                icon: INBOX_ICON_URL,
                title: "No Active Requests",
                text: "All of your requests are completed. Choose Completed under Status to see them.",
                button: windowRequestDataLink,
            });
        }
    }

    function renderLoadFailed() {
        loadAlert.hidden = false;
        showWindowMessage({ text: "Your requests will appear here once they load.", button: windowRetryButton });
    }

    // Shows a message in the window instead of rows. Icon, title and button are optional.
    function showWindowMessage({ icon, title, text, button }) {
        requestRows.textContent = "";
        windowMessage.hidden = false;

        windowMessageIcon.hidden = !icon;
        if (icon) {
            windowMessageIcon.src = icon;
        }
        windowMessageTitle.hidden = !title;
        windowMessageTitle.textContent = title || "";
        windowMessageText.textContent = text;

        [windowRequestDataLink, windowClearButton, windowRetryButton].forEach((element) => {
            element.hidden = element !== button;
        });
    }

    // One table row: ID button (opens the ID menu), date submitted and status badge.
    function buildRequestRow(request) {
        const idButton = document.createElement("button");
        idButton.type = "button";
        idButton.className = "id-button";
        idButton.dataset.rid = request.rid;
        idButton.setAttribute("aria-haspopup", "menu");
        idButton.setAttribute("aria-expanded", "false");
        idButton.setAttribute("aria-controls", "id-menu");
        idButton.setAttribute("aria-label", `${request.rid} options`);
        idButton.textContent = request.rid;

        const chevron = document.createElement("img");
        chevron.className = "id-button__chevron";
        chevron.src = CHEVRON_ICON_URL;
        chevron.alt = "";
        chevron.width = 16;
        chevron.height = 16;
        idButton.appendChild(chevron);

        const date = document.createElement("time");
        date.dateTime = request.date;
        date.textContent = dateUtils.formatDate(request.date);

        const badge = document.createElement("span");
        badge.className = requestHelpers.getBadgeClassName(request.status);
        badge.textContent = request.status;

        const row = document.createElement("tr");
        row.append(
            createCell("request-table__id-column", idButton),
            createCell("request-table__date-column", date),
            createCell("request-table__status-column", badge)
        );
        return row;
    }

    function createCell(className, content) {
        const cell = document.createElement("td");
        cell.className = className;
        cell.appendChild(content);
        return cell;
    }

    // Disables Apply Filters while the list loads, and tells screen readers the window is busy.
    function setLoading(isLoading) {
        requestWindow.setAttribute("aria-busy", String(isLoading));
        applyFiltersButton.disabled = isLoading;
        applyFiltersButton.textContent = isLoading ? "Loading…" : "Apply Filters";
    }

    // pluralize(1, "request") is "1 request"; pluralize(3, "request") is "3 requests".
    function pluralize(count, word) {
        return `${count} ${word}${count === 1 ? "" : "s"}`;
    }

    // Focuses an element only if it is still on the page (the list may have been redrawn).
    function focusIfOnPage(element) {
        if (document.body.contains(element)) {
            element.focus();
        }
    }


    function createEmptyFilters() {
        return { searchRid: "", statusFilter: "", startDate: "", endDate: "" };
    }

    function hasActiveFilters(filters) {
        return Object.values(filters).some(Boolean);
    }

    function readFilterInputs() {
        return {
            searchRid: searchRidInput.value.trim(),
            statusFilter: statusFilterSelect.value,
            startDate: startDateInput.value,
            endDate: endDateInput.value,
        };
    }

    function writeFilterInputs(filters) {
        searchRidInput.value = filters.searchRid;
        statusFilterSelect.value = filters.statusFilter;
        startDateInput.value = filters.startDate;
        endDateInput.value = filters.endDate;
        updateDateInputColors();
    }

    // Filters are remembered for this browser tab, so Back from Request Details shows the same list.
    // Storage can be turned off in the browser; then the list just opens unfiltered.
    function readSavedFilters() {
        try {
            return Object.assign(createEmptyFilters(), JSON.parse(window.sessionStorage.getItem(SAVED_FILTERS_KEY)));
        } catch {
            return createEmptyFilters();
        }
    }

    function saveFilters() {
        try {
            window.sessionStorage.setItem(SAVED_FILTERS_KEY, JSON.stringify(appliedFilters));
        } catch {
            // Not critical: see readSavedFilters().
        }
    }

    // Empty date boxes show their "mm/dd/yyyy" hint in grey (see .date-input in the CSS).
    function updateDateInputColors() {
        startDateInput.classList.toggle("has-value", startDateInput.value !== "");
        endDateInput.classList.toggle("has-value", endDateInput.value !== "");
    }

    // The To date can't be earlier than the From date.
    function areDatesValid() {
        const start = startDateInput.value;
        const end = endDateInput.value;
        const isValid = !(start && end && end < start);
        setDateError(!isValid);
        return isValid;
    }

    function setDateError(isShown) {
        endDateError.hidden = !isShown;
        endDateInput.classList.toggle("is-invalid", isShown);
        if (isShown) {
            endDateInput.setAttribute("aria-invalid", "true");
        } else {
            endDateInput.removeAttribute("aria-invalid");
        }
    }


    // Opens the ID menu under idButton and focuses one of its options (0 = first).
    function openIdMenu(idButton, focusIndex = 0) {
        closeIdMenu(false);
        idButtonWithOpenMenu = idButton;
        idButton.setAttribute("aria-expanded", "true");
        idButton.closest("tr").classList.add("is-menu-open");

        idMenu.hidden = false;
        positionIdMenu();
        idMenuItems[focusIndex].focus();
    }

    // Closes the menu. When shouldReturnFocus is true, focus goes back to the ID button.
    function closeIdMenu(shouldReturnFocus) {
        if (!idButtonWithOpenMenu) {
            return;
        }
        const idButton = idButtonWithOpenMenu;
        idButtonWithOpenMenu = null;
        idMenu.hidden = true;
        idButton.setAttribute("aria-expanded", "false");
        idButton.closest("tr").classList.remove("is-menu-open");
        if (shouldReturnFocus) {
            focusIfOnPage(idButton);
        }
    }

    // Places the menu under its ID button, or above it if there isn't room below.
    function positionIdMenu() {
        if (!idButtonWithOpenMenu) {
            return;
        }
        const buttonBox = idButtonWithOpenMenu.getBoundingClientRect();

        let top = buttonBox.bottom + MENU_OFFSET_PX;
        if (top + idMenu.offsetHeight > window.innerHeight - SCREEN_MARGIN_PX) {
            top = Math.max(SCREEN_MARGIN_PX, buttonBox.top - idMenu.offsetHeight - MENU_OFFSET_PX);
        }
        const left = Math.min(
            Math.max(SCREEN_MARGIN_PX, buttonBox.left),
            window.innerWidth - idMenu.offsetWidth - SCREEN_MARGIN_PX
        );

        idMenu.style.top = `${top}px`;
        idMenu.style.left = `${left}px`;
    }

    // Arrow keys move between options; Home/End jump to the first/last; Esc or Tab closes.
    function handleIdMenuKeydown(event) {
        const currentIndex = idMenuItems.indexOf(document.activeElement);
        const lastIndex = idMenuItems.length - 1;
        let nextIndex;

        switch (event.key) {
            case "ArrowDown":
                nextIndex = currentIndex === lastIndex ? 0 : currentIndex + 1;
                break;
            case "ArrowUp":
                nextIndex = currentIndex <= 0 ? lastIndex : currentIndex - 1;
                break;
            case "Home":
                nextIndex = 0;
                break;
            case "End":
                nextIndex = lastIndex;
                break;
            case "Escape":
            case "Tab":
                event.preventDefault();
                closeIdMenu(true);
                return;
            default:
                return;
        }

        event.preventDefault();
        idMenuItems[nextIndex].focus();
    }


    function getCannotCloseMessage(rid, status) {
        const reason = status === REQUEST_STATUS.DECLINED
            ? `${rid} was declined, so there’s nothing to close.`
            : `${rid} is already completed, so there’s nothing to close.`;
        return `${reason} You can only close requests that are Submitted or Approved.`;
    }

    function setCloseReasonError(isShown) {
        closeReasonError.hidden = !isShown;
        closeReasonInput.classList.toggle("is-invalid", isShown);
        if (isShown) {
            closeReasonInput.setAttribute("aria-invalid", "true");
            closeReasonInput.setAttribute("aria-describedby", "close-reason-help close-reason-error");
        } else {
            closeReasonInput.removeAttribute("aria-invalid");
            closeReasonInput.setAttribute("aria-describedby", "close-reason-help");
        }
    }

    // Disables both buttons while the server closes the request.
    function setClosingRequest(isClosing) {
        isClosingRequest = isClosing;
        closeSubmitButton.disabled = isClosing;
        closeBackButton.disabled = isClosing;
        closeSubmitButton.textContent = isClosing ? "Closing…" : "Close Request";
    }

    // A short message at the bottom of the screen. It hides itself after a few seconds unless stayOpen is set.
    function showToast(message, { stayOpen = false } = {}) {
        window.clearTimeout(toastTimer);
        toast.textContent = message;
        toast.classList.add("is-visible");
        if (!stayOpen) {
            toastTimer = window.setTimeout(hideToast, TOAST_DURATION_MS);
        }
    }

    function hideToast() {
        window.clearTimeout(toastTimer);
        toast.classList.remove("is-visible");
    }


    // Filters
    filterForm.addEventListener("submit", (event) => {
        event.preventDefault();
        applyFilters();
    });
    clearFiltersButton.addEventListener("click", clearFilters);
    [startDateInput, endDateInput].forEach((input) => {
        input.addEventListener("input", () => {
            updateDateInputColors();
            // Once the error is showing, check again as the user fixes the dates.
            if (!endDateError.hidden) {
                areDatesValid();
            }
        });
    });

    // Buttons in the window message
    windowClearButton.addEventListener("click", () => {
        clearFilters();
        searchRidInput.focus();
    });
    windowRetryButton.addEventListener("click", loadRequestWindow);

    // Request ID buttons: a click toggles the menu; Arrow Down/Up opens it from the keyboard.
    requestRows.addEventListener("click", (event) => {
        const idButton = event.target.closest(".id-button");
        if (!idButton) {
            return;
        }
        if (idButtonWithOpenMenu === idButton) {
            closeIdMenu(true);
        } else {
            openIdMenu(idButton);
        }
    });
    requestRows.addEventListener("keydown", (event) => {
        const idButton = event.target.closest(".id-button");
        if (!idButton || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) {
            return;
        }
        event.preventDefault();
        openIdMenu(idButton, event.key === "ArrowDown" ? 0 : idMenuItems.length - 1);
    });

    // ID menu options. The menu closes first, then the chosen step runs.
    idMenu.addEventListener("keydown", handleIdMenuKeydown);
    viewDetailsOption.addEventListener("click", () => {
        const idButton = idButtonWithOpenMenu;
        closeIdMenu(false);
        viewDetails(idButton.dataset.rid);
    });
    closeRequestOption.addEventListener("click", () => {
        const idButton = idButtonWithOpenMenu;
        closeIdMenu(false);
        closeRequest(idButton);
    });

    // Clicking anywhere outside the menu and its ID button closes the menu.
    document.addEventListener("mousedown", (event) => {
        if (idButtonWithOpenMenu
            && !idMenu.contains(event.target)
            && !idButtonWithOpenMenu.contains(event.target)) {
            closeIdMenu(false);
        }
    });

    // Scrolling inside the window would leave the menu behind, so close it.
    // Scrolling or resizing the page moves the menu so it stays under its ID.
    requestWindow.addEventListener("scroll", () => closeIdMenu(false));
    window.addEventListener("scroll", positionIdMenu);
    window.addEventListener("resize", positionIdMenu);

    // Close Request dialog
    closeForm.addEventListener("submit", (event) => {
        event.preventDefault();
        submitCloseReason();
    });
    closeReasonInput.addEventListener("input", () => {
        if (!closeReasonError.hidden && closeReasonInput.value.trim() !== "") {
            setCloseReasonError(false);
        }
    });
    closeBackButton.addEventListener("click", () => goBack(closeDialog));
    // Esc can't close the dialog while the request is being closed.
    closeDialog.addEventListener("cancel", (event) => {
        if (isClosingRequest) {
            event.preventDefault();
        }
    });
    // Left without closing (Back, Esc or the dark area): focus returns to the request ID that was chosen.
    closeDialog.addEventListener("close", () => {
        if (!wasRequestClosed) {
            focusIfOnPage(closeTriggerButton);
        }
    });

    // Request Closed dialog: Back reloads the list so the change shows.
    closedBackButton.addEventListener("click", () => goBack(closedDialog));
    closedDialog.addEventListener("close", () => {
        loadRequestWindow();
        requestsHeading.focus();
    });

    // Cannot Close dialog
    cannotCloseBackButton.addEventListener("click", () => goBack(cannotCloseDialog));
    cannotCloseDialog.addEventListener("close", () => focusIfOnPage(closeTriggerButton));

    // Clicking the dark area around any dialog counts as Back (Esc already closes them).
    [closeDialog, closedDialog, cannotCloseDialog].forEach((dialog) => {
        dialog.addEventListener("click", (event) => {
            if (event.target === dialog) {
                goBack(dialog);
            }
        });
    });


    // Opened with a status in the address (from the Home page's status counts): show only that status.
    // Otherwise the filters saved earlier in this tab are used, or the default list if there are none.
    const statusFromAddress = new URLSearchParams(window.location.search).get("status");
    if (Object.values(REQUEST_STATUS).includes(statusFromAddress)) {
        appliedFilters = Object.assign(createEmptyFilters(), { statusFilter: statusFromAddress });
        saveFilters();
    }
    writeFilterInputs(appliedFilters);

    // Load the list once we know who is signed in (signed-out visitors go to the login page).
    session.requireUser().then(loadRequestWindow);
})();
