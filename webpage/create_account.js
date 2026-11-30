(function () {
  "use strict";

  const form = document.getElementById("create-account-form");
  const submit = document.getElementById("create-account-submit");
  const errorMessage = document.getElementById("create-account-error");
  const password = document.getElementById("password");
  const confirmPassword = document.getElementById("confirm-password");
  const dateOfBirth = document.getElementById("dob");
  // Same rule the server uses (server/auth.js), so "a@b" is caught before submitting.
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  dateOfBirth.max = new Date().toISOString().slice(0, 10);

  function showError(message, field) {
    errorMessage.textContent = message;
    errorMessage.hidden = false;
    (field || errorMessage).focus?.();
    if (!field) errorMessage.scrollIntoView({ block: "nearest" });
  }

  function firstProblem() {
    for (const field of form.querySelectorAll("input[required], select[required]")) {
      if (!field.value.trim()) {
        const label = form.querySelector(`label[for="${field.id}"]`).textContent;
        return { field, message: `Enter your ${label.toLowerCase()}.` };
      }
    }
    if (!emailPattern.test(form.elements.email.value.trim())) {
      return { field: form.elements.email, message: "Enter a valid email address." };
    }
    if (password.value.length < 12) {
      return { field: password, message: "Use a password of at least 12 characters." };
    }
    if (password.value !== confirmPassword.value) {
      return { field: confirmPassword, message: "The passwords don't match." };
    }
    return null;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorMessage.hidden = true;
    const problem = firstProblem();
    if (problem) {
      showError(problem.message, problem.field);
      return;
    }

    const fields = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    try {
      const response = await fetch("/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        showError(body?.error || "Account creation isn't available right now. Try again later.");
        return;
      }
      window.location.assign("home/home.html");
    } catch {
      showError("Couldn't reach IDeX. Check your connection and try again.");
    } finally {
      submit.disabled = false;
    }
  });
})();
