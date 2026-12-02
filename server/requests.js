/*
 * server/requests.js
 * The "Request Manager" from the sequence diagrams: reads and changes rows in the requests table.
 *
 * How it works:
 *   server/index.js calls createRequestService() once and gets back the functions listed at the
 *   bottom (list, filterRequests, canCloseRequest, details, submit, decide, close, findGrant).
 *   Its handleRequests() calls one of them for each /api/requests route, passing the signed-in
 *   user's ID (uid) from the session cookie, so a user can only reach their own requests.
 *
 *   Every SQL statement uses placeholders ($1, $2, ...) with the values passed separately.
 *   The database fills them in safely, so text a user typed can never change the SQL itself.
 *
 *   When something is wrong, a function throws an error made by requestError(). index.js sends
 *   its status (for example 400 or 409) and message back to the browser as JSON.
 */

const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");
const { getPool } = require("./db");

// The columns every query reads. "::text" sends the dates back as "YYYY-MM-DD" text.
const columns = `request_id, user_id, status, data, reason, duration_amount, duration_unit,
    date_of_request::text, access_end_date::text, decline_reason, close_reason,
    assigned_approver_id, api_token`;
const units = new Set(["days", "weeks", "months"]);
const statuses = ["Submitted", "Approved", "Declined", "Completed"];
const datePattern = /^\d{4}-\d{2}-\d{2}$/;   // "YYYY-MM-DD"

// An error that index.js turns into an HTTP answer: status (400, 404, 409...), the message to
// show, and an optional code the browser can check (such as "MISSING_SECTIONS").
function requestError(status, message, code) {
    return Object.assign(new Error(message), { status, code });
}

// Required text: returns it without spaces at the ends, or throws a 400 with the given message
// when it is missing or only spaces.
function text(value, message) {
    if (typeof value !== "string" || !value.trim()) throw requestError(400, message);
    return value.trim();
}

// A whole number from 1 to 999 of days, weeks or months.
// "duration?.amount" gives undefined instead of an error when no duration was sent at all.
function isValidDuration(duration) {
    return Number.isInteger(duration?.amount) && duration.amount >= 1 && duration.amount <= 999 && units.has(duration.unit);
}

// The approver's duration when approving (used by decide): returns it, or throws a 400.
function validDuration(duration) {
    if (!isValidDuration(duration)) {
        throw requestError(400, "Enter a duration between 1 and 999 days, weeks, or months.");
    }
    return duration;
}

// When approved access ends: "now" plus the duration, as an ISO date and time (used by decide).
// For months it moves to the same day of the month, or the month's last day if that day
// doesn't exist (for example, January 31 plus 1 month is February 28 or 29).
function expiresOn({ amount, unit }, now) {
    const expiry = new Date(now);
    if (unit === "months") {
        const day = expiry.getUTCDate();
        expiry.setUTCDate(1);
        expiry.setUTCMonth(expiry.getUTCMonth() + amount + 1, 0);
        expiry.setUTCDate(Math.min(day, expiry.getUTCDate()));
    } else {
        expiry.setUTCDate(expiry.getUTCDate() + amount * (unit === "weeks" ? 7 : 1));
    }
    return expiry.toISOString();
}

// Request Validation: returns the sections that are missing ([] when the form is complete).
// The names ("data", "reason", "duration") match the form sections in request-data.js.
function validate(data, reason, duration) {
    const missing = [];
    if (typeof data !== "string" || data.trim() === "") missing.push("data");
    if (typeof reason !== "string" || reason.trim() === "") missing.push("reason");
    if (!isValidDuration(duration)) missing.push("duration");
    return missing;
}

// True when the "data needed" text mentions personal information (names, emails, phone numbers...),
// so the approver is asked to decide whether it may be released. \b matches whole words only,
// and the "i" at the end ignores upper/lower case.
function containsPii(data) {
    return /\b(?:pii|personal(?:ly identifiable)?|names?|e[- ]?mails?|phone|addresses?|salary|salaries|passport|ssn|contact|payment|license plates?)\b/i.test(data);
}

// The existing schema stores the bearer in api_token. Seal the approved scope with it
// so GraphQL can recover it after a restart without trusting client-supplied fields.
function encodeGrant(saved, key) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const payload = Buffer.concat([cipher.update(JSON.stringify(saved), "utf8"), cipher.final()]);
    return "idex_" + Buffer.concat([iv, cipher.getAuthTag(), payload]).toString("base64url");
}

// The reverse of encodeGrant: unlocks a token and returns what was sealed in it, or null when the
// token is missing, not an IDeX token, or was changed (AES-GCM refuses a changed token).
function decodeGrant(token, key) {
    if (!key || !token?.startsWith("idex_")) return null;
    try {
        const buffer = Buffer.from(token.slice(5), "base64url");
        const decipher = createDecipheriv("aes-256-gcm", key, buffer.subarray(0, 12));
        decipher.setAuthTag(buffer.subarray(12, 28));
        const payload = Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]);
        return JSON.parse(payload.toString("utf8"));
    } catch {
        return null;
    }
}

// query runs SQL on the database by default. The unit tests pass in a fake query function
// instead, so they can check the functions without a real database.
// tokenKey (from the .env file) is the secret used to seal API tokens: 64 hex characters.
function createRequestService(query = (sql, params) => getPool().query(sql, params), tokenKey = process.env.REQUEST_TOKEN_KEY) {
    const key = /^[a-f0-9]{64}$/i.test(tokenKey ?? "") ? Buffer.from(tokenKey, "hex") : null;

    // Turns a database row (column names like date_of_request) into the request object the pages
    // use (names like date; see the top of data-request.js), and adds what the token holds.
    function serialize(row) {
        const saved = decodeGrant(row.api_token, key);
        const decision = saved?.decision ?? (row.decline_reason ? {
            explanation: row.decline_reason, approverId: row.assigned_approver_id, piiStatus: "not-released",
        } : null);
        return {
            rid: row.request_id, uid: row.user_id, status: row.status, data: row.data, reason: row.reason,
            date: row.date_of_request, duration: { amount: row.duration_amount, unit: row.duration_unit },
            accessEndDate: row.access_end_date, declineReason: row.decline_reason, closeReason: row.close_reason,
            containsPii: containsPii(row.data), decision, accessGrant: saved?.grant,
            notification: saved && { rid: row.request_id, uid: row.user_id, status: row.status, date: decision.date },
        };
    }

    // Which requests user $1 can see: their own, or (for an approver reviewing) the ones they can decide.
    function visibleTo(review) {
        return review ? "(assigned_approver_id IS NULL OR assigned_approver_id = $1)" : "user_id = $1";
    }

    // Every request the user can see, newest first (the Home page and the approver's list).
    async function list(uid, review) {
        const { rows } = await query(`SELECT ${columns} FROM public.requests WHERE ${visibleTo(review)}
            ORDER BY date_of_request DESC, request_id DESC`, [uid]);
        return rows.map(serialize);
    }

    // View Requests: the user's requests that match the filters, newest first.
    // With no filters at all, that is every one of the user's requests (getRequests).
    // options = { searchRid, statusFilter, startDate, endDate } from the address; empty ones are skipped.
    // Each filter that is used adds one condition and one value. The condition's placeholder
    // number is the value's position in params ($2, $3, ...), which is why params.length is used.
    // Bad values are refused with a 400 before anything reaches the database.
    async function filterRequests(uid, options) {
        const conditions = ["user_id = $1"];
        const params = [uid];

        if (options.statusFilter) {
            if (!statuses.includes(options.statusFilter)) throw requestError(400, "Choose a valid status.");
            params.push(options.statusFilter);
            conditions.push(`status = $${params.length}`);
        }
        if (options.searchRid) {
            // ILIKE with % on both sides finds IDs that contain the text, ignoring upper/lower case
            // (so "421" finds "REQ-0421").
            params.push(`%${options.searchRid}%`);
            conditions.push(`request_id ILIKE $${params.length}`);
        }
        if (options.startDate) {
            if (!datePattern.test(options.startDate)) throw requestError(400, "Enter the From date as YYYY-MM-DD.");
            params.push(options.startDate);
            conditions.push(`date_of_request >= $${params.length}`);
        }
        if (options.endDate) {
            if (!datePattern.test(options.endDate)) throw requestError(400, "Enter the To date as YYYY-MM-DD.");
            params.push(options.endDate);
            conditions.push(`date_of_request <= $${params.length}`);
        }

        const { rows } = await query(`SELECT ${columns} FROM public.requests
            WHERE ${conditions.join(" AND ")}
            ORDER BY date_of_request DESC, request_id DESC`, params);
        // totalCount: how many requests the user has in all, for "Showing 3 of 10 requests".
        const { rows: [count] } = await query(
            "SELECT count(*)::int AS total FROM public.requests WHERE user_id = $1", [uid]);
        return { requests: rows.map(serialize), totalCount: count.total };
    }

    // Close Request "Checking" step: getStatus(UID, RID), then Allowed or not.
    // Only Submitted and Approved requests can be closed. Someone else's request is "not found" (404).
    async function canCloseRequest(uid, rid) {
        const { rows: [row] } = await query(
            "SELECT status FROM public.requests WHERE user_id = $1 AND request_id = $2", [uid, rid]);
        if (!row) throw requestError(404, "This request could not be found.");
        return { isAllowed: row.status === "Submitted" || row.status === "Approved", status: row.status };
    }

    // View Details: getDetails(UID, RID). Null when the user can't see a request with that ID.
    async function details(uid, rid, review) {
        const requesterColumn = review ? `, (
            SELECT json_build_object('firstName', u.first_name, 'lastName', u.last_name, 'department', u.department)
            FROM public.users AS u WHERE u.user_id = requests.user_id
        ) AS requester` : "";
        const { rows: [row] } = await query(`SELECT ${columns}${requesterColumn} FROM public.requests
            WHERE ${visibleTo(review)} AND request_id = $2`, [uid, rid]);
        if (!row) return null;
        const request = serialize(row);
        return review ? { ...request, requester: row.requester } : request;
    }

    // Request Data: validate the form, then saveRequest. Returns the new request ID,
    // or throws MISSING_SECTIONS with the sections to highlight.
    async function submit(uid, input) {
        const { data, reason, duration } = input;
        const missingSections = validate(data, reason, duration);
        if (missingSections.length > 0) {
            throw Object.assign(requestError(400, "Some required sections are empty.", "MISSING_SECTIONS"), { missingSections });
        }
        // Saving: the database fills in the new request ID, the status Submitted and today's date
        // by default, and RETURNING sends the new ID back.
        const { rows: [row] } = await query(`INSERT INTO public.requests
            (user_id, data, reason, duration_amount, duration_unit)
            VALUES ($1, $2, $3, $4, $5) RETURNING request_id`, [uid, data.trim(), reason.trim(), duration.amount, duration.unit]);
        return row.request_id;
    }

    // Approver's decision on a Submitted request: Approved (with a duration, the data scope and,
    // if needed, permission for personal data) or Declined (with an explanation).
    // Approving also creates the sealed API token. The UPDATE only changes the request while it is
    // still Submitted, so if two approvers decide at once, only the first one counts (409 for the other).
    async function decide(uid, rid, input, access) {
        const request = await details(uid, rid, true);
        if (!request) throw requestError(404, "This request could not be found.");
        if (request.status !== "Submitted") throw requestError(409, "This request has already been decided or closed.", "ALREADY_DECIDED");
        const explanation = text(input.explanation, "Enter a decision explanation.");
        const { status, piiStatus, scope } = input;
        if (status !== "Approved" && status !== "Declined") throw requestError(400, "Select approval or denial.");

        const now = new Date();
        const approved = status === "Approved";
        const saved = { status, decision: { explanation, approverId: uid, piiStatus: approved ? piiStatus : "not-released", date: now.toISOString() } };
        let token = null;
        if (approved) {
            if (!["none", "excluded", "authorized"].includes(piiStatus) ||
                (request.containsPii && piiStatus === "none") ||
                (piiStatus === "authorized" && input.piiConfirmed !== true)) {
                throw requestError(400, "Resolve the PII requirement before approving this request.");
            }
            if (!key) throw requestError(503, "The request token key is not configured.");
            if (Buffer.byteLength(explanation) > 1000) throw requestError(400, "Enter a shorter approval explanation.");
            const duration = validDuration(input.duration);
            const expiresAt = expiresOn(duration, now);
            const allowPii = piiStatus === "authorized";
            const approvedScope = access.validateScope(scope, allowPii);
            saved.grant = { scope: approvedScope, duration, expiresAt, allowPii };
            token = encodeGrant(saved, key);
        }

        const { rows: [row] } = await query(`UPDATE public.requests SET status = $3, assigned_approver_id = $1,
            decline_reason = $4, access_end_date = $5, api_endpoint = $6, api_token = $7
            WHERE request_id = $2 AND status = 'Submitted'
                AND (assigned_approver_id IS NULL OR assigned_approver_id = $1)
            RETURNING ${columns}`, [uid, rid, status, approved ? null : explanation,
            saved.grant?.expiresAt.slice(0, 10) ?? null, approved ? "/graphql" : null, token]);
        if (!row) throw requestError(409, "This request has already been decided or closed.", "ALREADY_DECIDED");
        return { ...serialize(row), requester: request.requester };
    }

    // Close Request: close(UID, RID, reason) sets the status to Completed.
    // Throws 400 when the reason is empty, or 409 when the request is already Completed or Declined.
    // Closing also removes the access end date, endpoint and token, so API access stops at once.
    // The status check is part of the UPDATE itself, so a request can't be closed twice;
    // when no row matched, RETURNING gives nothing back and the 409 is thrown.
    async function close(uid, rid, input) {
        const reason = text(input.reason, "Enter a reason for closing the request.");
        const { rows: [row] } = await query(`UPDATE public.requests SET status = 'Completed',
            close_reason = $3, access_end_date = NULL, api_endpoint = NULL, api_token = NULL
            WHERE user_id = $1 AND request_id = $2 AND status IN ('Submitted', 'Approved')
            RETURNING ${columns}`, [uid, rid, reason]);
        if (!row) throw requestError(409, "This request cannot be closed.");
        return serialize(row);
    }

    // The active API access for an Approved request, or null when there is none or it has expired.
    // Found either by token (when the GraphQL API receives a query) or by user and request ID
    // (when Request Details asks for the token).
    async function findGrant(token, uid, rid) {
        const owned = uid != null;
        const filter = owned ? "user_id = $1 AND request_id = $2" : "api_token = $1";
        const { rows: [row] } = await query(`SELECT api_token, api_endpoint, access_end_date::text FROM public.requests
            WHERE ${filter} AND status = 'Approved' AND api_token IS NOT NULL`,
        owned ? [uid, rid] : [token]);
        const grant = decodeGrant(row?.api_token, key)?.grant;
        if (!grant || !(Date.parse(grant.expiresAt) > Date.now())) return null;
        return { ...grant, token: row.api_token, endpoint: row.api_endpoint, accessEndDate: row.access_end_date };
    }

    // The functions server/index.js can call.
    return { list, filterRequests, canCloseRequest, details, submit, decide, close, findGrant };
}

module.exports = { createRequestService };
