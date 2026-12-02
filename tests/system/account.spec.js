const { test, expect } = require("@playwright/test");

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
    await page.goto("/create_account.html");
    await page.getByLabel("First Name").fill("Nora");
    await page.getByLabel("Last Name").fill("Newcomer");
    await page.getByLabel("Date of Birth").fill("1995-05-05");
    await page.getByLabel("Phone Number").fill("212-555-0199");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Role").selectOption("External Requester");
    await page.getByLabel("Department").fill("Research");
    await page.getByLabel("Password", { exact: true }).fill("a-long-enough-password");
    await page.getByLabel("Confirm Password").fill("a-long-enough-password");
    await page.getByRole("button", { name: "Create Account" }).click();

    await expect(page.getByRole("heading", { name: "Welcome, Nora" })).toBeVisible();
});

test("Logout signs the user out and returns to the login page", async ({ page }) => {
    // A new account, so logging out doesn't end the saved sessions the other tests share.
    await page.goto("/create_account.html");
    await page.getByLabel("First Name").fill("Lola");
    await page.getByLabel("Last Name").fill("Leaving");
    await page.getByLabel("Date of Birth").fill("1995-05-05");
    await page.getByLabel("Phone Number").fill("212-555-0198");
    await page.getByLabel("Email").fill(`logout-user-${Date.now()}@idex.test`);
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
    await page.goto("/create_account.html");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("alert")).toHaveText("Enter your first name.");
});
