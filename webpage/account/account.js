/*
 * account.js
 * Runs the Manage Account page.
 *
 * Shows the details the user gave when creating the account (GET /auth/account).
 * Edit switches the page to edit mode, where the first and last names, phone number, email,
 * department, company (external requesters only) and password can be changed: Edit becomes Save Changes and Cancel
 * appears beside it. Internal requesters and approvers always work for JFM, so their company stays fixed. Saving needs the current
 * password (PUT /auth/account). Cancel puts the saved details back and leaves edit mode.
 *
 * Needs: session.js.
 */

(function () {
    "use strict";

    const { session } = window.idex;

    // Same rules the server uses (server/auth.js), so most mistakes are caught before saving.
    const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const PHONE_PATTERN = /^\+?[\d\s().-]{7,20}$/;
    const MIN_PASSWORD_LENGTH = 12;
    const TOAST_DURATION_MS = 2500;

    const form = document.getElementById("account-form");
    const fields = document.getElementById("account-fields");
    const message = document.getElementById("account-message");
    const alertBox = document.getElementById("account-alert");
    const alertTitle = document.getElementById("account-alert-title");
    const editButton = document.getElementById("edit-button");
    const saveButton = document.getElementById("save-button");
    const cancelButton = document.getElementById("cancel-button");
    const toast = document.getElementById("toast");
    const companyLabel = document.getElementById("company-label");
    const companyValue = document.getElementById("company-value");

    const inputs = {
        firstName: document.getElementById("first-name-input"),
        lastName: document.getElementById("last-name-input"),
        phoneNumber: document.getElementById("phone-input"),
        email: document.getElementById("email-input"),
        department: document.getElementById("department-input"),
        companyName: document.getElementById("company-input"),
        newPassword: document.getElementById("new-password-input"),
        confirmPassword: document.getElementById("confirm-password-input"),
        currentPassword: document.getElementById("current-password-input"),
    };

    // The details as last loaded or saved. Cancel puts these back.
    let account = null;

    function canChangeCompany() {
        return account.role === "External Requester";
    }

    function formatDate(isoDate) {
        return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", dateStyle: "long" });
    }

    function showAccount(details) {
        account = details;
        document.getElementById("first-name-value").textContent = details.firstName;
        document.getElementById("last-name-value").textContent = details.lastName;
        document.getElementById("dob-value").textContent = formatDate(details.dateOfBirth);
        document.getElementById("phone-value").textContent = details.phoneNumber;
        document.getElementById("email-value").textContent = details.email;
        document.getElementById("department-value").textContent = details.department;
        companyValue.textContent = details.companyName;
        document.getElementById("role-value").textContent = details.role;
    }

    function showError(text, input) {
        alertTitle.textContent = text;
        alertBox.hidden = false;
        if (input) {
            input.classList.add("is-invalid");
            input.setAttribute("aria-invalid", "true");
            input.focus();
        } else {
            alertBox.focus();
        }
    }

    function clearErrors() {
        alertBox.hidden = true;
        Object.values(inputs).forEach((input) => {
            input.classList.remove("is-invalid");
            input.removeAttribute("aria-invalid");
        });
    }

    function showToast(text) {
        toast.textContent = text;
        toast.classList.add("is-visible");
        window.setTimeout(() => toast.classList.remove("is-visible"), TOAST_DURATION_MS);
    }

    // Switches between view mode (details as text, Edit) and edit mode (inputs, Cancel and Save Changes).
    function setEditing(editing) {
        clearErrors();
        form.classList.toggle("is-editing", editing);
        form.querySelectorAll("[data-view-only]").forEach((element) => { element.hidden = editing; });
        form.querySelectorAll("[data-edit-only]").forEach((element) => { element.hidden = !editing; });
        editButton.hidden = editing;
        saveButton.hidden = !editing;
        cancelButton.hidden = !editing;
        const editingCompany = editing && canChangeCompany();
        companyValue.hidden = editingCompany;
        inputs.companyName.hidden = !editingCompany;
        companyLabel.classList.toggle("is-locked", !canChangeCompany());

        inputs.firstName.value = account.firstName;
        inputs.lastName.value = account.lastName;
        inputs.phoneNumber.value = account.phoneNumber;
        inputs.email.value = account.email;
        inputs.department.value = account.department;
        inputs.companyName.value = account.companyName;
        inputs.newPassword.value = "";
        inputs.confirmPassword.value = "";
        inputs.currentPassword.value = "";
        if (editing) inputs.firstName.focus();
        else editButton.focus();
    }

    // The first thing that would stop the save, as { input, text }, or null when the form is ready.
    function firstProblem() {
        if (!inputs.firstName.value.trim()) return { input: inputs.firstName, text: "Enter your first name." };
        if (!inputs.lastName.value.trim()) return { input: inputs.lastName, text: "Enter your last name." };
        const phoneNumber = inputs.phoneNumber.value.trim();
        if (!PHONE_PATTERN.test(phoneNumber) || phoneNumber.replace(/\D/g, "").length < 7) {
            return { input: inputs.phoneNumber, text: "Enter a valid phone number." };
        }
        if (!EMAIL_PATTERN.test(inputs.email.value.trim())) return { input: inputs.email, text: "Enter a valid email address." };
        if (!inputs.department.value.trim()) return { input: inputs.department, text: "Enter your department." };
        if (canChangeCompany() && !inputs.companyName.value.trim()) {
            return { input: inputs.companyName, text: "Enter your company name." };
        }
        const newPassword = inputs.newPassword.value;
        if (newPassword && newPassword.length < MIN_PASSWORD_LENGTH) {
            return { input: inputs.newPassword, text: `Use a new password of at least ${MIN_PASSWORD_LENGTH} characters.` };
        }
        if (newPassword !== inputs.confirmPassword.value) {
            return { input: inputs.confirmPassword, text: "The new passwords don't match." };
        }
        if (!inputs.currentPassword.value) {
            return { input: inputs.currentPassword, text: "Enter your current password to save your changes." };
        }
        return null;
    }

    async function save(event) {
        event.preventDefault();
        clearErrors();
        const problem = firstProblem();
        if (problem) {
            showError(problem.text, problem.input);
            return;
        }

        saveButton.disabled = true;
        cancelButton.disabled = true;
        try {
            const response = await window.fetch("/auth/account", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    firstName: inputs.firstName.value,
                    lastName: inputs.lastName.value,
                    phoneNumber: inputs.phoneNumber.value,
                    email: inputs.email.value,
                    department: inputs.department.value,
                    companyName: inputs.companyName.value,
                    newPassword: inputs.newPassword.value,
                    currentPassword: inputs.currentPassword.value,
                }),
            });
            const body = await response.json().catch(() => null);
            if (response.status === 401) {
                window.location.assign("/");
                return;
            }
            if (!response.ok) {
                const field = { 403: inputs.currentPassword, 409: inputs.email }[response.status];
                if (response.status === 403) inputs.currentPassword.value = "";
                showError(body?.error || "Your changes couldn't be saved. Try again later.", field);
                return;
            }
            showAccount(body.account);
            setEditing(false);
            showToast("Your account has been updated.");
        } catch {
            showError("Couldn't reach IDeX. Check your connection and try again.");
        } finally {
            saveButton.disabled = false;
            cancelButton.disabled = false;
        }
    }

    async function loadAccount() {
        try {
            const response = await window.fetch("/auth/account", { cache: "no-store" });
            const body = await response.json().catch(() => null);
            if (response.status === 401) {
                window.location.assign("/");
                return;
            }
            if (!response.ok) throw new Error(body?.error);
            showAccount(body.account);
            message.hidden = true;
            fields.hidden = false;
            editButton.disabled = false;
        } catch {
            message.hidden = true;
            showError("We couldn't load your account. Refresh the page to try again.");
        }
    }

    editButton.addEventListener("click", () => setEditing(true));
    cancelButton.addEventListener("click", () => setEditing(false));
    form.addEventListener("submit", save);

    session.requireUser().then(loadAccount);
})();
