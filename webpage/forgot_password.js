(function () {
  "use strict";

  const form = document.getElementById("forgot-password-form");
  const email = document.getElementById("email");
  const submit = document.getElementById("forgot-password-submit");
  const errorMessage = document.getElementById("forgot-password-error");
  const successMessage = document.getElementById("forgot-password-success");
  // Same rule the server uses (server/auth.js).
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function showError(message, field) {
    errorMessage.textContent = message;
    errorMessage.hidden = false;
    (field || errorMessage).focus();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorMessage.hidden = true;
    successMessage.hidden = true;
    const value = email.value.trim();
    if (!value) return showError("Enter your email.", email);
    if (!emailPattern.test(value)) return showError("Enter a valid email address.", email);

    submit.disabled = true;
    try {
      const response = await fetch("/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: value }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        showError(body?.error || "Password reset isn't available right now. Try again later.", email);
        return;
      }
      successMessage.textContent = "We found your account. Ask your IDeX administrator to reset your password.";
      successMessage.hidden = false;
    } catch {
      showError("Couldn't reach IDeX. Check your connection and try again.");
    } finally {
      submit.disabled = false;
    }
  });
})();
