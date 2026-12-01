const { test, expect } = require("@playwright/test");

test("a wrong email or password shows an error and stays on the login page", async ({ page }) => {
    // An email with no account, so the test accounts never get locked out by failed attempts.
    await page.goto("/");
    await page.getByLabel("Email").fill("nobody@idex.test");
    await page.getByLabel("Password").fill("not-the-right-password");
    await page.getByRole("button", { name: "Login" }).click();

    await expect(page.getByRole("alert")).toHaveText("Incorrect username or password");
    await expect(page).toHaveURL(/\/$/);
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

    await expect(page.getByRole("heading", { name: "Welcome back, Nora" })).toBeVisible();
});

test("account creation explains what's wrong before sending anything", async ({ page }) => {
    await page.goto("/create_account.html");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByRole("alert")).toHaveText("Enter your first name.");
});
