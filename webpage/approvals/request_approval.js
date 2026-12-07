(function (window, document) {
    "use strict";

    const { requestService, accessService, REQUEST_STATUS, dateUtils, requestHelpers, session } = window.idex;
    const byId = (id) => document.getElementById(id); // finds a page element by its id.

    const form = byId("review-form");
    const list = byId("request-list");
    const listMessage = byId("list-message");
    const retryList = byId("retry-list");
    const selectionMessage = byId("selection-message");
    const retryDetails = byId("retry-details");
    const statusFilter = byId("status-filter");
    const decision = byId("decision");
    const explanation = byId("review-notes");
    const datasetSelect = byId("approved-dataset");
    const fieldChoices = byId("field-choices");
    const durationAmount = byId("approved-duration");
    const durationUnit = byId("duration-unit");
    const feedback = byId("review-feedback");
    const submit = byId("submit-decision");
    const openRevoke = byId("open-revoke");
    const revokeConfirmation = byId("revoke-confirmation");
    const revokeReason = byId("revoke-reason");

    let requests = [];
    let selectedId;
    let selectedRequest;
    let catalog = [];
    let saving = false;
    let detailLoad = 0;
    let scopeLoad = 0;

    function showFeedback(message, error = false) { // updates the message shown below the review form.
        feedback.textContent = message;
        feedback.dataset.error = error;
    }

    function renderList() { // shows the incoming requests that match the selected status.
        list.replaceChildren();
        const visible = requests.filter((row) => !statusFilter.value || row.status === statusFilter.value);
        listMessage.textContent = visible.length ? "" : "No requests match this status.";
        listMessage.hidden = visible.length > 0;

        visible.forEach((request) => {
            const button = document.createElement("button");
            button.className = "request-item";
            button.type = "button";
            button.disabled = saving;
            button.dataset.rid = request.rid;

            const selected = request.rid === selectedId;
            button.classList.toggle("selected", selected);
            button.setAttribute("aria-pressed", String(selected));

            const content = [
                ["request-title", request.rid],
                ["request-excerpt", request.data],
                ["", `Submitted ${dateUtils.formatDate(request.date)}`],
                [requestHelpers.getBadgeClassName(request.status), request.status],
            ];
            content.forEach(([className, label]) => {
                const item = document.createElement("span");
                item.className = className;
                item.textContent = label;
                button.append(item);
            });

            list.append(button);
        });
    }

    async function loadList() { // loads the inbox and shows a retry button if it fails.
        statusFilter.disabled = true;
        retryList.hidden = true;
        list.setAttribute("aria-busy", "true");
        list.replaceChildren();
        listMessage.hidden = false;
        listMessage.textContent = "Loading requests…";
        try {
            requests = await requestService.viewIncomingRequests();
            renderList();
            statusFilter.disabled = false;
        } catch (error) {
            listMessage.textContent = error.message === "Simulated server failure"
                ? "The request inbox could not load. Try again."
                : error.message;
            retryList.hidden = false;
        } finally {
            list.removeAttribute("aria-busy");
        }
    }

    function setSelectedButton(rid) { // marks the request currently open in the review panel.
        list.querySelectorAll("button").forEach((button) => {
            const selected = button.dataset.rid === rid;
            button.classList.toggle("selected", selected);
            button.setAttribute("aria-pressed", String(selected));
        });
    }

    function appendDecisionFact(label, value, wide = false) { // adds one label and value to the recorded decision.
        const row = document.createElement("div");
        row.classList.toggle("wide", wide);
        const term = document.createElement("dt");
        const description = document.createElement("dd");
        term.textContent = label;
        description.textContent = value;
        row.append(term, description);
        byId("decision-facts").append(row);
    }

    function displayDecision(request) { // shows the saved decision and the access it granted.
        byId("decision-facts").replaceChildren();
        const saved = request.decision;
        const grant = request.accessGrant;
        if (saved || (request.status === REQUEST_STATUS.APPROVED && request.approver)) {
            const { firstName, lastName, department } = request.approver ?? {};
            const name = [firstName, lastName].filter(Boolean).join(" ") || saved?.approverId;
            appendDecisionFact("Recorded by", [name, department].filter(Boolean).join(", "));
            if (saved?.date) appendDecisionFact("Decision date", new Date(saved.date).toLocaleString());
        }
        if (grant) {
            appendDecisionFact("Dataset", grant.scope.dataset);
            appendDecisionFact("Permitted fields", grant.scope.fields.join(", "));
            if (grant.scope.startMonth) {
                appendDecisionFact("Data month range", `${grant.scope.startMonth} through ${grant.scope.endMonth}`);
            }
            appendDecisionFact("Granted duration", requestHelpers.formatDuration(grant.duration));
            appendDecisionFact("Access ends", new Date(grant.expiresAt).toLocaleString());
        } else if (request.accessEndDate) {
            appendDecisionFact("Access ends", dateUtils.formatDate(request.accessEndDate));
        }
        const reason = saved?.explanation || request.declineReason;
        if (reason) {
            appendDecisionFact("Explanation", reason, true);
        }
        if (request.closeReason) {
            appendDecisionFact("Close reason", request.closeReason, true);
        }
        byId("decision-summary").hidden = !byId("decision-facts").childElementCount;
    }

    function renderDetails(request) { // fills in the selected request and shows the controls for its status.
        form.reset();
        scopeLoad += 1;
        selectedRequest = request;
        catalog = [];
        datasetSelect.replaceChildren();
        fieldChoices.replaceChildren();
        byId("request-title").textContent = request.rid;
        byId("request-date").textContent = `Submitted ${dateUtils.formatDate(request.date)}`;
        const status = byId("request-status");
        status.className = requestHelpers.getBadgeClassName(request.status);
        status.textContent = request.status;
        const { firstName, lastName, department, email } = request.requester ?? {};
        byId("requester").textContent = [firstName, lastName].filter(Boolean).join(" ") || request.uid;
        byId("requester-email").textContent = email || "Unavailable";
        byId("requester-department").textContent = department || "Unavailable";
        byId("requested-duration").textContent = requestHelpers.formatDuration(request.duration);
        byId("requested-data").textContent = request.data;
        byId("request-reason").textContent = request.reason;
        const pending = request.status === REQUEST_STATUS.SUBMITTED;
        byId("decision-controls").hidden = !pending;
        byId("revoke-controls").hidden = request.status !== REQUEST_STATUS.APPROVED;
        setRevokeConfirmation(false);
        byId("approval-scope").hidden = true;
        byId("explanation-control").hidden = true;
        byId("submit-control").hidden = true;
        if (pending) {
            byId("decision-summary").hidden = true;
            durationAmount.value = request.duration.amount;
            durationUnit.value = request.duration.unit;
        } else {
            displayDecision(request);
        }

        selectionMessage.hidden = true;
        form.hidden = false;
    }

    async function loadDetails(rid) { // loads the selected request and ignores a response if the selection has changed.
        const load = ++detailLoad;
        scopeLoad += 1;
        selectedId = rid;
        setSelectedButton(rid);
        selectedRequest = null;
        form.hidden = true;
        retryDetails.hidden = true;
        selectionMessage.textContent = "Loading request details…";
        selectionMessage.hidden = false;
        showFeedback("");

        try {
            const request = await requestService.viewReviewDetails(rid);
            if (load === detailLoad) {
                renderDetails(request);
            }
        } catch (error) {
            if (load === detailLoad) {
                selectionMessage.textContent = error.message === "Simulated server failure"
                    ? "The request details could not load. Try again."
                    : error.message;
                retryDetails.hidden = false;
            }
        }
    }

    function renderFields() { // shows the available field checkboxes for the selected dataset.
        fieldChoices.replaceChildren();
        const dataset = catalog.find((item) => item.id === datasetSelect.value);
        dataset?.fields.forEach((field) => {
            const label = document.createElement("label");
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.value = field.id;
            label.append(checkbox, document.createTextNode(` ${field.label}`));
            fieldChoices.append(label);
        });
    }

    async function showDecisionFields() { // shows the controls for the chosen decision and loads the catalog when needed.
        const load = ++scopeLoad;
        const approving = decision.value === REQUEST_STATUS.APPROVED;
        byId("approval-scope").hidden = !approving;
        byId("explanation-control").hidden = !decision.value;
        byId("submit-control").hidden = !decision.value;
        showFeedback("");
        submit.disabled = false;

        if (!approving || catalog.length) {
            return;
        }

        submit.disabled = true;
        datasetSelect.replaceChildren(new Option("Loading datasets…", ""));
        try {
            const result = await accessService.getCatalog();
            if (load === scopeLoad && decision.value === REQUEST_STATUS.APPROVED) {
                catalog = result.datasets;
                datasetSelect.replaceChildren(new Option("Select a dataset", ""));
                catalog.forEach((dataset) => datasetSelect.add(new Option(dataset.label, dataset.id)));
            }
        } catch (error) {
            if (load === scopeLoad) {
                datasetSelect.replaceChildren(new Option("Datasets unavailable", ""));
                showFeedback(`${error.message} Select the decision again to retry.`, true);
            }
        } finally {
            if (load === scopeLoad) {
                submit.disabled = false;
            }
        }
    }

    function setSavingState(isSaving) { // disables the review controls while the decision is being saved.
        saving = isSaving;
        form.setAttribute("aria-busy", String(isSaving));
        submit.textContent = isSaving ? "Recording…" : "Record decision";
        form.querySelectorAll("input, select, textarea, button").forEach((control) => {
            control.disabled = isSaving;
        });
        list.querySelectorAll("button").forEach((button) => { button.disabled = isSaving; });
        statusFilter.disabled = isSaving;
    }

    async function submitDecision(event) { // checks the form, saves the decision, and updates the inbox and review panel.
        event.preventDefault();
        if (saving || !selectedRequest || selectedRequest.status !== REQUEST_STATUS.SUBMITTED) {
            return;
        }
        if (!decision.value) {
            showFeedback("Select approval or denial.", true);
            decision.focus();
            return;
        }
        if (!explanation.value.trim()) {
            showFeedback("Enter a decision explanation.", true);
            explanation.focus();
            return;
        }

        const startMonth = byId("approved-start-month").value.trim();
        const endMonth = byId("approved-end-month").value.trim();
        const rid = selectedId;
        const input = {
            status: decision.value,
            explanation: explanation.value,
            scope: {
                dataset: datasetSelect.value,
                ...((startMonth || endMonth) && { startMonth, endMonth }),
                fields: [...fieldChoices.querySelectorAll("input:checked")].map((field) => field.value),
            },
            duration: { amount: durationAmount.valueAsNumber, unit: durationUnit.value },
        };

        setSavingState(true);
        showFeedback("Recording the decision…");
        try {
            const saved = await requestService.recordDecision(rid, input);
            requests = requests.map((row) => row.rid === rid ? { ...row, status: saved.status } : row);
            renderList();
            renderDetails(saved);
            showFeedback(saved.status === REQUEST_STATUS.APPROVED
                ? "Approval recorded. The requester can view the updated decision and API access."
                : "Denial recorded. The requester can view the updated decision and explanation.");
        } catch (error) {
            if (error.code === "ALREADY_DECIDED") {
                await Promise.all([loadList(), loadDetails(rid)]);
            }
            showFeedback(error.message === "Simulated server failure"
                ? "The decision could not be recorded. Try again."
                : error.message, true);
        } finally {
            setSavingState(false);
        }
    }

    function setRevokeConfirmation(open) { // Shows or hides the revocation confirmation.
        revokeConfirmation.hidden = !open;
        openRevoke.setAttribute("aria-expanded", String(open));
    }

    async function revokeAccess() { // Revokes the token and displays the completed request.
        if (saving || selectedRequest?.status !== REQUEST_STATUS.APPROVED) return;
        const reason = revokeReason.value.trim();
        if (!reason) {
            showFeedback("Enter a reason for revoking access.", true);
            revokeReason.focus();
            return;
        }

        const rid = selectedId;
        setSavingState(true);
        showFeedback("Revoking access…");
        try {
            const saved = await requestService.revokeAccess(rid, reason);
            requests = requests.map((row) => row.rid === rid ? { ...row, status: saved.status } : row);
            renderList();
            renderDetails(saved);
            showFeedback("Access revoked. The request is now Completed.");
        } catch (error) {
            if (error.status === 409) {
                await Promise.all([loadList(), loadDetails(rid)]);
            }
            showFeedback(error.message, true);
        } finally {
            setSavingState(false);
        }
    }

    openRevoke.addEventListener("click", () => {
        setRevokeConfirmation(true);
        revokeReason.focus();
    });
    byId("cancel-revoke").addEventListener("click", () => {
        setRevokeConfirmation(false);
        revokeReason.value = "";
        showFeedback("");
        openRevoke.focus();
    });
    byId("confirm-revoke").addEventListener("click", revokeAccess);
    statusFilter.addEventListener("change", renderList);
    retryList.addEventListener("click", loadList);
    retryDetails.addEventListener("click", () => loadDetails(selectedId));
    list.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-rid]");
        if (button && !saving) {
            loadDetails(button.dataset.rid);
        }
    });
    decision.addEventListener("change", showDecisionFields);
    datasetSelect.addEventListener("change", renderFields);
    form.addEventListener("submit", submitDecision);

    // home links here with ?status= to filter the list, or ?id= to open one request.
    const params = new URLSearchParams(window.location.search);
    const linkedId = params.get("id");
    const linkedStatus = params.get("status");
    if (linkedId) {
        statusFilter.value = "";   // all requests, so the opened request shows in the list
    } else if ([...statusFilter.options].some((option) => option.value === linkedStatus)) {
        statusFilter.value = linkedStatus;
    }

    // load the list once we know who is signed in (signed-out visitors go to the login page).
    // the server only lets approvers see incoming requests.
    session.requireUser().then(async () => {
        await loadList();
        if (linkedId) loadDetails(linkedId);
    });
})(window, document);
