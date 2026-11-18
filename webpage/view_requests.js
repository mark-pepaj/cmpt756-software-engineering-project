// IDeX - View Requests (My Requests) page.
// Frontend only: data comes from mock_requests.js (window.IdexMock) until the backend exists.

(function () {
    "use strict";

    const Mock = window.IdexMock;
    const UID = Mock.UID;
    const FILTERS_KEY = "idex-view-filters";
    const DETAILS_URL = "request_details.html";

    // ---- Elements ----

    const filterForm = document.getElementById("filter-form");
    const searchInput = document.getElementById("filter-id");
    const statusSelect = document.getElementById("filter-status");
    const fromInput = document.getElementById("filter-from");
    const toInput = document.getElementById("filter-to");
    const toError = document.getElementById("filter-to-error");
    const applyButton = document.getElementById("apply-button");
    const clearButton = document.getElementById("clear-button");

    const requestsHeading = document.getElementById("requests-heading");
    const resultCount = document.getElementById("result-count");
    const loadAlert = document.getElementById("load-alert");
    const requestWindow = document.getElementById("request-window");
    const rowsBody = document.getElementById("request-rows");

    const windowState = document.getElementById("window-state");
    const stateIcon = document.getElementById("state-icon");
    const stateTitle = document.getElementById("state-title");
    const stateMessage = document.getElementById("state-message");
    const stateRequestData = document.getElementById("state-request-data");
    const stateClear = document.getElementById("state-clear");
    const stateRetry = document.getElementById("state-retry");

    const menu = document.getElementById("id-menu");
    const menuItems = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    const menuDetails = document.getElementById("menu-details");
    const menuClose = document.getElementById("menu-close");

    const closeDialog = document.getElementById("close-dialog");
    const closeForm = document.getElementById("close-form");
    const closeRid = document.getElementById("close-rid");
    const closeAlert = document.getElementById("close-alert");
    const closeReason = document.getElementById("close-reason");
    const closeReasonError = document.getElementById("close-reason-error");
    const keepButton = document.getElementById("keep-button");
    const confirmCloseButton = document.getElementById("confirm-close-button");

    const closedDialog = document.getElementById("closed-dialog");
    const closedMessage = document.getElementById("closed-message");
    const closedBackButton = document.getElementById("closed-back-button");

    const cannotCloseDialog = document.getElementById("cannot-close-dialog");
    const cannotCloseMessage = document.getElementById("cannot-close-message");
    const cannotCloseBackButton = document.getElementById("cannot-close-back-button");

    const toast = document.getElementById("toast");

    requestsHeading.tabIndex = -1;

    // ---- State ----

    let appliedFilters = readSavedFilters();
    let loadToken = 0;          // ignores responses from older loads
    let menuButton = null;      // the ID button whose menu is open
    let actionButton = null;    // the ID button that started a close; focus returns here
    let closingRid = null;
    let submittingClose = false;

    // ---- Small helpers ----

    function plural(n, word) {
        return n + " " + word + (n === 1 ? "" : "s");
    }

    let toastTimer;
    function showToast(message) {
        toast.textContent = message;
        toast.classList.add("is-visible");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2500);
    }

    function focusIfPresent(el) {
        if (el && document.body.contains(el)) {
            el.focus();
            return true;
        }
        return false;
    }

    // ---- Filters ----

    function emptyFilters() {
        return { searchRID: "", statusFilter: "", startDate: "", endDate: "" };
    }

    // Filters are remembered for this tab so Back to My Requests returns to the same list.
    function readSavedFilters() {
        try {
            const saved = JSON.parse(window.sessionStorage.getItem(FILTERS_KEY));
            return Object.assign(emptyFilters(), saved || {});
        } catch (err) {
            return emptyFilters();
        }
    }

    function saveFilters() {
        try {
            window.sessionStorage.setItem(FILTERS_KEY, JSON.stringify(appliedFilters));
        } catch (err) {
            // Not critical: the list just opens unfiltered next time.
        }
    }

    function readFilterInputs() {
        return {
            searchRID: searchInput.value.trim(),
            statusFilter: statusSelect.value,
            startDate: fromInput.value,
            endDate: toInput.value,
        };
    }

    function writeFilterInputs(filters) {
        searchInput.value = filters.searchRID;
        statusSelect.value = filters.statusFilter;
        fromInput.value = filters.startDate;
        toInput.value = filters.endDate;
        syncDateStyles();
    }

    function hasActiveFilters(filters) {
        return Boolean(filters.searchRID || filters.statusFilter || filters.startDate || filters.endDate);
    }

    function syncDateStyles() {
        [fromInput, toInput].forEach((input) => input.classList.toggle("has-value", Boolean(input.value)));
    }

    function setDateError(show) {
        toError.hidden = !show;
        toInput.classList.toggle("is-invalid", show);
        if (show) toInput.setAttribute("aria-invalid", "true");
        else toInput.removeAttribute("aria-invalid");
    }

    function datesAreValid() {
        const ok = !(fromInput.value && toInput.value && toInput.value < fromInput.value);
        setDateError(!ok);
        return ok;
    }

    [fromInput, toInput].forEach((input) => {
        input.addEventListener("input", () => {
            syncDateStyles();
            if (!toError.hidden) datesAreValid();
        });
    });

    filterForm.addEventListener("submit", (event) => {
        event.preventDefault();
        if (!datesAreValid()) {
            toInput.focus();
            return;
        }
        appliedFilters = readFilterInputs();
        saveFilters();
        loadRequests();
    });

    function clearFilters() {
        appliedFilters = emptyFilters();
        writeFilterInputs(appliedFilters);
        setDateError(false);
        saveFilters();
        loadRequests();
    }

    clearButton.addEventListener("click", clearFilters);

    stateClear.addEventListener("click", () => {
        clearFilters();
        searchInput.focus();
    });

    // ---- Loading and rendering the list ----

    function showWindowState(options) {
        rowsBody.textContent = "";
        windowState.hidden = false;
        stateIcon.hidden = !options.icon;
        if (options.icon) stateIcon.src = options.icon;
        stateTitle.hidden = !options.title;
        stateTitle.textContent = options.title || "";
        stateMessage.textContent = options.message || "";
        stateRequestData.hidden = options.action !== "request";
        stateClear.hidden = options.action !== "clear";
        stateRetry.hidden = options.action !== "retry";
    }

    function setLoading(isLoading) {
        requestWindow.setAttribute("aria-busy", String(isLoading));
        applyButton.disabled = isLoading;
        applyButton.textContent = isLoading ? "Loading…" : "Apply Filters";
    }

    function loadRequests() {
        const token = ++loadToken;
        closeMenu(false);
        loadAlert.hidden = true;
        resultCount.textContent = "";
        showWindowState({ message: "Loading your requests…" });
        setLoading(true);

        const filters = Object.assign({}, appliedFilters);
        Mock.filterRequests(UID, filters)
            .then((result) => {
                if (token !== loadToken) return;
                renderRequests(result, filters);
            })
            .catch(() => {
                if (token !== loadToken) return;
                renderLoadFailed();
            })
            .finally(() => {
                if (token === loadToken) setLoading(false);
            });
    }

    function renderLoadFailed() {
        loadAlert.hidden = false;
        resultCount.textContent = "";
        showWindowState({
            message: "Nothing has changed with your requests. They’ll appear here once the page loads.",
            action: "retry",
        });
    }

    function renderRequests(result, filters) {
        const requests = result.requests;
        const filtered = hasActiveFilters(filters);

        if (requests.length === 0) {
            resultCount.textContent = filtered ? "Showing 0 of " + plural(result.total, "request") : "Showing 0 requests";
            if (filtered) {
                showWindowState({
                    icon: "assets/no-results-icon.svg",
                    title: "No Requests Found",
                    message: "No requests match these filters. Try a different request ID, status or date range.",
                    action: "clear",
                });
            } else if (result.total === 0) {
                showWindowState({
                    icon: "assets/inbox-icon.svg",
                    title: "No Requests Were Made",
                    message: "When you submit a data request, it will show up here so you can track it.",
                    action: "request",
                });
            } else {
                // Every request is Completed, and Completed requests are hidden by default.
                showWindowState({
                    icon: "assets/inbox-icon.svg",
                    title: "No Active Requests",
                    message: "All of your requests are completed. Choose Completed under Status to see them.",
                    action: "request",
                });
            }
            return;
        }

        resultCount.textContent = (filtered
            ? "Showing " + requests.length + " of " + plural(result.total, "request")
            : "Showing " + plural(requests.length, "request")) + " · Newest first";

        windowState.hidden = true;
        rowsBody.textContent = "";
        const fragment = document.createDocumentFragment();
        requests.forEach((request) => fragment.appendChild(buildRow(request)));
        rowsBody.appendChild(fragment);
        requestWindow.scrollTop = 0;
    }

    function buildRow(request) {
        const row = document.createElement("tr");

        const idCell = document.createElement("td");
        idCell.className = "col-id";
        const idButton = document.createElement("button");
        idButton.type = "button";
        idButton.className = "id-button";
        idButton.dataset.rid = request.rid;
        idButton.setAttribute("aria-haspopup", "menu");
        idButton.setAttribute("aria-expanded", "false");
        idButton.setAttribute("aria-controls", "id-menu");
        idButton.setAttribute("aria-label", request.rid + " options");
        idButton.appendChild(document.createTextNode(request.rid));
        const chevron = document.createElement("img");
        chevron.src = "assets/chevron-down-icon.svg";
        chevron.alt = "";
        chevron.width = 16;
        chevron.height = 16;
        idButton.appendChild(chevron);
        idCell.appendChild(idButton);

        const dateCell = document.createElement("td");
        dateCell.className = "col-date";
        const time = document.createElement("time");
        time.dateTime = request.date;
        time.textContent = Mock.formatDate(request.date);
        dateCell.appendChild(time);

        const statusCell = document.createElement("td");
        statusCell.className = "col-status";
        const badge = document.createElement("span");
        badge.className = "badge badge--" + request.status.toLowerCase();
        badge.textContent = request.status;
        statusCell.appendChild(badge);

        row.append(idCell, dateCell, statusCell);
        return row;
    }

    // ---- ID menu ----

    function positionMenu(button) {
        const rect = button.getBoundingClientRect();
        const menuHeight = menu.offsetHeight;
        const menuWidth = menu.offsetWidth;
        let top = rect.bottom + 4;
        if (top + menuHeight > window.innerHeight - 8) top = Math.max(8, rect.top - menuHeight - 4);
        const left = Math.min(Math.max(8, rect.left), window.innerWidth - menuWidth - 8);
        menu.style.top = top + "px";
        menu.style.left = left + "px";
    }

    function openMenu(button, focusIndex) {
        closeMenu(false);
        menuButton = button;
        button.setAttribute("aria-expanded", "true");
        button.closest("tr").classList.add("is-menu-open");
        menu.hidden = false;
        positionMenu(button);
        menuItems[focusIndex || 0].focus();
    }

    function closeMenu(returnFocus) {
        if (!menuButton) return;
        const button = menuButton;
        menuButton = null;
        menu.hidden = true;
        button.setAttribute("aria-expanded", "false");
        const row = button.closest("tr");
        if (row) row.classList.remove("is-menu-open");
        if (returnFocus) focusIfPresent(button);
    }

    rowsBody.addEventListener("click", (event) => {
        const button = event.target.closest(".id-button");
        if (!button) return;
        if (menuButton === button) closeMenu(true);
        else openMenu(button, 0);
    });

    rowsBody.addEventListener("keydown", (event) => {
        const button = event.target.closest(".id-button");
        if (!button) return;
        if (event.key === "ArrowDown") {
            event.preventDefault();
            openMenu(button, 0);
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            openMenu(button, menuItems.length - 1);
        }
    });

    menu.addEventListener("keydown", (event) => {
        const index = menuItems.indexOf(document.activeElement);
        if (event.key === "ArrowDown") {
            event.preventDefault();
            menuItems[(index + 1) % menuItems.length].focus();
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            menuItems[(index - 1 + menuItems.length) % menuItems.length].focus();
        } else if (event.key === "Home") {
            event.preventDefault();
            menuItems[0].focus();
        } else if (event.key === "End") {
            event.preventDefault();
            menuItems[menuItems.length - 1].focus();
        } else if (event.key === "Escape" || event.key === "Tab") {
            event.preventDefault();
            closeMenu(true);
        }
    });

    // Clicking anywhere else or scrolling the request window closes the menu.
    // Page scrolls and resizes (e.g. a phone's address bar hiding) just move it to stay under its ID.
    document.addEventListener("mousedown", (event) => {
        if (!menuButton) return;
        if (menu.contains(event.target) || menuButton.contains(event.target)) return;
        closeMenu(false);
    });
    requestWindow.addEventListener("scroll", () => closeMenu(false));
    window.addEventListener("scroll", () => {
        if (menuButton) positionMenu(menuButton);
    });
    window.addEventListener("resize", () => {
        if (menuButton) positionMenu(menuButton);
    });

    menuDetails.addEventListener("click", () => {
        const rid = menuButton && menuButton.dataset.rid;
        closeMenu(false);
        if (rid) window.location.href = DETAILS_URL + "?id=" + encodeURIComponent(rid);
    });

    menuClose.addEventListener("click", () => {
        const button = menuButton;
        closeMenu(false);
        if (button) checkCanClose(button);
    });

    // ---- Close Request: check, then the right dialog ----

    function checkCanClose(button) {
        const rid = button.dataset.rid;
        actionButton = button;
        button.disabled = true;
        // Only mention the check if it's slow, so a quick check doesn't flash a message.
        const slowTimer = setTimeout(() => showToast("Checking whether " + rid + " can be closed…"), 400);

        Mock.canCloseRequest(UID, rid)
            .then((result) => {
                if (result.allowed) openCloseDialog(rid);
                else openCannotClose(rid, result.status);
            })
            .catch(() => {
                showToast("We couldn’t check " + rid + ". Try again.");
                focusIfPresent(button);
            })
            .finally(() => {
                clearTimeout(slowTimer);
                button.disabled = false;
            });
    }

    function openCannotClose(rid, status) {
        const why = status === "Declined"
            ? rid + " was declined, so there’s nothing to close."
            : rid + " is already completed, so there’s nothing to close.";
        cannotCloseMessage.textContent = why + " You can only close requests that are Submitted or Approved.";
        cannotCloseDialog.showModal();
        cannotCloseBackButton.focus();
    }

    cannotCloseBackButton.addEventListener("click", () => cannotCloseDialog.close());
    cannotCloseDialog.addEventListener("close", () => focusIfPresent(actionButton));

    // ---- Close Request dialog ----

    function setReasonError(show) {
        closeReasonError.hidden = !show;
        closeReason.classList.toggle("is-invalid", show);
        if (show) {
            closeReason.setAttribute("aria-invalid", "true");
            closeReason.setAttribute("aria-describedby", "close-reason-help close-reason-error");
        } else {
            closeReason.removeAttribute("aria-invalid");
            closeReason.setAttribute("aria-describedby", "close-reason-help");
        }
    }

    function setClosing(isClosing) {
        submittingClose = isClosing;
        confirmCloseButton.disabled = isClosing;
        keepButton.disabled = isClosing;
        confirmCloseButton.textContent = isClosing ? "Closing…" : "Close Request";
    }

    function openCloseDialog(rid) {
        closingRid = rid;
        closeRid.textContent = rid;
        closeReason.value = "";
        closeAlert.hidden = true;
        setReasonError(false);
        setClosing(false);
        closeDialog.showModal();
        closeReason.focus();
    }

    closeReason.addEventListener("input", () => {
        if (!closeReasonError.hidden && closeReason.value.trim()) setReasonError(false);
    });

    closeForm.addEventListener("submit", (event) => {
        event.preventDefault();
        if (submittingClose) return;

        const reason = closeReason.value.trim();
        if (!reason) {
            setReasonError(true);
            closeReason.focus();
            return;
        }

        closeAlert.hidden = true;
        setClosing(true);
        Mock.closeRequest(UID, closingRid, reason)
            .then((closed) => {
                setClosing(false);
                closeDialog.dataset.closedOk = "true";
                closeDialog.close();
                closedMessage.textContent = closed.rid + " is now Completed. It no longer shows in your active requests.";
                closedDialog.showModal();
                closedBackButton.focus();
            })
            .catch(() => {
                setClosing(false);
                closeAlert.hidden = false;
                closeAlert.focus();
            });
    });

    keepButton.addEventListener("click", () => closeDialog.close());

    // Esc can't dismiss the dialog while the request is being closed.
    closeDialog.addEventListener("cancel", (event) => {
        if (submittingClose) event.preventDefault();
    });

    closeDialog.addEventListener("close", () => {
        if (closeDialog.dataset.closedOk === "true") {
            delete closeDialog.dataset.closedOk;
            return;
        }
        focusIfPresent(actionButton);
    });

    // After closing, reload the list; the closed row drops out of the default view.
    closedBackButton.addEventListener("click", () => closedDialog.close());
    closedDialog.addEventListener("close", () => {
        loadRequests();
        requestsHeading.focus();
    });

    // Clicking the scrim counts as Keep Request / Back (Esc is handled by <dialog> itself).
    [closeDialog, closedDialog, cannotCloseDialog].forEach((dialog) => {
        dialog.addEventListener("click", (event) => {
            if (event.target === dialog && !submittingClose) dialog.close();
        });
    });

    // ---- Try again ----

    stateRetry.addEventListener("click", loadRequests);

    // ---- Demo panel (delete with the panel once the backend exists) ----

    const demoEmpty = document.getElementById("demo-empty");
    const demoFail = document.getElementById("demo-fail");
    const demoSlow = document.getElementById("demo-slow");
    const demoReset = document.getElementById("demo-reset");

    const demo = Mock.getDemo();
    demoEmpty.checked = demo.empty;
    demoFail.checked = demo.fail;
    demoSlow.checked = demo.slow;

    demoEmpty.addEventListener("change", () => {
        Mock.setDemo({ empty: demoEmpty.checked });
        loadRequests();
    });
    demoFail.addEventListener("change", () => {
        Mock.setDemo({ fail: demoFail.checked });
        loadRequests();
    });
    demoSlow.addEventListener("change", () => Mock.setDemo({ slow: demoSlow.checked }));
    demoReset.addEventListener("click", () => {
        Mock.resetDemoData();
        loadRequests();
        showToast("Demo data reset.");
    });

    // ---- Start ----

    writeFilterInputs(appliedFilters);
    loadRequests();
})();
