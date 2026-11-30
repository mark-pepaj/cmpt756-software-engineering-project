/*
 * view-requests.js
 * Runs the View Requests page, opened as view-requests.html, or as
 * view-requests.html?status=Approved to start with one status filtered (used by the Home page).
 *
 * Flow (from the activity, sequence and state diagrams):
 *   Display Window --Filter--> Display Window (matching requests only)
 *   Display Window --View Details--> Request Details page --Back--> Display Window
 *   Display Window --Close Request--> Checking
 *       Checking --Allowed--> Reason Input --Submit--> Closed --Back--> Display Window
 *       Reason Input --Back--> Display Window
 *       Checking --Completed or Declined--> Cannot Close --Back--> Display Window
 *
 * The diagrams' "Submit" step is the button labeled "Close Request" in the Close Request
 * dialog: confirm buttons are usually named after what they do.
 *
 * The main functions are named after the sequence diagram:
 *   viewRequests()       shows the default list (getRequests).
 *   applyFilters()       shows only the matching requests (filterRequests).
 *   viewDetails()        opens the Request Details page.
 *   closeRequest()       checks whether the request can be closed (canCloseRequest).
 *   submitCloseReason()  closes the request with the user's reason ("submit(reason)").
 *
 * Needs: data-request.js, request-service.js and demo-panel.js.
 */

(function (window, document) {
    "use strict";

    const { requestService, REQUEST_STATUS, requestHelpers, dateUtils, demoPanel } = window.idex;

    // The signed-in user. Every request to the server is made for this user.
    const currentUserId = requestService.currentUserId;

    const DETAILS_PAGE_URL = "request-details.html";
    const SAVED_FILTERS_STORAGE_KEY = "idex-view-requests-filters";
    const TOAST_DURATION_MS = 2500;

    // How long the toast takes to fade out. Must match the .toast transition
    // time in common.css. Only used as a backup wait in hideToast().
    const TOAST_FADE_MS = 200;

    // Only mention the "can it be closed?" check if it takes longer than this,
    // so a quick check doesn't flash a message.
    const SLOW_CHECK_DELAY_MS = 400;

    // Space between the ID button and the menu, and between the menu and the screen edge.
    const MENU_OFFSET_PX = 4;
    const SCREEN_MARGIN_PX = 8;

    const CHEVRON_ICON_URL = "../shared/icons/chevron-down-icon.svg";
    const INBOX_ICON_URL = "../shared/icons/inbox-icon.svg";
    const NO_RESULTS_ICON_URL = "../shared/icons/no-results-icon.svg";

    // Which button the message inside the request window shows.
    const WINDOW_ACTION = Object.freeze({
        REQUEST_DATA: "requestData",     // "Request Data" link, when there's nothing to show yet
        CLEAR_FILTERS: "clearFilters",   // "Clear Filters", when the filters match nothing
        RETRY: "retry",                  // "Try Again", when the list couldn't load
    });


    // =====================================================================
    // Page elements, looked up once
    // =====================================================================

    // Filter card
    const filterForm = document.getElementById("filter-form");
    const searchRidInput = document.getElementById("search-rid-input");
    const statusFilterSelect = document.getElementById("status-filter-select");
    const startDateInput = document.getElementById("start-date-input");
    const endDateInput = document.getElementById("end-date-input");
    const endDateError = document.getElementById("end-date-error");
    const applyFiltersButton = document.getElementById("apply-filters-button");
    const clearFiltersButton = document.getElementById("clear-filters-button");

    // Requests card
    const requestsHeading = document.getElementById("requests-heading");
    const resultCount = document.getElementById("result-count");
    const loadAlert = document.getElementById("load-alert");
    const requestWindow = document.getElementById("request-window");
    const requestRows = document.getElementById("request-rows");

    // Message shown inside the window instead of rows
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

    // Close Request dialog
    const closeDialog = document.getElementById("close-dialog");
    const closeForm = document.getElementById("close-form");
    const closeDialogRid = document.getElementById("close-dialog-rid");
    const closeAlert = document.getElementById("close-alert");
    const closeReasonInput = document.getElementById("close-reason-input");
    const closeReasonError = document.getElementById("close-reason-error");
    const closeBackButton = document.getElementById("close-back-button");
    const closeSubmitButton = document.getElementById("close-submit-button");

    // Request Closed and Cannot Close dialogs
    const closedDialog = document.getElementById("closed-dialog");
    const closedDialogMessage = document.getElementById("closed-dialog-message");
    const closedBackButton = document.getElementById("closed-back-button");
    const cannotCloseDialog = document.getElementById("cannot-close-dialog");
    const cannotCloseDialogMessage = document.getElementById("cannot-close-dialog-message");
    const cannotCloseBackButton = document.getElementById("cannot-close-back-button");

    const toast = document.getElementById("toast");


    // =====================================================================
    // Page state
    // =====================================================================

    // The filters used for the list on screen. They only change when
    // Apply Filters, Clear or Clear Filters is pressed, not while the user is typing.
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


    // =====================================================================
    // Small helpers
    // =====================================================================

    // pluralize(1, "request") -> "1 request"; pluralize(3, "request") -> "3 requests"
    function pluralize(count, word) {
        return `${count} ${word}${count === 1 ? "" : "s"}`;
    }

    // Focuses an element only if it is still on the page (the list may have been re-drawn).
    function focusIfOnPage(element) {
        if (element && document.body.contains(element)) {
            element.focus();
        }
    }

    function createEmptyFilters() {
        return { searchRid: "", statusFilter: "", startDate: "", endDate: "" };
    }

    function hasActiveFilters(filters) {
        return Boolean(filters.searchRid || filters.statusFilter || filters.startDate || filters.endDate);
    }


    // =====================================================================
    // Main steps (named after the sequence diagram)
    // =====================================================================

    // The default list: every request that isn't Completed, newest first.
    function viewRequests() {
        appliedFilters = createEmptyFilters();
        loadRequestWindow(appliedFilters);
    }

    // Apply Filters: show only the requests that match the chosen options.
    function applyFilters() {
        if (!areDatesValid()) {
            endDateInput.focus();
            return;
        }
        appliedFilters = readFilterInputs();
        saveFilters();
        loadRequestWindow(appliedFilters);
    }

    // Clear (and Clear Filters): empty the filter boxes, then show the default list.
    function clearFilters() {
        writeFilterInputs(createEmptyFilters());
        setDateError(false);
        viewRequests();
        saveFilters();
    }

    // View More Details: open the Request Details page for one request.
    function viewDetails(rid) {
        window.location.href = `${DETAILS_PAGE_URL}?id=${encodeURIComponent(rid)}`;
    }

    /**
     * Close Request ("Checking" state): ask the server whether the request can be closed,
     * then show the reason box, or the "This Request Cannot Be Closed" message.
     * @param {HTMLButtonElement} idButton  The request ID button the menu was opened from.
     */
    async function closeRequest(idButton) {
        const rid = idButton.dataset.rid;
        closeTriggerButton = idButton;
        idButton.disabled = true;

        // If the check is slow, say so. The message stays up until the check is finished.
        const slowCheckTimer = window.setTimeout(() => {
            showToast(`Checking whether ${rid} can be closed…`, { shouldStayOpen: true });
        }, SLOW_CHECK_DELAY_MS);

        let checkResult = null;
        try {
            checkResult = await requestService.canCloseRequest(currentUserId, rid);
        } catch (error) {
            checkResult = null;
        }

        // Checking is over: remove the "Checking…" message completely before showing the answer.
        window.clearTimeout(slowCheckTimer);
        await hideToast();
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

    // Close Request button in the dialog ("Submit" in the diagrams):
    // the reason is required, then the request is closed.
    function submitCloseReason(reason) {
        if (isClosingRequest) {
            return;
        }
        if (reason === "") {
            setCloseReasonError(true);
            closeReasonInput.focus();
            return;
        }

        closeAlert.hidden = true;
        setClosingRequest(true);

        requestService.closeRequest(currentUserId, requestToClose, reason)
            .then((closedRequest) => {
                // "Closed" state: swap the reason box for the confirmation message.
                wasRequestClosed = true;
                closeDialog.close();
                showMessage(
                    closedDialog,
                    closedDialogMessage,
                    `${closedRequest.rid} was closed successfully. Its status is now Completed.`
                );
            })
            .catch(() => {
                closeAlert.hidden = false;
                closeAlert.focus();
            })
            .finally(() => setClosingRequest(false));
    }

    // Back: closes the given dialog and returns to the request window.
    // Ignored while the server is still closing the request.
    function goBack(dialog) {
        if (dialog === closeDialog && isClosingRequest) {
            return;
        }
        dialog.close();
    }

    // Opens a message dialog (Request Closed or Cannot Close) with the given text.
    function showMessage(dialog, messageElement, message) {
        messageElement.textContent = message;
        dialog.showModal();
    }


    // =====================================================================
    // Loading and drawing the request window
    // =====================================================================

    // Asks the server for the requests that match "filters", then draws them.
    function loadRequestWindow(filters) {
        const loadNumber = ++latestLoadNumber;
        const filtersForThisLoad = Object.assign({}, filters);

        closeIdMenu(false);
        loadAlert.hidden = true;
        resultCount.textContent = "";
        showWindowMessage({ text: "Loading your requests…" });
        setLoading(true);

        // No filters -> getRequests (the default list); otherwise filterRequests.
        const serverCall = hasActiveFilters(filtersForThisLoad)
            ? requestService.filterRequests(currentUserId, filtersForThisLoad)
            : requestService.getRequests(currentUserId);

        serverCall
            .then((result) => {
                if (loadNumber === latestLoadNumber) {
                    renderRequests(result, filtersForThisLoad);
                }
            })
            .catch(() => {
                if (loadNumber === latestLoadNumber) {
                    renderLoadFailed();
                }
            })
            .finally(() => {
                if (loadNumber === latestLoadNumber) {
                    setLoading(false);
                }
            });
    }

    // Draws the rows, or the right message when there are none.
    function renderRequests({ requests, totalCount }, filters) {
        const isFiltered = hasActiveFilters(filters);

        if (requests.length === 0) {
            renderEmptyWindow(isFiltered, totalCount);
            return;
        }

        const countText = isFiltered
            ? `Showing ${requests.length} of ${pluralize(totalCount, "request")}`
            : `Showing ${pluralize(requests.length, "request")}`;
        resultCount.textContent = `${countText} · Newest first`;

        const rows = document.createDocumentFragment();
        requests.forEach((request) => rows.appendChild(buildRequestRow(request)));

        windowMessage.hidden = true;
        requestRows.textContent = "";
        requestRows.appendChild(rows);
        requestWindow.scrollTop = 0;
    }

    // When there are no rows to show. "No Requests Found" and "No Requests Were Made" come from
    // the use cases; "No Active Requests" covers a user whose requests are all Completed.
    function renderEmptyWindow(isFiltered, totalCount) {
        resultCount.textContent = isFiltered
            ? `Showing 0 of ${pluralize(totalCount, "request")}`
            : "Showing 0 requests";

        if (isFiltered) {
            showWindowMessage({
                icon: NO_RESULTS_ICON_URL,
                title: "No Requests Found",
                text: "No requests match these filters. Try a different request ID, status or date range.",
                action: WINDOW_ACTION.CLEAR_FILTERS,
            });
        } else if (totalCount === 0) {
            showWindowMessage({
                icon: INBOX_ICON_URL,
                title: "No Requests Were Made",
                text: "When you submit a data request, it will show up here so you can track it.",
                action: WINDOW_ACTION.REQUEST_DATA,
            });
        } else {
            showWindowMessage({
                icon: INBOX_ICON_URL,
                title: "No Active Requests",
                text: "All of your requests are completed. Choose Completed under Status to see them.",
                action: WINDOW_ACTION.REQUEST_DATA,
            });
        }
    }

    function renderLoadFailed() {
        loadAlert.hidden = false;
        resultCount.textContent = "";
        showWindowMessage({
            text: "Your requests will appear here once they load.",
            action: WINDOW_ACTION.RETRY,
        });
    }

    /**
     * Shows a message inside the window instead of rows.
     * @param {Object} options
     * @param {string} [options.icon]    Icon file to show above the title.
     * @param {string} [options.title]
     * @param {string} [options.text]
     * @param {string} [options.action]  One of WINDOW_ACTION: which button to show (none when left out).
     */
    function showWindowMessage({ icon, title, text, action }) {
        requestRows.textContent = "";
        windowMessage.hidden = false;

        windowMessageIcon.hidden = !icon;
        if (icon) {
            windowMessageIcon.src = icon;
        }
        windowMessageTitle.hidden = !title;
        windowMessageTitle.textContent = title || "";
        windowMessageText.textContent = text || "";

        windowRequestDataLink.hidden = action !== WINDOW_ACTION.REQUEST_DATA;
        windowClearButton.hidden = action !== WINDOW_ACTION.CLEAR_FILTERS;
        windowRetryButton.hidden = action !== WINDOW_ACTION.RETRY;
    }

    // One table row: ID button, date submitted and status badge.
    function buildRequestRow(request) {
        const row = document.createElement("tr");

        // Request ID button that opens the ID menu.
        const idCell = document.createElement("td");
        idCell.className = "request-table__id-column";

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
        idCell.appendChild(idButton);

        // Date submitted.
        const dateCell = document.createElement("td");
        dateCell.className = "request-table__date-column";
        const time = document.createElement("time");
        time.dateTime = request.date;
        time.textContent = dateUtils.formatDate(request.date);
        dateCell.appendChild(time);

        // Status badge.
        const statusCell = document.createElement("td");
        statusCell.className = "request-table__status-column";
        const badge = document.createElement("span");
        badge.className = requestHelpers.getBadgeClassName(request.status);
        badge.textContent = request.status;
        statusCell.appendChild(badge);

        row.append(idCell, dateCell, statusCell);
        return row;
    }

    // Disables Apply Filters while the list loads, and tells screen readers the window is busy.
    function setLoading(isLoading) {
        requestWindow.setAttribute("aria-busy", String(isLoading));
        applyFiltersButton.disabled = isLoading;
        applyFiltersButton.textContent = isLoading ? "Loading…" : "Apply Filters";
    }


    // =====================================================================
    // Filters
    // =====================================================================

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

    // Filters are remembered for this browser tab only.
    function readSavedFilters() {
        try {
            const savedFilters = JSON.parse(window.sessionStorage.getItem(SAVED_FILTERS_STORAGE_KEY));
            return Object.assign(createEmptyFilters(), savedFilters);
        } catch (error) {
            return createEmptyFilters();
        }
    }

    function saveFilters() {
        try {
            window.sessionStorage.setItem(SAVED_FILTERS_STORAGE_KEY, JSON.stringify(appliedFilters));
        } catch (error) {
            // Not critical: the list just opens unfiltered next time.
        }
    }

    // Empty date boxes show their "mm/dd/yyyy" hint in grey (see .date-input in the CSS).
    function updateDateInputColors() {
        [startDateInput, endDateInput].forEach((input) => {
            input.classList.toggle("has-value", input.value !== "");
        });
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


    // =====================================================================
    // ID menu: opens under a request ID with "View More Details" and "Close Request"
    // =====================================================================

    // Opens the menu under "idButton" and focuses one of its options (0 = first).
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

        const row = idButton.closest("tr");
        if (row) {
            row.classList.remove("is-menu-open");
        }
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
        const menuHeight = idMenu.offsetHeight;
        const menuWidth = idMenu.offsetWidth;

        let top = buttonBox.bottom + MENU_OFFSET_PX;
        if (top + menuHeight > window.innerHeight - SCREEN_MARGIN_PX) {
            top = Math.max(SCREEN_MARGIN_PX, buttonBox.top - menuHeight - MENU_OFFSET_PX);
        }
        const left = Math.min(
            Math.max(SCREEN_MARGIN_PX, buttonBox.left),
            window.innerWidth - menuWidth - SCREEN_MARGIN_PX
        );

        idMenu.style.top = `${top}px`;
        idMenu.style.left = `${left}px`;
    }

    // Arrow keys move between options; Home/End jump to the first/last; Esc or Tab closes.
    function handleIdMenuKeydown(event) {
        const currentIndex = idMenuItems.indexOf(document.activeElement);
        const lastIndex = idMenuItems.length - 1;
        let nextIndex = null;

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


    // =====================================================================
    // Close Request dialog helpers
    // =====================================================================

    // "Reason Input" state: an empty reason box for this request.
    function openCloseDialog(rid) {
        requestToClose = rid;
        wasRequestClosed = false;
        closeDialogRid.textContent = rid;
        closeReasonInput.value = "";
        closeAlert.hidden = true;
        setCloseReasonError(false);
        setClosingRequest(false);
        closeDialog.showModal();
        closeReasonInput.focus();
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


    // =====================================================================
    // Toast (short message at the bottom of the screen)
    // =====================================================================

    /**
     * Shows a short message at the bottom of the screen.
     * @param {string} message
     * @param {Object} [options]
     * @param {boolean} [options.shouldStayOpen]  Keep it up until hideToast() is called,
     *                                       instead of hiding it after a few seconds.
     */
    function showToast(message, { shouldStayOpen = false } = {}) {
        window.clearTimeout(toastTimer);
        toast.textContent = message;
        toast.classList.add("is-visible");
        if (!shouldStayOpen) {
            toastTimer = window.setTimeout(hideToast, TOAST_DURATION_MS);
        }
    }

    // Hides the toast. The returned Promise resolves once it has fully faded out,
    // so the next thing can be shown without the toast still on screen.
    function hideToast() {
        window.clearTimeout(toastTimer);
        if (!toast.classList.contains("is-visible")) {
            return Promise.resolve();
        }
        toast.classList.remove("is-visible");

        return new Promise((resolve) => {
            const finish = () => {
                toast.removeEventListener("transitionend", handleFadeEnd);
                window.clearTimeout(backupTimer);
                resolve();
            };
            // The browser fires "transitionend" when the fade-out is done.
            const handleFadeEnd = (event) => {
                if (event.propertyName === "opacity") {
                    finish();
                }
            };
            // Backup in case the event never fires (for example, in a background tab).
            const backupTimer = window.setTimeout(finish, TOAST_FADE_MS + 100);
            toast.addEventListener("transitionend", handleFadeEnd);
        });
    }


    // =====================================================================
    // Event listeners
    // =====================================================================

    // Filters
    filterForm.addEventListener("submit", (event) => {
        event.preventDefault();
        applyFilters();
    });
    clearFiltersButton.addEventListener("click", clearFilters);
    [startDateInput, endDateInput].forEach((input) => {
        input.addEventListener("input", () => {
            updateDateInputColors();
            // Once the error is showing, re-check as the user fixes the dates.
            if (!endDateError.hidden) {
                areDatesValid();
            }
        });
    });

    // Buttons inside the window message
    windowClearButton.addEventListener("click", () => {
        clearFilters();
        searchRidInput.focus();
    });
    windowRetryButton.addEventListener("click", () => loadRequestWindow(appliedFilters));

    // Request ID buttons: click toggles the menu; Arrow Down/Up opens it from the keyboard.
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
        if (idButton) {
            viewDetails(idButton.dataset.rid);
        }
    });
    closeRequestOption.addEventListener("click", () => {
        const idButton = idButtonWithOpenMenu;
        closeIdMenu(false);
        if (idButton) {
            closeRequest(idButton);
        }
    });

    // Clicking anywhere outside the menu and its ID button closes the menu.
    document.addEventListener("mousedown", (event) => {
        if (!idButtonWithOpenMenu) {
            return;
        }
        const isClickInside = idMenu.contains(event.target) || idButtonWithOpenMenu.contains(event.target);
        if (!isClickInside) {
            closeIdMenu(false);
        }
    });

    // Scrolling inside the window would leave the menu behind, so close it.
    // Scrolling or resizing the page just moves the menu so it stays under its ID.
    requestWindow.addEventListener("scroll", () => closeIdMenu(false));
    window.addEventListener("scroll", positionIdMenu);
    window.addEventListener("resize", positionIdMenu);

    // Close Request dialog
    closeForm.addEventListener("submit", (event) => {
        event.preventDefault();
        submitCloseReason(closeReasonInput.value.trim());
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
        loadRequestWindow(appliedFilters);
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


    // =====================================================================
    // Start the page
    // =====================================================================

    // Opened with a status in the address (for example view-requests.html?status=Approved,
    // from the Home page's status counts): show only that status.
    // Otherwise, filters chosen earlier in this tab are kept, so Back from Request Details
    // returns to the same list; if there are none, the default list is shown.
    const statusFromAddress = new URLSearchParams(window.location.search).get("status");
    if (Object.values(REQUEST_STATUS).includes(statusFromAddress)) {
        appliedFilters = Object.assign(createEmptyFilters(), { statusFilter: statusFromAddress });
        saveFilters();
    }
    writeFilterInputs(appliedFilters);
    if (hasActiveFilters(appliedFilters)) {
        loadRequestWindow(appliedFilters);
    } else {
        viewRequests();
    }

    demoPanel.init({
        onSettingChange: () => loadRequestWindow(appliedFilters),
        onReset: () => {
            loadRequestWindow(appliedFilters);
            showToast("Demo data reset.");
        },
    });
})(window, document);
