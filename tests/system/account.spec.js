const { test, expect } = require("../../packages/node_modules/@playwright/test");

test("a wrong email or password shows an error and stays on the login page", async ({ page }) => {
    // Hold the login request, so the button can be checked while the server is working.
    let releaseLogin;
    const loginHeld = new Promise((resolve) => { releaseLogin = resolve; });
    await page.route("**/auth/login", async (route) => {
        await loginHeld;
        await route.continue();
    });

    // An email with no account, so the test accounts never get locked out by failed attempts.
    await page.goto("/");
    await page.getByLabel("Email").fill("nobody@idex.test");
    await page.getByLabel("Password").fill("not-the-right-password");
    const submit = page.locator("#login-submit");
    await submit.click();
    await expect(submit).toHaveText("Logging in…");
    await expect(submit).toBeDisabled();

    releaseLogin();
    await expect(page.getByRole("alert")).toHaveText("Incorrect username or password");
    await expect(page).toHaveURL(/\/$/);
    // The button is ready for another try.
    await expect(submit).toHaveText("Login");
    await expect(submit).toBeEnabled();
});

test("Login explains when IDeX can't be reached and lets the user try again", async ({ page }) => {
    await page.route("**/auth/login", (route) => route.abort());
    await page.goto("/");
    await page.getByLabel("Email").fill("nobody@idex.test");
    await page.getByLabel("Password").fill("not-the-right-password");
    await page.getByRole("button", { name: "Login" }).click();

    await expect(page.getByRole("alert")).toHaveText("Couldn't reach IDeX. Check your connection and try again.");
    await expect(page.locator("#login-submit")).toHaveText("Login");
    await expect(page.locator("#login-submit")).toBeEnabled();
});

test("creating an account signs the new user in", async ({ page }) => {
    const email = `new-user-${Date.now()}@idex.test`;
    await page.goto("/account/create_account.html");
    await page.getByLabel("First Name").fill("Nora");
    await page.getByLabel("Last Name").fill("Newcomer");
    await page.getByLabel("Date of Birth").fill("1995-05-05");
    await page.getByLabel("Phone Number").fill("212-555-0199");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Company").fill("Acme");
    await page.getByLabel("Role").selectOption("External Requester");
    await page.getByLabel("Department").fill("Research");
    await page.getByLabel("Password", { exact: true }).fill("a-long-enough-password");
    await page.getByLabel("Confirm Password").fill("a-long-enough-password");
    await page.getByRole("button", { name: "Create Account" }).click();

    await expect(page.getByRole("heading", { name: "Welcome, Nora" })).toBeVisible();
});

test("Logout signs the user out and returns to the login page", async ({ page }) => {
    // A new account, so logging out doesn't end the saved sessions the other tests share.
    await page.goto("/account/create_account.html");
    await page.getByLabel("First Name").fill("Lola");
    await page.getByLabel("Last Name").fill("Leaving");
    await page.getByLabel("Date of Birth").fill("1995-05-05");
    await page.getByLabel("Phone Number").fill("212-555-0198");
    await page.getByLabel("Email").fill(`logout-user-${Date.now()}@idex.test`);
    await page.getByLabel("Company").fill("Acme");
    await page.getByLabel("Role").selectOption("External Requester");
    await page.getByLabel("Department").fill("Research");
    await page.getByLabel("Password", { exact: true }).fill("a-long-enough-password");
    await page.getByLabel("Confirm Password").fill("a-long-enough-password");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome, Lola" })).toBeVisible();

    await page.getByRole("button", { name: "Logout" }).click();
    await expect(page).toHaveURL(/\/$/);

    // Back can't show Home again from the browser's cache.
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: "Welcome, Lola" })).toBeHidden();

    // The session is gone, so a signed-in page sends the visitor back to the login page.
    await page.goto("/home/home.html");
    await expect(page).toHaveURL(/\/$/);
});

test("account creation explains what's wrong before sending anything", async ({ page }) => {
    await page.goto("/account/create_account.html");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("alert")).toHaveText("Enter your first name.");
});

test("Manage Account shows the sign-up details and saves changes to them", async ({ page }) => {
    // A new account, so changing it doesn't affect the shared test accounts.
    const email = `manage-user-${Date.now()}@idex.test`;
    await page.goto("/account/create_account.html");
    await page.getByLabel("First Name").fill("Mara");
    await page.getByLabel("Last Name").fill("Manager");
    await page.getByLabel("Date of Birth").fill("1994-04-14");
    await page.getByLabel("Phone Number").fill("212-555-0197");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Company").fill("Acme");
    await page.getByLabel("Department").fill("Research");
    await page.getByLabel("Role").selectOption("Internal Requester");
    // Internal requesters always work for JFM, so the company is filled in and locked.
    await expect(page.getByLabel("Company")).toHaveValue("JFM Transportation Inc");
    await expect(page.getByLabel("Company")).not.toBeEditable();
    await page.getByLabel("Password", { exact: true }).fill("a-long-enough-password");
    await page.getByLabel("Confirm Password").fill("a-long-enough-password");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome, Mara" })).toBeVisible();

    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Manage Account" }).click();
    await expect(page.getByRole("heading", { name: "Manage Account" })).toBeVisible();
    for (const text of ["Mara", "Manager", "April 14, 1994", "212-555-0197", email, "JFM Transportation Inc", "Research",
        "Internal Requester"]) {
        await expect(page.locator(".account-fields").getByText(text, { exact: true })).toBeVisible();
    }

    // Edit shows Cancel; Cancel throws the change away. An internal requester's company can't be edited.
    const cancel = page.getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeHidden();
    await page.getByRole("button", { name: "Edit" }).click();
    await expect(cancel).toBeVisible();
    await expect(page.locator("#company-input")).toBeHidden();
    await expect(page.locator("#company-value")).toHaveText("JFM Transportation Inc");
    await page.getByLabel("First Name").fill("Changed");
    await cancel.click();
    await expect(cancel).toBeHidden();
    await expect(page.locator("#first-name-value")).toHaveText("Mara");

    // Saving needs the current password.
    await page.getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("First Name").fill("Marta");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByRole("alert")).toHaveText("Enter your current password to save your changes.");
    await page.getByLabel("Current Password").fill("not-the-right-password");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByRole("alert")).toHaveText("Your current password is incorrect.");

    const newEmail = `renamed-${email}`;
    await page.getByLabel("Phone Number").fill("604-555-0123");
    await page.getByLabel("Email").fill(newEmail);
    await page.getByLabel("Department").fill("Planning");
    await page.getByLabel("New Password", { exact: true }).fill("another-long-password");
    await page.getByLabel("Confirm New Password").fill("another-long-password");
    await page.getByLabel("Current Password").fill("a-long-enough-password");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.locator("#toast")).toHaveText("Your account has been updated.");
    await expect(page.locator("#first-name-value")).toHaveText("Marta");
    await expect(page.locator("#phone-value")).toHaveText("604-555-0123");
    await expect(page.locator("#email-value")).toHaveText(newEmail);
    await expect(page.locator("#department-value")).toHaveText("Planning");
    await expect(cancel).toBeHidden();
    expect(errors).toEqual([]);

    // The new email and password sign in.
    await page.getByRole("button", { name: "Logout" }).click();
    await page.getByLabel("Email").fill(newEmail);
    await page.getByLabel("Password").fill("another-long-password");
    await page.getByRole("button", { name: "Login" }).click();
    await expect(page.getByRole("heading", { name: "Welcome, Marta" })).toBeVisible();
});

test("only external requesters type a company, and they can change it in Manage Account", async ({ page }) => {
    // A new account, so changing it doesn't affect the shared test accounts.
    await page.goto("/account/create_account.html");
    await page.getByLabel("First Name").fill("Ezra");
    await page.getByLabel("Last Name").fill("External");
    await page.getByLabel("Date of Birth").fill("1993-03-13");
    await page.getByLabel("Phone Number").fill("212-555-0196");
    await page.getByLabel("Email").fill(`external-user-${Date.now()}@idex.test`);
    await page.getByLabel("Department").fill("Research");

    // Internal requesters work for JFM; switching to External Requester empties the box for typing.
    const company = page.getByLabel("Company");
    await expect(page.getByLabel("Role").locator("option", { hasText: "Approver" })).toHaveCount(0);
    await page.getByLabel("Role").selectOption("Internal Requester");
    await expect(company).toHaveValue("JFM Transportation Inc");
    await expect(company).not.toBeEditable();
    await page.getByLabel("Role").selectOption("External Requester");
    await expect(company).toHaveValue("");
    await expect(company).toBeEditable();
    await company.fill("Acme");
    await page.getByLabel("Password", { exact: true }).fill("a-long-enough-password");
    await page.getByLabel("Confirm Password").fill("a-long-enough-password");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome, Ezra" })).toBeVisible();

    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Manage Account" }).click();
    await expect(page.locator("#company-value")).toHaveText("Acme");
    await page.getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("Company").fill("");
    await page.getByLabel("Current Password").fill("a-long-enough-password");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByRole("alert")).toHaveText("Enter your company name.");

    await page.getByLabel("Company").fill("Acme Logistics");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.locator("#toast")).toHaveText("Your account has been updated.");
    await expect(page.locator("#company-value")).toHaveText("Acme Logistics");
});
