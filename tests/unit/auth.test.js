const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createAuthService } = require("../../server/auth");
const { createAccessService } = require("../../server/access");
const { hashPassword, verifyPassword } = require("../../server/passwords");
const { createApp } = require("../../server/index");

const password = "correct horse battery";

async function makeUsers() {
    const row = {
        user_id: "6f1c1d1e-0000-4000-8000-000000000001", first_name: "Ada", last_name: "Example",
        role: "Approver", department: "Data Office", email: "Ada@Example.org", password: await hashPassword(password),
    };
    const noPassword = { ...row, user_id: "6f1c1d1e-0000-4000-8000-000000000002", email: "new@example.org", password: null };
    const rows = [row, noPassword];
    return async (email) => rows.find((user) => user.email.toLowerCase() === email.toLowerCase()) ?? null;
}

test("password hashes verify only the original password", async () => {
    const stored = await hashPassword(password);
    assert.match(stored, /^scrypt\$32768\$8\$1\$/);
    assert.equal(await verifyPassword(password, stored), true);
    assert.equal(await verifyPassword("wrong password", stored), false);
    assert.equal(await verifyPassword(password, null), false);
    assert.equal(await verifyPassword(password, "plaintext"), false);
});

test("login accepts the right password case-insensitively by email and hides the hash", async () => {
    const auth = createAuthService({ findUserByEmail: await makeUsers() });
    const { sessionId, user } = await auth.login({ email: " ada@example.org ", password });
    assert.equal(user.role, "Approver");
    assert.equal(user.password, undefined);
    assert.deepEqual(auth.getUser(sessionId), user);
    auth.logout(sessionId);
    assert.equal(auth.getUser(sessionId), null);
});

test("wrong passwords, unknown emails and unset passwords get the same error", async () => {
    const auth = createAuthService({ findUserByEmail: await makeUsers() });
    for (const attempt of [
        { email: "ada@example.org", password: "wrong password" },
        { email: "nobody@example.org", password },
        { email: "new@example.org", password },
    ]) {
        await assert.rejects(auth.login(attempt), { status: 401, message: "Incorrect username or password" });
    }
    await assert.rejects(auth.login({ email: "ada@example.org" }), { status: 400 });
});

test("repeated failures lock the email out until the window passes", async () => {
    let time = Date.parse("2026-01-01T00:00:00Z");
    const auth = createAuthService({ findUserByEmail: await makeUsers(), now: () => time });
    for (let i = 0; i < 5; i += 1) {
        await assert.rejects(auth.login({ email: "ada@example.org", password: "nope" }), { status: 401 });
    }
    await assert.rejects(auth.login({ email: "ADA@example.org", password }), { status: 429 });
    time += 15 * 60 * 1000 + 1;
    assert.ok((await auth.login({ email: "ada@example.org", password })).sessionId);
});

test("sessions expire after eight hours", async () => {
    let time = Date.parse("2026-01-01T00:00:00Z");
    const auth = createAuthService({ findUserByEmail: await makeUsers(), now: () => time });
    const { sessionId } = await auth.login({ email: "ada@example.org", password });
    time += 8 * 60 * 60 * 1000;
    assert.equal(auth.getUser(sessionId), null);
});

test("HTTP login sets an HttpOnly session cookie that /auth/me and logout honour", async (t) => {
    const auth = createAuthService({ findUserByEmail: await makeUsers() });
    const server = createApp(createAccessService(), auth);
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (route, body, headers = {}) => fetch(base + route, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
    });

    const failed = await post("/auth/login", { email: "ada@example.org", password: "wrong password" });
    assert.equal(failed.status, 401);
    assert.equal((await failed.json()).error, "Incorrect username or password");
    assert.equal((await post("/auth/login", { email: "ada@example.org", password }, {
        Origin: "https://other.example",
    })).status, 403);
    assert.equal((await fetch(base + "/auth/me")).status, 401);

    const response = await post("/auth/login", { email: "ada@example.org", password });
    assert.equal(response.status, 200);
    assert.equal((await response.clone().json()).user.userId, "6f1c1d1e-0000-4000-8000-000000000001");
    const setCookie = response.headers.get("set-cookie");
    assert.match(setCookie, /^idex_session=[\w-]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800$/);
    const cookie = setCookie.split(";")[0];

    const me = await fetch(base + "/auth/me", { headers: { Cookie: cookie } });
    assert.equal(me.status, 200);
    assert.deepEqual((await me.json()).user, (await response.json()).user);

    const logout = await post("/auth/logout", {}, { Cookie: cookie });
    assert.equal(logout.status, 204);
    assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
    assert.equal((await fetch(base + "/auth/me", { headers: { Cookie: cookie } })).status, 401);
});

test("signed-in pages send signed-out visitors to the login page before showing anything", async (t) => {
    const auth = createAuthService({ findUserByEmail: await makeUsers() });
    const server = createApp(createAccessService(), auth);
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const open = (path, headers = {}) => fetch(base + path, { headers, redirect: "manual" });

    const signedOut = await open("/home/home.html");
    assert.equal(signedOut.status, 302);
    assert.equal(signedOut.headers.get("location"), "/");
    assert.equal((await open("/home/home.html", { Cookie: "idex_session=expired-or-made-up" })).status, 302);

    // The login and sign-up pages, and the files they load, stay open to everyone.
    assert.equal((await open("/")).status, 200);
    assert.equal((await open("/account/index.html")).status, 200);
    assert.equal((await open("/account/create_account.html")).status, 200);
    assert.equal((await open("/account/forgot_password.html")).status, 200);
    assert.equal((await open("/requests/shared/css/common.css")).status, 200);

    const login = await fetch(base + "/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "ada@example.org", password }),
    });
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const signedIn = await open("/home/home.html", { Cookie: cookie });
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.headers.get("cache-control"), "no-store");
});

function makeSignupStore() {
    const rows = [];
    return {
        rows,
        findUserByEmail: async (email) => rows.find((user) => user.email === email.toLowerCase()) ?? null,
        createUser: async ({ passwordHash, firstName, lastName, dateOfBirth, phoneNumber, email, role, department, companyName }) => {
            if (rows.some((user) => user.email === email.toLowerCase())) {
                throw Object.assign(new Error("An account with that email already exists."), { status: 409 });
            }
            const row = {
                user_id: `6f1c1d1e-0000-4000-8000-00000000010${rows.length}`, first_name: firstName, last_name: lastName,
                date_of_birth: dateOfBirth, phone_number: phoneNumber, email, role, department, company_name: companyName,
                password: passwordHash,
            };
            rows.push(row);
            return row;
        },
    };
}

const signupForm = {
    firstName: " Grace ", lastName: "Hopper", dateOfBirth: "1990-12-09", phoneNumber: "212-555-0199",
    email: "Grace.Hopper@Example.org", role: "External Requester", department: "Audit",
    companyName: " Harborline Freight Co. ", password,
};

test("signup stores a hashed password, signs the user in, and the new account can log in", async () => {
    const store = makeSignupStore();
    const auth = createAuthService({ ...store, now: () => Date.parse("2026-11-30T12:00:00Z") });
    const { sessionId, user } = await auth.signup(signupForm);
    assert.deepEqual(user, {
        userId: store.rows[0].user_id, firstName: "Grace", lastName: "Hopper",
        role: "External Requester", department: "Audit", email: "grace.hopper@example.org",
    });
    assert.deepEqual(auth.getUser(sessionId), user);
    assert.equal(store.rows[0].date_of_birth, "1990-12-09");
    assert.equal(store.rows[0].company_name, "Harborline Freight Co.");
    assert.equal(await verifyPassword(password, store.rows[0].password), true);
    assert.equal((await auth.login({ email: "grace.hopper@example.org", password })).user.userId, user.userId);
    await assert.rejects(auth.signup({ ...signupForm, email: "GRACE.hopper@example.org" }), { status: 409 });
});

test("signup rejects missing or invalid fields", async () => {
    const store = makeSignupStore();
    const auth = createAuthService({ ...store, now: () => Date.parse("2026-11-30T12:00:00Z") });
    for (const [change, message] of [
        [{ firstName: "  " }, "Enter your first name."],
        [{ lastName: undefined }, "Enter your last name."],
        [{ dateOfBirth: "1990-02-30" }, "Enter your date of birth."],
        [{ dateOfBirth: "2026-11-30" }, "Enter a date of birth in the past."],
        [{ phoneNumber: "call me" }, "Enter a valid phone number."],
        [{ email: "not-an-email" }, "Enter a valid email address."],
        [{ role: "Admin" }, "Choose a role."],
        [{ role: "Approver" }, "Choose a role."],
        [{ department: "" }, "Enter your department."],
        [{ companyName: " " }, "Enter your company name."],
        [{ password: "pass123" }, "Use a password of at least 12 characters."],
        [{ password: " ".repeat(12) }, "Enter a password."],
        [{ dateOfBirth: "1899-12-31" }, "Enter a date of birth in 1900 or later."],
    ]) {
        await assert.rejects(auth.signup({ ...signupForm, ...change }), { status: 400, message });
    }
    assert.equal(store.rows.length, 0);
});

test("internal requesters sign up with the JFM company name, whatever they send", async () => {
    const store = makeSignupStore();
    const auth = createAuthService({ ...store, now: () => Date.parse("2026-11-30T12:00:00Z") });
    await auth.signup({ ...signupForm, role: "Internal Requester", companyName: "Somewhere Else" });
    await auth.signup({ ...signupForm, email: "internal@example.org", role: "Internal Requester", companyName: undefined });
    assert.deepEqual(store.rows.map((row) => [row.role, row.company_name]), [
        ["Internal Requester", "JFM Transportation Inc"],
        ["Internal Requester", "JFM Transportation Inc"],
    ]);
});

test("HTTP signup returns 201 with a session cookie and 409 for a taken email", async (t) => {
    const auth = createAuthService(makeSignupStore());
    const server = createApp(createAccessService(), auth);
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const signup = (body, headers = {}) => fetch(base + "/auth/signup", {
        method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    });

    assert.equal((await signup(signupForm, { Origin: "https://other.example" })).status, 403);
    const response = await signup(signupForm);
    assert.equal(response.status, 201);
    const cookie = response.headers.get("set-cookie").split(";")[0];
    const me = await fetch(base + "/auth/me", { headers: { Cookie: cookie } });
    assert.equal((await me.json()).user.email, "grace.hopper@example.org");

    const duplicate = await signup(signupForm);
    assert.equal(duplicate.status, 409);
    assert.equal((await duplicate.json()).error, "An account with that email already exists.");
});

test("HTTP forgot-password accepts only an email that belongs to a user", async (t) => {
    const auth = createAuthService({ findUserByEmail: await makeUsers() });
    const server = createApp(createAccessService(), auth);
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (body) => fetch(base + "/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });

    assert.equal((await post({ email: " ADA@example.org " })).status, 204);
    assert.equal((await post({ email: "new@example.org" })).status, 204);
    const unknown = await post({ email: "nobody@example.org" });
    assert.equal(unknown.status, 404);
    assert.equal((await unknown.json()).error, "No IDeX account uses that email.");
    assert.equal((await post({ email: "not-an-email" })).status, 400);
    assert.equal((await post({})).status, 400);
});

// Users for Manage Account: findUserById and updateUser over an in-memory list, like the users table.
async function makeAccountStore() {
    const rows = [
        {
            user_id: "6f1c1d1e-0000-4000-8000-000000000201", first_name: "Ada", last_name: "Example",
            date_of_birth: "1990-12-09", phone_number: "212-555-0199", role: "External Requester",
            department: "Audit", company_name: "Harborline Freight Co.", email: "ada@example.org",
            password: await hashPassword(password),
        },
        {
            user_id: "6f1c1d1e-0000-4000-8000-000000000202", first_name: "Bo", last_name: "Taken",
            date_of_birth: "1991-01-01", phone_number: "212-555-0100", role: "Internal Requester",
            department: "Planning", company_name: "JFM Transportation Inc", email: "taken@example.org",
            password: await hashPassword(password),
        },
    ];
    const strip = ({ password: _, ...row }) => row;
    return {
        rows,
        findUserByEmail: async (email) => rows.find((user) => user.email === email.toLowerCase()) ?? null,
        findUserById: async (id) => rows.find((user) => user.user_id === id) ?? null,
        updateUser: async (id, { firstName, lastName, phoneNumber, email, department, companyName, passwordHash }) => {
            if (rows.some((user) => user.email === email && user.user_id !== id)) {
                throw Object.assign(new Error("Another account already uses that email."), { status: 409 });
            }
            const row = rows.find((user) => user.user_id === id);
            if (!row) return null;
            Object.assign(row, {
                first_name: firstName, last_name: lastName, phone_number: phoneNumber, email, department,
                company_name: companyName,
            }, passwordHash ? { password: passwordHash } : {});
            return strip(row);
        },
    };
}

const accountEdit = {
    firstName: "Ada", lastName: "Example", phoneNumber: "212-555-0199", email: "ada@example.org", department: "Audit",
    companyName: "Harborline Freight Co.", currentPassword: password,
};

test("Manage Account shows what was given at sign-up, without the password", async () => {
    const store = await makeAccountStore();
    const auth = createAuthService(store);
    assert.deepEqual(await auth.getAccount(store.rows[0].user_id), {
        firstName: "Ada", lastName: "Example", dateOfBirth: "1990-12-09", phoneNumber: "212-555-0199",
        email: "ada@example.org", role: "External Requester", department: "Audit", companyName: "Harborline Freight Co.",
    });
    await assert.rejects(auth.getAccount("6f1c1d1e-0000-4000-8000-000000000999"), { status: 404 });
});

test("saving account changes needs the current password and updates the session", async () => {
    const store = await makeAccountStore();
    const auth = createAuthService(store);
    const { sessionId } = await auth.login({ email: "ada@example.org", password });

    await assert.rejects(auth.updateAccount(sessionId, { ...accountEdit, currentPassword: "" }),
        { status: 400, message: "Enter your current password." });
    await assert.rejects(auth.updateAccount(sessionId, { ...accountEdit, firstName: "Grace", currentPassword: "wrong password" }),
        { status: 403, message: "Your current password is incorrect." });
    assert.equal(store.rows[0].first_name, "Ada");

    const account = await auth.updateAccount(sessionId, {
        ...accountEdit, firstName: " Grace ", lastName: "Hopper", phoneNumber: " (604) 555-0123 ",
        email: "Grace@Example.org", department: " Data Office ", companyName: " Silverleaf Analytics LLC ",
    });
    assert.deepEqual(account, {
        firstName: "Grace", lastName: "Hopper", dateOfBirth: "1990-12-09", phoneNumber: "(604) 555-0123",
        email: "grace@example.org", role: "External Requester", department: "Data Office",
        companyName: "Silverleaf Analytics LLC",
    });
    const { firstName, lastName, email, department } = auth.getUser(sessionId);
    assert.deepEqual([firstName, lastName, email, department], ["Grace", "Hopper", "grace@example.org", "Data Office"]);
    assert.ok((await auth.login({ email: "grace@example.org", password })).sessionId);
});

test("saving account changes rejects bad fields and a taken email", async () => {
    const store = await makeAccountStore();
    const auth = createAuthService(store);
    const { sessionId } = await auth.login({ email: "ada@example.org", password });
    for (const [change, status, message] of [
        [{ firstName: " " }, 400, "Enter your first name."],
        [{ lastName: undefined }, 400, "Enter your last name."],
        [{ email: "not-an-email" }, 400, "Enter a valid email address."],
        [{ phoneNumber: "call me" }, 400, "Enter a valid phone number."],
        [{ phoneNumber: "" }, 400, "Enter your phone number."],
        [{ department: "  " }, 400, "Enter your department."],
        [{ companyName: "" }, 400, "Enter your company name."],
        [{ newPassword: "short" }, 400, "Use a password of at least 12 characters."],
        [{ newPassword: " ".repeat(12) }, 400, "Enter a new password, or leave it blank."],
        [{ email: "TAKEN@example.org" }, 409, "Another account already uses that email."],
    ]) {
        await assert.rejects(auth.updateAccount(sessionId, { ...accountEdit, ...change }), { status, message });
    }
    await assert.rejects(auth.updateAccount("made-up-session", accountEdit), { status: 401 });
});

test("internal requesters keep the JFM company name, whatever they send", async () => {
    const store = await makeAccountStore();
    const auth = createAuthService(store);
    const { sessionId } = await auth.login({ email: "taken@example.org", password });
    const account = await auth.updateAccount(sessionId, {
        ...accountEdit, email: "taken@example.org", companyName: "Somewhere Else",
    });
    assert.equal(account.companyName, "JFM Transportation Inc");
    assert.equal(store.rows[1].company_name, "JFM Transportation Inc");
});

test("a new password works, ends the user's other sessions and keeps this one", async () => {
    const store = await makeAccountStore();
    const auth = createAuthService(store);
    const { sessionId } = await auth.login({ email: "ada@example.org", password });
    const other = (await auth.login({ email: "ada@example.org", password })).sessionId;
    const someoneElse = (await auth.login({ email: "taken@example.org", password })).sessionId;

    await auth.updateAccount(sessionId, { ...accountEdit, newPassword: "a brand new password" });
    assert.ok(auth.getUser(sessionId));
    assert.equal(auth.getUser(other), null);
    assert.ok(auth.getUser(someoneElse));
    await assert.rejects(auth.login({ email: "ada@example.org", password }), { status: 401 });
    assert.ok((await auth.login({ email: "ada@example.org", password: "a brand new password" })).sessionId);
});

test("repeated wrong current passwords lock account changes for 15 minutes", async () => {
    let time = Date.parse("2026-01-01T00:00:00Z");
    const store = await makeAccountStore();
    const auth = createAuthService({ ...store, now: () => time });
    const { sessionId } = await auth.login({ email: "ada@example.org", password });
    for (let i = 0; i < 5; i += 1) {
        await assert.rejects(auth.updateAccount(sessionId, { ...accountEdit, currentPassword: "nope" }), { status: 403 });
    }
    await assert.rejects(auth.updateAccount(sessionId, accountEdit), { status: 429 });
    time += 15 * 60 * 1000 + 1;
    assert.equal((await auth.updateAccount(sessionId, accountEdit)).firstName, "Ada");
});

test("HTTP /auth/account needs a signed-in, same-origin user", async (t) => {
    const store = await makeAccountStore();
    const auth = createAuthService(store);
    const server = createApp(createAccessService(), auth);
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const { sessionId } = await auth.login({ email: "ada@example.org", password });
    const cookie = `idex_session=${sessionId}`;
    const put = (body, headers = {}) => fetch(base + "/auth/account", {
        method: "PUT", headers: { "Content-Type": "application/json", Cookie: cookie, ...headers }, body: JSON.stringify(body),
    });

    assert.equal((await fetch(base + "/auth/account")).status, 401);
    const shown = await fetch(base + "/auth/account", { headers: { Cookie: cookie } });
    assert.equal(shown.status, 200);
    assert.equal((await shown.json()).account.phoneNumber, "212-555-0199");

    assert.equal((await put({ ...accountEdit, lastName: "Changed" }, { Origin: "https://other.example" })).status, 403);
    assert.equal((await put({ ...accountEdit, lastName: "Changed" }, { Cookie: "" })).status, 401);
    const saved = await put({ ...accountEdit, lastName: "Changed" });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).account.lastName, "Changed");
    const me = await fetch(base + "/auth/me", { headers: { Cookie: cookie } });
    assert.equal((await me.json()).user.lastName, "Changed");
});
