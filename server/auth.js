const { randomBytes, createHash } = require("node:crypto");
const { hashPassword, verifyPassword, minPasswordLength } = require("./passwords");

const sessionLifetimeMs = 8 * 60 * 60 * 1000;
const maxFailures = 5;
const lockoutMs = 15 * 60 * 1000;
const maxPasswordLength = 1024;
// Approver accounts can't be created through sign-up.
const signupRoles = ["Internal Requester", "External Requester"];
const internalCompany = "JFM Transportation Inc";
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const phonePattern = /^\+?[\d\s().-]{7,20}$/;

function fingerprint(value) {
    return createHash("sha256").update(value).digest("hex");
}

function authError(message, status) {
    return Object.assign(new Error(message), { status });
}

function publicUser({ user_id, first_name, last_name, role, department, email }) {
    return { userId: user_id, firstName: first_name, lastName: last_name, role, department, email };
}

function requiredText(value, label, maxLength = 100) {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text) throw authError(`Enter your ${label}.`, 400);
    if (text.length > maxLength) throw authError(`Your ${label} must be ${maxLength} characters or fewer.`, 400);
    return text;
}

// Internal requesters and approvers work for JFM; only external requesters name their own company.
function companyFor(role, value) {
    return role === "External Requester" ? requiredText(value, "company name") : internalCompany;
}

// What Manage Account shows: everything the user gave when creating the account, except the password.
function accountDetails({ first_name, last_name, date_of_birth, phone_number, email, role, department, company_name }) {
    return {
        firstName: first_name, lastName: last_name, dateOfBirth: date_of_birth, phoneNumber: phone_number,
        email, role, department, companyName: company_name,
    };
}

function checkPhoneNumber(value) {
    const phoneNumber = requiredText(value, "phone number", 20);
    if (!phonePattern.test(phoneNumber) || phoneNumber.replace(/\D/g, "").length < 7) {
        throw authError("Enter a valid phone number.", 400);
    }
    return phoneNumber;
}

function checkNewPassword(password) {
    if (password.length < minPasswordLength) {
        throw authError(`Use a password of at least ${minPasswordLength} characters.`, 400);
    }
    if (password.length > maxPasswordLength) throw authError("That password is too long.", 400);
}

// Checks the account-creation form and returns the cleaned fields, or throws a 400.
function validateSignup(input, today) {
    const firstName = requiredText(input.firstName, "first name");
    const lastName = requiredText(input.lastName, "last name");

    const dateOfBirth = typeof input.dateOfBirth === "string" ? input.dateOfBirth : "";
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) ? new Date(`${dateOfBirth}T00:00:00Z`) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateOfBirth) {
        throw authError("Enter your date of birth.", 400);
    }
    if (dateOfBirth < "1900-01-01") throw authError("Enter a date of birth in 1900 or later.", 400);
    if (dateOfBirth >= today) throw authError("Enter a date of birth in the past.", 400);

    const phoneNumber = checkPhoneNumber(input.phoneNumber);

    const email = requiredText(input.email, "email address", 320);
    if (!emailPattern.test(email)) throw authError("Enter a valid email address.", 400);

    if (!signupRoles.includes(input.role)) throw authError("Choose a role.", 400);
    const department = requiredText(input.department, "department");
    const companyName = companyFor(input.role, input.companyName);

    const { password } = input;
    if (typeof password !== "string" || !password.trim()) throw authError("Enter a password.", 400);
    checkNewPassword(password);

    return { firstName, lastName, dateOfBirth, phoneNumber, email, role: input.role, department, companyName, password };
}

// findUserByEmail(email) and findUserById(userId) resolve to a users row (including password) or null.
// createUser(fields) inserts a users row and resolves to it; it rejects with status 409 for a taken email.
// updateUser(userId, fields) changes a users row and resolves to it; it rejects with status 409 for a taken email.
function createAuthService({ findUserByEmail, createUser, findUserById, updateUser, now = Date.now }) {
    const sessions = new Map();
    const failures = new Map();
    // Hash a throwaway password once so unknown emails cost the same time as wrong passwords.
    const dummyHash = hashPassword(randomBytes(16).toString("hex"));

    function recordFailure(key) {
        const entry = failures.get(key);
        const current = entry && entry.resetAt > now() ? entry : { count: 0, resetAt: now() + lockoutMs };
        current.count += 1;
        failures.set(key, current);
    }

    async function login({ email, password }) {
        if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password ||
            email.length > 320 || password.length > maxPasswordLength) {
            throw authError("Enter your email and password.", 400);
        }
        const key = email.trim().toLowerCase();
        const entry = failures.get(key);
        if (entry && entry.resetAt > now() && entry.count >= maxFailures) {
            throw authError("Too many failed sign-in attempts. Try again in 15 minutes.", 429);
        }

        const user = await findUserByEmail(key);
        const valid = await verifyPassword(password, user?.password ?? await dummyHash);
        if (!user || !user.password || !valid) {
            recordFailure(key);
            throw authError("Incorrect username or password", 401);
        }
        failures.delete(key);
        return startSession(user);
    }

    function startSession(user) {
        const sessionId = randomBytes(32).toString("base64url");
        const session = { user: publicUser(user), expiresAt: now() + sessionLifetimeMs };
        sessions.set(fingerprint(sessionId), session);
        return { sessionId, user: session.user, maxAgeSeconds: sessionLifetimeMs / 1000 };
    }

    // Creates the account and signs the new user in.
    async function signup(input) {
        if (!input || typeof input !== "object") throw authError("Fill in every field.", 400);
        const today = new Date(now()).toISOString().slice(0, 10);
        const { password, ...fields } = validateSignup(input, today);
        const user = await createUser({ ...fields, email: fields.email.toLowerCase(), passwordHash: await hashPassword(password) });
        return startSession(user);
    }

    // Forgot Password: resolves when a user has this email, or throws a 400 or 404.
    async function findAccount({ email } = {}) {
        const text = typeof email === "string" ? email.trim() : "";
        if (!text || text.length > 320 || !emailPattern.test(text)) throw authError("Enter a valid email address.", 400);
        if (!await findUserByEmail(text.toLowerCase())) throw authError("No IDeX account uses that email.", 404);
    }

    // Manage Account: the signed-in user's details, or a 404 if the account is gone.
    async function getAccount(userId) {
        const row = await findUserById(userId);
        if (!row) throw authError("Your account could not be found.", 404);
        return accountDetails(row);
    }

    // Manage Account's Save: changes the name, phone number, email, department, company (external requesters
    // only) and (if newPassword is filled in) password of the user signed in with sessionId. The current password must be right.
    // A new password signs out the user's other sessions. Resolves to the updated details.
    async function updateAccount(sessionId, input) {
        const user = getUser(sessionId);
        if (!user) throw authError("Not signed in.", 401);
        if (!input || typeof input !== "object") throw authError("Fill in every field.", 400);
        const firstName = requiredText(input.firstName, "first name");
        const lastName = requiredText(input.lastName, "last name");
        const phoneNumber = checkPhoneNumber(input.phoneNumber);
        const email = requiredText(input.email, "email address", 320).toLowerCase();
        if (!emailPattern.test(email)) throw authError("Enter a valid email address.", 400);
        const department = requiredText(input.department, "department");
        const newPassword = typeof input.newPassword === "string" && input.newPassword !== "" ? input.newPassword : null;
        if (newPassword !== null) {
            if (!newPassword.trim()) throw authError("Enter a new password, or leave it blank.", 400);
            checkNewPassword(newPassword);
        }
        const { currentPassword } = input;
        if (typeof currentPassword !== "string" || !currentPassword || currentPassword.length > maxPasswordLength) {
            throw authError("Enter your current password.", 400);
        }

        const key = `account:${user.userId}`;
        const entry = failures.get(key);
        if (entry && entry.resetAt > now() && entry.count >= maxFailures) {
            throw authError("Too many incorrect passwords. Try again in 15 minutes.", 429);
        }
        const row = await findUserById(user.userId);
        if (!row) throw authError("Your account could not be found.", 404);
        if (!await verifyPassword(currentPassword, row.password ?? await dummyHash)) {
            recordFailure(key);
            throw authError("Your current password is incorrect.", 403);
        }
        failures.delete(key);
        // The stored role decides whether the company can change, not anything the browser sends.
        const companyName = companyFor(row.role, input.companyName);

        const passwordHash = newPassword === null ? null : await hashPassword(newPassword);
        const updated = await updateUser(user.userId, {
            firstName, lastName, phoneNumber, email, department, companyName, passwordHash,
        });
        if (!updated) throw authError("Your account could not be found.", 404);

        // Every session for this user shows the new name and email. A new password ends the others.
        const current = fingerprint(sessionId);
        for (const [sessionKey, session] of sessions) {
            if (session.user.userId !== user.userId) continue;
            if (passwordHash && sessionKey !== current) sessions.delete(sessionKey);
            else session.user = publicUser(updated);
        }
        return accountDetails(updated);
    }

    function getUser(sessionId) {
        if (!sessionId) return null;
        const key = fingerprint(sessionId);
        const session = sessions.get(key);
        if (!session) return null;
        if (session.expiresAt <= now()) {
            sessions.delete(key);
            return null;
        }
        return session.user;
    }

    function logout(sessionId) {
        if (sessionId) sessions.delete(fingerprint(sessionId));
    }

    function pruneExpired() {
        const current = now();
        for (const [key, session] of sessions) {
            if (session.expiresAt <= current) sessions.delete(key);
        }
        for (const [key, entry] of failures) {
            if (entry.resetAt <= current) failures.delete(key);
        }
    }

    return { login, signup, findAccount, getAccount, updateAccount, logout, getUser, pruneExpired };
}

module.exports = { createAuthService, signupRoles };
