(function () {
  "use strict";

  const form = document.getElementById("login-form");
  const email = document.getElementById("login-email");
  const password = document.getElementById("login-password");
  const submit = document.getElementById("login-submit");
  const errorMessage = document.getElementById("login-error");

  function showError(message) {
    errorMessage.textContent = message;
    errorMessage.hidden = false;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorMessage.hidden = true;
    if (!email.value.trim() || !password.value) {
      showError("Enter your email and password.");
      return;
    }

    // show that the click worked while the server checks the password
    submit.disabled = true;
    submit.textContent = "Logging in…";
    try {
      const response = await fetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.value.trim(), password: password.value }),
      });
      const body = await response.json().catch(() => null);
      if (response.ok) {
        // when user clicks submit, set the button to "Logging in..." while homepage is loading
        window.location.assign("/home/home.html");
        return;
      }
      showError(body?.error || "Sign-in isn't available right now. Try again later.");
      password.value = "";
      password.focus();
    } catch {
      showError("Couldn't reach IDeX. Check your connection and try again.");
    }
    submit.disabled = false;
    submit.textContent = "Login";
  });
})();
