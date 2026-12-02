(function (window, document) {
    "use strict";

    const { requestService, accessService, REQUEST_STATUS, dateUtils, requestHelpers, session } = window.idex;
    const byId = (id) => document.getElementById(id);

    const form = byId("review-form");
    const list = byId("request-list");
    const listMessage = byId("list-message");
    const retryList = byId("retry-list");
    const selectionMessage = byId("selection-message");
    const retryDetails = byId("retry-details");
    const statusFilter = byId("status-filter");
    const decision = byId("decision");
    const explanation = byId("review-notes");
    const piiStatus = byId("pii-status");
    const piiConfirmed = byId("pii-confirmed");
    const datasetSelect = byId("approved-dataset");
    const fieldChoices = byId("field-choices");
    const durationAmount = byId("approved-duration");
    const durationUnit = byId("duration-unit");
    const feedback = byId("review-feedback");
    const submit = byId("submit-decision");

    let requests = [];
    let selectedId;
    let selectedRequest;
    let catalog = [];
    let saving = false;
    let detailLoad = 0;
    let scopeLoad = 0;

    function showFeedback(message, error = false) {
        feedback.textContent = message;
        feedback.dataset.error = error;
    }

    function renderList() {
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

    async function loadList() {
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

    function setSelectedButton(rid) {
        list.querySelectorAll("button").forEach((button) => {
            const selected = button.dataset.rid === rid;
            button.classList.toggle("selected", selected);
            button.setAttribute("aria-pressed", String(selected));
        });
    }

    function appendDecisionFact(label, value, wide = false) {
        const row = document.createElement("div");
        row.classList.toggle("wide", wide);
        const term = document.createElement("dt");
        const description = document.createElement("dd");
        term.textContent = label;
        description.textContent = value;
        row.append(term, description);
        byId("decision-facts").append(row);
    }

    function displayDecision(request) {
        byId("decision-facts").replaceChildren();
        const saved = request.decision;
        const grant = request.accessGrant;
        if (saved) {
            appendDecisionFact("Recorded by", saved.approverId);
            if (saved.date) appendDecisionFact("Decision date", new Date(saved.date).toLocaleString());
            const piiDeterminations = {
                none: "No PII in approved data",
                excluded: "PII excluded from approved data",
                authorized: "PII authorized for approved data",
                "not-released": "Access denied",
            };
            if (saved.piiStatus) {
                appendDecisionFact("PII determination", piiDeterminations[saved.piiStatus]);
            }
        }
        if (grant) {
            appendDecisionFact("Dataset", grant.scope.dataset);
            appendDecisionFact("Permitted fields", grant.scope.fields.join(", "));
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

    function renderDetails(request) {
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
        const { firstName, lastName, department } = request.requester ?? {};
        byId("requester").textContent = [firstName, lastName].filter(Boolean).join(" ") || request.uid;
        byId("requester-department").textContent = department || "Unavailable";
        byId("requested-duration").textContent = requestHelpers.formatDuration(request.duration);
        byId("requested-data").textContent = request.data;
        byId("request-reason").textContent = request.reason;
        byId("pii-result").textContent = request.containsPii
            ? "The request text flags potential PII. Review the proposed scope before approving."
            : "The request text did not flag potential PII. Check the selected fields separately.";

        const pending = request.status === REQUEST_STATUS.SUBMITTED;
        byId("decision-controls").hidden = !pending;
        byId("pii-controls").hidden = true;
        byId("pii-confirmation").hidden = true;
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

    async function loadDetails(rid) {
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

    function renderFields() {
        fieldChoices.replaceChildren();
        const dataset = catalog.find((item) => item.id === datasetSelect.value);
        dataset?.fields.forEach((field) => {
            const label = document.createElement("label");
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.value = field.id;
            label.append(checkbox, document.createTextNode(field.pii ? ` ${field.label} (PII)` : ` ${field.label}`));
            fieldChoices.append(label);
        });
    }

    async function showDecisionFields() {
        const load = ++scopeLoad;
        const approving = decision.value === REQUEST_STATUS.APPROVED;
        byId("pii-controls").hidden = !approving;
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

    function setSavingState(isSaving) {
        saving = isSaving;
        form.setAttribute("aria-busy", String(isSaving));
        submit.textContent = isSaving ? "Recording…" : "Record decision";
        form.querySelectorAll("input, select, textarea, button").forEach((control) => {
            control.disabled = isSaving;
        });
        list.querySelectorAll("button").forEach((button) => { button.disabled = isSaving; });
        statusFilter.disabled = isSaving;
    }

    async function submitDecision(event) {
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

        const rid = selectedId;
        const input = {
            status: decision.value,
            explanation: explanation.value,
            piiStatus: decision.value === REQUEST_STATUS.APPROVED ? piiStatus.value : "not-released",
            piiConfirmed: piiConfirmed.checked,
            scope: {
                dataset: datasetSelect.value,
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
            renderDetails({ ...saved, containsPii: selectedRequest.containsPii });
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
    piiStatus.addEventListener("change", () => {
        const requiresConfirmation = piiStatus.value === "authorized";
        byId("pii-confirmation").hidden = !requiresConfirmation;
        piiConfirmed.checked = false;
    });
    datasetSelect.addEventListener("change", renderFields);
    form.addEventListener("submit", submitDecision);

    // Home links here with ?status= to filter the list, or ?id= to open one request.
    const params = new URLSearchParams(window.location.search);
    const linkedId = params.get("id");
    const linkedStatus = params.get("status");
    if (linkedId) {
        statusFilter.value = "";   // All requests, so the opened request shows in the list
    } else if ([...statusFilter.options].some((option) => option.value === linkedStatus)) {
        statusFilter.value = linkedStatus;
    }

    // Load the list once we know who is signed in (signed-out visitors go to the login page).
    // The server only lets approvers see incoming requests.
    session.requireUser().then(async () => {
        await loadList();
        if (linkedId) loadDetails(linkedId);
    });
})(window, document);
