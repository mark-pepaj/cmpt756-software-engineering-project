const { scrypt, randomBytes, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");

const scryptAsync = promisify(scrypt);

// Stored as "scrypt$N$r$p$salt$hash" so the cost can be raised later without
// breaking existing hashes.
const cost = { N: 2 ** 15, r: 8, p: 1 };
const keyLength = 64;
const maxmem = 64 * 1024 * 1024;
const minPasswordLength = 12;

async function hashPassword(password) {
    const salt = randomBytes(16);
    const hash = await scryptAsync(password.normalize("NFKC"), salt, keyLength, { ...cost, maxmem });
    return ["scrypt", cost.N, cost.r, cost.p, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

async function verifyPassword(password, stored) {
    const parts = typeof stored === "string" ? stored.split("$") : [];
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const [, N, r, p] = parts.slice(0, 4).map(Number);
    const salt = Buffer.from(parts[4], "base64url");
    const expected = Buffer.from(parts[5], "base64url");
    if (![N, r, p].every(Number.isSafeInteger) || !expected.length) return false;
    const actual = await scryptAsync(password.normalize("NFKC"), salt, expected.length, { N, r, p, maxmem });
    return timingSafeEqual(actual, expected);
}

module.exports = { hashPassword, verifyPassword, minPasswordLength };
