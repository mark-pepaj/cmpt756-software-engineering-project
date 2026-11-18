// IDeX - Request Data page.
// Frontend only: submission is mocked below (see mockSubmit) until the backend exists.

(function () {
    "use strict";

    const HOME_URL = "home.html";
    const MY_REQUESTS_URL = "view_requests.html";
    const MOCK_LATENCY_MS = 700;

    const formCard = document.getElementById("form-card");
    const form = document.getElementById("request-form");
    const alertBox = document.getElementById("form-alert");
    const alertTitle = document.getElementById("form-alert-title");
    const alertBody = document.getElementById("form-alert-body");
    const cancelButton = document.getElementById("cancel-button");
    const submitButton = document.getElementById("submit-button");

    const confirmationCard = document.getElementById("confirmation-card");
    const confirmationHeading = document.getElementById("confirmation-heading");
    const requestIdValue = document.getElementById("request-id-value");
    const copyButton = document.getElementById("copy-button");
    const copyStatus = document.getElementById("copy-status");

    const discardDialog = document.getElementById("discard-dialog");
    const demoFail = document.getElementById("demo-fail");

    // Required fields, in the order they appear on the page.
    const fields = [
        {
            input: document.getElementById("data-needed"),
            error: document.getElementById("data-needed-error"),
            check: (value) => (value.trim() ? "" : "Describe the data you need."),
        },
        {
            input: document.getElementById("reason"),
            error: document.getElementById("reason-error"),
            check: (value) => (value.trim() ? "" : "Tell us why you need this data."),
        },
        {
            input: document.getElementById("duration"),
            error: document.getElementById("duration-error"),
            check: (value) => {
                if (value === "") return "Enter how long you need access.";
                return Number(value) >= 1 ? "" : "Enter a whole number, 1 or higher.";
            },
        },
    ];

    let submitting = false;

    // ---- Field errors ----

    function setFieldError(field, message) {
        const helpId = field.input.id + "-help";
        field.message = message;
        field.input.classList.toggle("is-invalid", Boolean(message));
        field.error.hidden = !message;
        field.error.querySelector(".field__error-text").textContent = message;

        if (message) {
            field.input.setAttribute("aria-invalid", "true");
            field.input.setAttribute("aria-describedby", helpId + " " + field.error.id);
        } else {
            field.input.removeAttribute("aria-invalid");
            field.input.setAttribute("aria-describedby", helpId);
        }
    }

    function invalidFields() {
        return fields.filter((field) => field.message);
    }

    // ---- Alert banner ----

    // kind is "validation" (empty fields) or "submission" (server failure).
    function showAlert(kind, title, body) {
        alertTitle.textContent = title;
        alertBody.textContent = body;
        alertBox.hidden = false;
        alertBox.dataset.kind = kind;
    }

    function hideAlert() {
        alertBox.hidden = true;
        alertBox.dataset.kind = "";
    }

    function updateValidationAlert() {
        const invalid = invalidFields();
        if (invalid.length === 0) {
            hideAlert();
            return;
        }

        const n = invalid.length;
        const allEmpty = invalid.every((field) => field.input.value.trim() === "");
        if (allEmpty) {
            showAlert(
                "validation",
                n === 1 ? "1 required field is empty." : n + " required fields are empty.",
                "Fill in the fields marked below, then submit again."
            );
        } else {
            showAlert(
                "validation",
                n === 1 ? "1 field needs fixing." : n + " fields need fixing.",
                "Fix the fields marked below, then submit again."
            );
        }
    }

    function showSubmissionFailedAlert() {
        showAlert(
            "submission",
            "Your request wasn’t submitted.",
            "Something went wrong on our end. Your entries are still here, so try submitting again."
        );
    }

    // ---- Form state ----

    function selectedUnit() {
        return form.elements.unit.value;
    }

    function isFormEmpty() {
        return fields.every((field) => field.input.value.trim() === "") && selectedUnit() === "days";
    }

    function resetForm() {
        form.reset();
        fields.forEach((field) => setFieldError(field, ""));
        hideAlert();
    }

    function setSubmitting(isSubmitting) {
        submitting = isSubmitting;
        submitButton.disabled = isSubmitting;
        submitButton.textContent = isSubmitting ? "Submitting…" : "Submit Request";
    }

    // The number box only takes whole numbers.
    const durationInput = fields[2].input;
    durationInput.addEventListener("input", () => {
        const digits = durationInput.value.replace(/\D/g, "");
        if (digits !== durationInput.value) durationInput.value = digits;
    });

    // Errors are checked on submit, but each one clears as soon as the user types in that field.
    fields.forEach((field) => {
        field.input.addEventListener("input", () => {
            if (!field.message) return;
            setFieldError(field, "");
            if (alertBox.dataset.kind === "validation") updateValidationAlert();
        });
    });

    // ---- Submit ----

    function randomRequestId() {
        // Placeholder format: the backend will set the real one.
        return "REQ-" + String(Math.floor(Math.random() * 10000)).padStart(4, "0");
    }

    // Stand-in for the real API call. Fails when "Simulate server failure" is ticked in the demo panel.
    function mockSubmit(request) {
        return new Promise((resolve, reject) => {
            setTimeout(() => {
                if (demoFail && demoFail.checked) {
                    reject(new Error("Simulated server failure"));
                    return;
                }
                const saved = { ...request, id: randomRequestId(), status: "Submitted" };
                // Share it with the mock View Requests data so it shows up in My Requests.
                if (window.IdexMock) window.IdexMock.addRequest(saved);
                console.info("[mock] Request submitted; a \"Request Submitted\" notification would be sent now.", saved);
                resolve(saved);
            }, MOCK_LATENCY_MS);
        });
    }

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (submitting) return;

        fields.forEach((field) => setFieldError(field, field.check(field.input.value)));
        const invalid = invalidFields();
        if (invalid.length) {
            updateValidationAlert();
            invalid[0].input.focus();
            return;
        }

        hideAlert();
        setSubmitting(true);
        mockSubmit({
            dataNeeded: fields[0].input.value.trim(),
            reason: fields[1].input.value.trim(),
            duration: { amount: Number(durationInput.value), unit: selectedUnit() },
        })
            .then((saved) => showConfirmation(saved.id))
            .catch(() => {
                showSubmissionFailedAlert();
                alertBox.focus();
            })
            .finally(() => setSubmitting(false));
    });

    // ---- Confirmation ----

    function showConfirmation(requestId) {
        requestIdValue.textContent = requestId;
        formCard.hidden = true;
        confirmationCard.hidden = false;
        window.scrollTo(0, 0);
        confirmationHeading.focus();
    }

    let copiedTimer;
    copyButton.addEventListener("click", async () => {
        const id = requestIdValue.textContent;
        try {
            await navigator.clipboard.writeText(id);
        } catch (err) {
            fallbackCopy(id);
        }
        copyStatus.textContent = "Copied";
        copyStatus.classList.add("is-visible");
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => {
            copyStatus.classList.remove("is-visible");
            copyStatus.textContent = "";
        }, 1500);
    });

    // For browsers that block the Clipboard API (e.g. some file:// pages).
    function fallbackCopy(text) {
        const temp = document.createElement("textarea");
        temp.value = text;
        temp.setAttribute("readonly", "");
        temp.style.position = "fixed";
        temp.style.opacity = "0";
        document.body.appendChild(temp);
        temp.select();
        document.execCommand("copy");
        temp.remove();
        copyButton.focus();
    }

    document.getElementById("another-button").addEventListener("click", () => {
        resetForm();
        confirmationCard.hidden = true;
        formCard.hidden = false;
        fields[0].input.focus();
    });

    document.getElementById("my-requests-button").addEventListener("click", () => {
        window.location.href = MY_REQUESTS_URL;
    });

    // ---- Cancel, header links and the discard dialog ----

    // Where Discard goes, and what gets focus back if the user keeps editing.
    let leaveUrl = HOME_URL;
    let leaveTrigger = cancelButton;

    function hasUnsavedEntries() {
        return !formCard.hidden && !isFormEmpty();
    }

    function leaveTo(url, trigger) {
        if (!hasUnsavedEntries()) {
            window.location.href = url;
            return;
        }
        leaveUrl = url;
        leaveTrigger = trigger;
        discardDialog.showModal();
    }

    cancelButton.addEventListener("click", () => leaveTo(HOME_URL, cancelButton));

    // Header links ask first too, so typed entries aren't lost by accident.
    // Ctrl/Cmd/Shift/middle clicks open a new tab or window, which keeps this page, so they go straight through.
    document.querySelectorAll(".site-nav__link").forEach((link) => {
        link.addEventListener("click", (event) => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            if (!hasUnsavedEntries()) return;
            event.preventDefault();
            leaveTo(link.href, link);
        });
    });

    document.getElementById("keep-editing-button").addEventListener("click", () => discardDialog.close());

    document.getElementById("discard-button").addEventListener("click", () => {
        window.location.href = leaveUrl;
    });

    // Clicking the scrim counts as Keep Editing (Esc is handled by <dialog> itself).
    discardDialog.addEventListener("click", (event) => {
        if (event.target === discardDialog) discardDialog.close();
    });

    discardDialog.addEventListener("close", () => leaveTrigger.focus());
})();
