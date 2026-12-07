const { Pool } = require("../packages/node_modules/pg");

let pool;

function getPool() {
    if (!process.env.DATABASE_URL) {
        throw Object.assign(new Error("The user database is not configured."), { status: 503 });
    }
    pool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
    return pool;
}

async function findUserByEmail(email) {
    const { rows } = await getPool().query(
        `SELECT user_id, first_name, last_name, role, department, email, password
         FROM users WHERE lower(email) = lower($1) LIMIT 2`,
        [email],
    );
    // users_email_unique (on lower(email)) should prevent duplicates; if one slips in, refuse to guess.
    return rows.length === 1 ? rows[0] : null;
}

// Resolves to false when no single user has that email.
async function setPassword(email, passwordHash) {
    const user = await findUserByEmail(email);
    if (!user) return false;
    await getPool().query("UPDATE users SET password = $2 WHERE user_id = $1", [user.user_id, passwordHash]);
    return true;
}

// Inserts a user and resolves to the new row (without the password hash).
// Rejects with status 409 when the email is already taken (users_email_unique on lower(email)).
async function createUser({ firstName, lastName, dateOfBirth, phoneNumber, email, role, department, companyName, passwordHash }) {
    try {
        const { rows } = await getPool().query(
            `INSERT INTO users (first_name, last_name, date_of_birth, phone_number, email, role, department, company_name, password)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING user_id, first_name, last_name, role, department, email`,
            [firstName, lastName, dateOfBirth, phoneNumber, email, role, department, companyName, passwordHash],
        );
        return rows[0];
    } catch (error) {
        if (error.code === "23505") {
            throw Object.assign(new Error("An account with that email already exists."), { status: 409 });
        }
        throw error;
    }
}

const accountColumns = `user_id, first_name, last_name, date_of_birth::text AS date_of_birth, phone_number,
    role, department, company_name, email`;

// One user's account details and password hash, for Manage Account. Resolves to null when there's no such user.
async function findUserById(userId) {
    const { rows: [row] } = await getPool().query(
        `SELECT ${accountColumns}, password FROM users WHERE user_id = $1`,
        [userId],
    );
    return row ?? null;
}

// Changes a user's name, phone number, email, department and company, and their password hash when one is given.
// Resolves to the updated row (without the password hash), or null when there's no such user.
// Rejects with status 409 when another account has the email.
async function updateUser(userId, { firstName, lastName, phoneNumber, email, department, companyName, passwordHash }) {
    try {
        const { rows: [row] } = await getPool().query(
            `UPDATE users SET first_name = $2, last_name = $3, phone_number = $4, email = $5, department = $6,
                company_name = $7, password = coalesce($8, password)
             WHERE user_id = $1
             RETURNING ${accountColumns}`,
            [userId, firstName, lastName, phoneNumber, email, department, companyName, passwordHash ?? null],
        );
        return row ?? null;
    } catch (error) {
        if (error.code === "23505") {
            throw Object.assign(new Error("Another account already uses that email."), { status: 409 });
        }
        throw error;
    }
}

// Opens a connection without waiting for it, which wakes the database if Neon has put it
// to sleep. Called when the login page loads, so the database is ready by the time the
// user presses Login.
function wakeUp() {
    if (!process.env.DATABASE_URL) return;
    getPool().query("SELECT 1").catch(() => console.error("Couldn't reach the user database."));
}

async function closePool() {
    await pool?.end();
    pool = undefined;
}

module.exports = { getPool, findUserByEmail, findUserById, setPassword, createUser, updateUser, wakeUp, closePool };
