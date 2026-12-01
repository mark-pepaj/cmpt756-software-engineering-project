/*
 * request-data.js
 * Runs the Request Data page.
 *
 * Flow (from the activity, sequence and state diagrams):
 *   Display Form --Submit--> Validating --Missing Information--> Incomplete --Submit--> Validating ...
 *   Validating --Form Complete--> Saving --Saved--> Confirmation (shows the request ID)
 *   Display Form / Incomplete --Cancel--> home page
 *
 * The main functions are named after the sequence diagram:
 *   viewRequestForm()   shows an empty form.
 *   submit()            validates the form, then saves it (saveRequest) or highlights what's missing.
 *   validate()          the "Request Validation" step: finds the sections that are missing.
 *                       The server checks again and sends back any missing sections.
 *   highlightMissing()  turns the missing sections red ("Highlight missing sections").
 *   showConfirmation()  shows the new request ID ("confirmation(RID)").
 *   cancel()            goes back to the home page.
 *
 * Only signed-in users can use this page; anyone else is sent to the login page.
 *
 * Needs: data-request.js, session.js, request-service.js and clipboard.js.
 */

(function (window, document) {
    "use strict";

    const { requestService, session, copyText } = window.idex;

    const HOME_PAGE_URL = "../../home/home.html";
    const COPIED_TIP_DURATION_MS = 1500;
    const DEFAULT_DURATION_UNIT = "days";

    // The three sections of the form. The values match the data-section attributes in the HTML.
    const FORM_SECTION = Object.freeze({
        DATA: "data",
        REASON: "reason",
        DURATION: "duration",
    });

    // What the red banner at the top of the form can be showing.
    const ALERT_TYPE = Object.freeze({
        MISSING: "missing",   // how many required fields are empty
        FAILURE: "failure",   // saving failed on the server
    });


    // =====================================================================
    // Page elements, looked up once
    // =====================================================================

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
    const copiedTip = document.getElementById("copied-tip");
    const submitAnotherButton = document.getElementById("submit-another-button");

    const discardDialog = document.getElementById("discard-dialog");
    const keepEditingButton = document.getElementById("keep-editing-button");
    const discardButton = document.getElementById("discard-button");

    const dataInput = document.getElementById("data-input");
    const reasonInput = document.getElementById("reason-input");
    const durationInput = document.getElementById("duration-input");

    // Each section's input box and red error message.
    const sectionElements = {
        [FORM_SECTION.DATA]: { input: dataInput, error: document.getElementById("data-error") },
        [FORM_SECTION.REASON]: { input: reasonInput, error: document.getElementById("reason-error") },
        [FORM_SECTION.DURATION]: { input: durationInput, error: document.getElementById("duration-error") },
    };
    const allSections = Object.keys(sectionElements);


    // =====================================================================
    // Page state
    // =====================================================================

    // The signed-in user (set when the page starts).
    let currentUser = null;

    // True while the request is being saved, so it can't be sent twice.
    let isSubmitting = false;

    // What the red banner is showing right now: one of ALERT_TYPE, or null when it is hidden.
    let alertType = null;

    // Where Discard takes the user, and what gets focus back if they choose Keep Editing.
    let pendingLeaveUrl = HOME_PAGE_URL;
    let pendingLeaveTrigger = null;

    let copiedTipTimer = null;


    // =====================================================================
    // Main steps (named after the sequence diagram)
    // =====================================================================

    // "Display Form" state: an empty form with no errors.
    function viewRequestForm() {
        form.reset();
        allSections.forEach((section) => setSectionMissing(section, false));
        hideAlert();

        confirmationCard.hidden = true;
        formCard.hidden = false;
    }

    /**
     * "Validating" state: checks each section and returns the ones that are missing.
     * A duration counts as missing when it is empty or 0.
     * @param {string} data
     * @param {string} reason
     * @param {{amount: number, unit: string}} duration
     * @returns {string[]} The missing sections (values of FORM_SECTION). Empty when the form is complete.
     */
    function validate(data, reason, duration) {
        const missingSections = [];

        if (data.trim() === "") {
            missingSections.push(FORM_SECTION.DATA);
        }
        if (reason.trim() === "") {
            missingSections.push(FORM_SECTION.REASON);
        }
        if (!Number.isInteger(duration.amount) || duration.amount < 1) {
            missingSections.push(FORM_SECTION.DURATION);
        }

        return missingSections;
    }

    // Submit Request: validate, then either highlight what's missing or save the request.
    function submit() {
        if (isSubmitting) {
            return;
        }

        const { data, reason, duration } = readFormValues();
        const missingSections = validate(data, reason, duration);

        if (missingSections.length > 0) {
            highlightMissing(missingSections);
            return;
        }

        // "Saving" state: the request is saved and the server sends back its unique ID.
        hideAlert();
        setSubmitting(true);

        requestService.saveRequest(currentUser.userId, data.trim(), reason.trim(), duration)
            .then((rid) => showConfirmation(rid))
            .catch((error) => {
                // The server found missing sections: highlight them, like the check above.
                if (error.code === "MISSING_SECTIONS") {
                    highlightMissing(error.missingSections);
                } else {
                    showSubmissionFailed();
                }
            })
            .finally(() => setSubmitting(false));
    }

    /**
     * "Incomplete" state: turn the missing sections red, show a hint under each one,
     * show the banner with how many are missing, and move focus to the first one.
     * @param {string[]} missingSections
     */
    function highlightMissing(missingSections) {
        allSections.forEach((section) => {
            setSectionMissing(section, missingSections.includes(section));
        });

        updateMissingAlert();

        if (missingSections.length > 0) {
            sectionElements[missingSections[0]].input.focus();
        }
    }

    // "Confirmation" state: hide the form and show the new request ID.
    function showConfirmation(rid) {
        requestIdValue.textContent = rid;
        formCard.hidden = true;
        confirmationCard.hidden = false;
        window.scrollTo(0, 0);
        confirmationHeading.focus();
    }

    /**
     * Cancel: go back to the home page. If the user already typed something,
     * ask first so their work isn't lost by accident.
     * @param {string} [leaveUrl]        Where to go. The header links pass their own address.
     * @param {HTMLElement} [trigger]    What to focus again if the user keeps editing.
     */
    function cancel(leaveUrl = HOME_PAGE_URL, trigger = cancelButton) {
        if (!hasEntries()) {
            window.location.href = leaveUrl;
            return;
        }
        pendingLeaveUrl = leaveUrl;
        pendingLeaveTrigger = trigger;
        discardDialog.showModal();
    }


    // =====================================================================
    // Helpers
    // =====================================================================

    // Reads the three sections. The duration is a whole number plus a unit.
    function readFormValues() {
        return {
            data: dataInput.value,
            reason: reasonInput.value,
            duration: {
                amount: durationInput.value === "" ? NaN : Number(durationInput.value),
                unit: form.elements.durationUnit.value,
            },
        };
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

    // Turns one section's red border and hint on or off.
    function setSectionMissing(section, isMissing) {
        const { input, error } = sectionElements[section];
        const helpId = input.getAttribute("aria-describedby").split(" ")[0];

        input.classList.toggle("is-invalid", isMissing);
        error.hidden = !isMissing;

        // Screen readers read the hint together with the field.
        if (isMissing) {
            input.setAttribute("aria-invalid", "true");
            input.setAttribute("aria-describedby", `${helpId} ${error.id}`);
        } else {
            input.removeAttribute("aria-invalid");
            input.setAttribute("aria-describedby", helpId);
        }
    }

    // True when the section is still highlighted as missing.
    function isSectionMissing(section) {
        return !sectionElements[section].error.hidden;
    }

    // Shows the banner with the number of sections still missing, or hides it when none are.
    function updateMissingAlert() {
        const missingCount = allSections.filter(isSectionMissing).length;

        if (missingCount === 0) {
            hideAlert();
            return;
        }

        const title = missingCount === 1
            ? "1 required field is empty."
            : `${missingCount} required fields are empty.`;
        showAlert(ALERT_TYPE.MISSING, title, "Fill in the fields marked below, then submit again.");
    }

    // A server error while saving: keep everything the user typed so they can try again.
    function showSubmissionFailed() {
        showAlert(
            ALERT_TYPE.FAILURE,
            "Your request wasn’t submitted.",
            "Something went wrong on our end. Your entries are still here, so try submitting again."
        );
        alertBox.focus();
    }

    function showAlert(type, title, body) {
        alertType = type;
        alertTitle.textContent = title;
        alertBody.textContent = body;
        alertBox.hidden = false;
    }

    function hideAlert() {
        alertType = null;
        alertBox.hidden = true;
    }

    // Disables Submit Request while saving so the request can't be sent twice.
    function setSubmitting(isNowSubmitting) {
        isSubmitting = isNowSubmitting;
        submitButton.disabled = isNowSubmitting;
        submitButton.textContent = isNowSubmitting ? "Submitting…" : "Submit Request";
    }

    // As the user fills in a highlighted section, its error clears and the banner count drops.
    function handleSectionInput(section) {
        if (!isSectionMissing(section)) {
            return;
        }
        const { data, reason, duration } = readFormValues();
        const isStillMissing = validate(data, reason, duration).includes(section);

        if (!isStillMissing) {
            setSectionMissing(section, false);
            if (alertType === ALERT_TYPE.MISSING) {
                updateMissingAlert();
            }
        }
    }

    // The duration box only accepts digits.
    function removeNonDigits() {
        const digitsOnly = durationInput.value.replace(/\D/g, "");
        if (digitsOnly !== durationInput.value) {
            durationInput.value = digitsOnly;
        }
    }

    // Copies the request ID (with the shared copyText helper) and briefly shows "Copied".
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


    // =====================================================================
    // Event listeners
    // =====================================================================

    // Submit Request button (and pressing Enter in the number box).
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        submit();
    });

    cancelButton.addEventListener("click", () => cancel());

    // The duration box drops anything that isn't a digit as the user types.
    // (Added before the listeners below, so they see the cleaned-up value.)
    durationInput.addEventListener("input", removeNonDigits);

    // Typing in a highlighted section clears its error once it's filled in.
    allSections.forEach((section) => {
        sectionElements[section].input.addEventListener("input", () => handleSectionInput(section));
    });

    // Header links ask before leaving too, so typed entries aren't lost by accident.
    // Ctrl/Cmd/Shift/middle clicks open a new tab and keep this page, so they are let through.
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
    // When the dialog closes without leaving, focus goes back to the button or link that opened it.
    discardDialog.addEventListener("close", () => {
        if (pendingLeaveTrigger) {
            pendingLeaveTrigger.focus();
        }
    });

    // Confirmation card: copy the ID, or start a new blank request.
    copyButton.addEventListener("click", copyRequestId);
    submitAnotherButton.addEventListener("click", () => {
        viewRequestForm();
        dataInput.focus();
    });


    // =====================================================================
    // Start the page
    // =====================================================================

    // Show the form once we know who is signed in (signed-out visitors go to the login page).
    session.requireUser().then((user) => {
        currentUser = user;
        viewRequestForm();
    });
})(window, document);