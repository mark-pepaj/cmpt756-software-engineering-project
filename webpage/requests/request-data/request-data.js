/*
 * request-data.js
 * Runs the Request Data page.
 *
 * Follows the Request Data diagrams:
 *   Display Form  viewRequestForm() shows an empty form.
 *   Validating    submit() sends the form to the server, which checks every section.
 *   Incomplete    highlightMissing() turns the missing sections red with a hint.
 *   Saving        the server saves the request as Submitted and returns its ID.
 *   Confirmation  showConfirmation() shows the request ID.
 *   Cancel        cancel() goes back to the home page (asking first if anything was typed).
 *
 * Needs: data-request.js, session.js, request-service.js and clipboard.js.
 */

(function () {
    "use strict";

    const { requestService, session, copyText } = window.idex;

    const HOME_PAGE_URL = "../../home/home.html";
    const COPIED_TIP_DURATION_MS = 1500;
    const DEFAULT_DURATION_UNIT = "days";

    // The form's sections. Each one has the elements #<section>-input, #<section>-help and #<section>-error.
    const SECTIONS = ["data", "reason", "duration"];

    const formCard = document.getElementById("form-card");
    const form = document.getElementById("request-form");
    const alertBox = document.getElementById("form-alert");
    const alertTitle = document.getElementById("form-alert-title");
    const alertBody = document.getElementById("form-alert-body");
    const cancelButton = document.getElementById("cancel-button");
    const submitButton = document.getElementById("submit-button");
    const dataInput = document.getElementById("data-input");
    const reasonInput = document.getElementById("reason-input");
    const durationInput = document.getElementById("duration-input");

    const confirmationCard = document.getElementById("confirmation-card");
    const confirmationHeading = document.getElementById("confirmation-heading");
    const requestIdValue = document.getElementById("request-id-value");
    const copyButton = document.getElementById("copy-button");
    const copiedTip = document.getElementById("copied-tip");
    const submitAnotherButton = document.getElementById("submit-another-button");

    const discardDialog = document.getElementById("discard-dialog");
    const keepEditingButton = document.getElementById("keep-editing-button");
    const discardButton = document.getElementById("discard-button");

    // Where Discard takes the user, and what gets focus back if they choose Keep Editing.
    let pendingLeaveUrl = HOME_PAGE_URL;
    let pendingLeaveTrigger = cancelButton;

    let copiedTipTimer = null;


    // Display Form: an empty form with no errors.
    function viewRequestForm() {
        form.reset();
        SECTIONS.forEach((section) => setSectionMissing(section, false));
        alertBox.hidden = true;
        confirmationCard.hidden = true;
        formCard.hidden = false;
    }

    // Validating and Saving: the server checks the form, then saves it or says what's missing.
    async function submit() {
        alertBox.hidden = true;
        setSubmitting(true);
        try {
            const rid = await requestService.saveRequest(dataInput.value, reasonInput.value, {
                amount: Number(durationInput.value),   // an empty box gives 0, which counts as missing
                unit: form.elements.durationUnit.value,
            });
            showConfirmation(rid);
        } catch (error) {
            if (error.code === "MISSING_SECTIONS") {
                highlightMissing(error.missingSections);
            } else {
                showSubmissionFailed();
            }
        }
        setSubmitting(false);
    }

    // Incomplete: turn the missing sections red, show how many are missing, and focus the first one.
    function highlightMissing(missingSections) {
        SECTIONS.forEach((section) => setSectionMissing(section, missingSections.includes(section)));
        updateMissingAlert();
        document.getElementById(`${missingSections[0]}-input`).focus();
    }

    // Confirmation: hide the form and show the new request ID.
    function showConfirmation(rid) {
        requestIdValue.textContent = rid;
        formCard.hidden = true;
        confirmationCard.hidden = false;
        window.scrollTo(0, 0);
        confirmationHeading.focus();
    }

    // Cancel: leave the page. If the user typed something, ask first so it isn't lost by accident.
    // Header links pass their own address and link; the Cancel button goes to the home page.
    function cancel(leaveUrl = HOME_PAGE_URL, trigger = cancelButton) {
        if (!hasEntries()) {
            window.location.href = leaveUrl;
            return;
        }
        pendingLeaveUrl = leaveUrl;
        pendingLeaveTrigger = trigger;
        discardDialog.showModal();
    }


    // True when the user has typed anything or changed the unit.
    // Always false once the confirmation is showing, since the request is already saved.
    function hasEntries() {
        if (formCard.hidden) {
            return false;
        }
        return dataInput.value.trim() !== ""
            || reasonInput.value.trim() !== ""
            || durationInput.value !== ""
            || form.elements.durationUnit.value !== DEFAULT_DURATION_UNIT;
    }

    function isSectionMissing(section) {
        return !document.getElementById(`${section}-error`).hidden;
    }

    // Turns one section's red border and hint on or off. Screen readers read the hint with the field.
    function setSectionMissing(section, isMissing) {
        const input = document.getElementById(`${section}-input`);
        input.classList.toggle("is-invalid", isMissing);
        document.getElementById(`${section}-error`).hidden = !isMissing;

        if (isMissing) {
            input.setAttribute("aria-invalid", "true");
            input.setAttribute("aria-describedby", `${section}-help ${section}-error`);
        } else {
            input.removeAttribute("aria-invalid");
            input.setAttribute("aria-describedby", `${section}-help`);
        }
    }

    // Shows how many sections are still missing, or hides the banner when none are.
    function updateMissingAlert() {
        const missingCount = SECTIONS.filter(isSectionMissing).length;
        if (missingCount === 0) {
            alertBox.hidden = true;
            return;
        }
        alertTitle.textContent = missingCount === 1
            ? "1 required field is empty."
            : `${missingCount} required fields are empty.`;
        alertBody.textContent = "Fill in the fields marked below, then submit again.";
        alertBox.hidden = false;
    }

    // Saving failed on the server: keep everything the user typed so they can try again.
    function showSubmissionFailed() {
        SECTIONS.forEach((section) => setSectionMissing(section, false));
        alertTitle.textContent = "Your request wasn’t submitted.";
        alertBody.textContent = "Something went wrong on our end. Your entries are still here, so try submitting again.";
        alertBox.hidden = false;
        alertBox.focus();
    }

    // Disables Submit Request while saving so the request can't be sent twice.
    function setSubmitting(isSubmitting) {
        submitButton.disabled = isSubmitting;
        submitButton.textContent = isSubmitting ? "Submitting…" : "Submit Request";
    }

    // Once a highlighted section has something in it, its error clears and the banner count drops.
    // The server checks the section again on the next submit.
    function handleSectionInput(section) {
        const input = document.getElementById(`${section}-input`);
        if (isSectionMissing(section) && input.value.trim() !== "") {
            setSectionMissing(section, false);
            updateMissingAlert();
        }
    }

    // The duration box only accepts digits.
    function removeNonDigits() {
        const digitsOnly = durationInput.value.replace(/\D/g, "");
        if (digitsOnly !== durationInput.value) {
            durationInput.value = digitsOnly;
        }
    }

    // Copies the request ID and briefly shows "Copied".
    async function copyRequestId() {
        await copyText(requestIdValue.textContent);
        copyButton.focus();

        copiedTip.textContent = "Copied";
        copiedTip.classList.add("is-visible");
        window.clearTimeout(copiedTipTimer);
        copiedTipTimer = window.setTimeout(() => {
            copiedTip.classList.remove("is-visible");
            copiedTip.textContent = "";
        }, COPIED_TIP_DURATION_MS);
    }


    // Submit Request button (and pressing Enter in the duration box).
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        submit();
    });

    cancelButton.addEventListener("click", () => cancel());

    // Added before the listeners below, so they see the digits-only value.
    durationInput.addEventListener("input", removeNonDigits);

    SECTIONS.forEach((section) => {
        document.getElementById(`${section}-input`).addEventListener("input", () => handleSectionInput(section));
    });

    // Header links ask before leaving too. Ctrl/Cmd/Shift/Alt and middle clicks open
    // a new tab and keep this page, so they are let through.
    document.querySelectorAll(".site-nav__link").forEach((link) => {
        link.addEventListener("click", (event) => {
            const isNewTabClick = event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
            if (isNewTabClick || !hasEntries()) {
                return;
            }
            event.preventDefault();
            cancel(link.href, link);
        });
    });

    // Discard dialog: Keep Editing stays on the page; Discard leaves to where the user was going.
    keepEditingButton.addEventListener("click", () => discardDialog.close());
    discardButton.addEventListener("click", () => {
        window.location.href = pendingLeaveUrl;
    });
    // Clicking the dark area around the dialog counts as Keep Editing (Esc already closes it).
    discardDialog.addEventListener("click", (event) => {
        if (event.target === discardDialog) {
            discardDialog.close();
        }
    });
    // When the dialog closes without leaving, focus goes back to what opened it.
    discardDialog.addEventListener("close", () => pendingLeaveTrigger.focus());

    // Confirmation card: copy the ID, or start a new blank request.
    copyButton.addEventListener("click", copyRequestId);
    submitAnotherButton.addEventListener("click", () => {
        viewRequestForm();
        dataInput.focus();
    });

    // Show the form once we know who is signed in (signed-out visitors go to the login page).
    session.requireUser().then(viewRequestForm);
})();
