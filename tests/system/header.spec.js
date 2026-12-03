const { test, expect } = require("@playwright/test");
const { REQUESTER, APPROVER, openPageAs } = require("./helpers");

// Every signed-in page that shares the header (links, Manage Account and Logout).
const PAGES = [
    { name: "Home", path: "/home/home.html" },
    { name: "Request Data", path: "/requests/request-data/request-data.html" },
    { name: "View Requests", path: "/requests/view-requests/view-requests.html" },
    { name: "Request Details", path: "/requests/view-requests/request-details.html" },
];

for (const { name, path } of PAGES) {
    test(`${name} shows the requester's header and loads without errors`, async ({ browser }) => {
        const page = await openPageAs(browser, REQUESTER);
        const errors = [];
        page.on("console", (message) => {
            if (message.type() === "error") errors.push(message.text());
        });
        page.on("pageerror", (error) => errors.push(error.message));

        await page.goto(path);
        const nav = page.getByRole("navigation", { name: "Main" });
        await expect(nav.getByRole("link")).toHaveText(["Home", "Request Data", "View Requests", "Manage Account"]);

        // The Logout button and its icon load.
        await expect(page.getByRole("button", { name: "Logout" })).toBeVisible();
        const logoutIcon = page.locator("#logout-button img");
        await expect.poll(() => logoutIcon.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);

        // Manage Account says it's coming instead of leaving the page.
        await nav.getByRole("link", { name: "Manage Account" }).click();
        await expect(page.locator("#toast")).toHaveText("Account management is coming soon.");
        await expect(page.locator("#toast")).toHaveClass(/is-visible/);
        await expect(page).toHaveURL(path);

        expect(errors).toEqual([]);
    });

    test(`${name} shows the approver's header`, async ({ browser }) => {
        const page = await openPageAs(browser, APPROVER);
        await page.goto(path);
        const nav = page.getByRole("navigation", { name: "Main" });
        await expect(nav.getByRole("link")).toHaveText(["Home", "Request Submissions", "Manage Account"]);
        await expect(page.getByRole("button", { name: "Logout" })).toBeVisible();
    });
}
