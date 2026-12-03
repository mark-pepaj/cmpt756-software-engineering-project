const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");
const { getPool } = require("./db");

const columns = `request_id, user_id, status, data, reason, duration_amount, duration_unit,
    date_of_request::text, access_end_date::text, decline_reason, close_reason,
    assigned_approver_id, api_token`;

// Looks up a user’s profile and includes their email for requester review.
function profileColumn(userIdColumn, includeEmail = false) {
    return `(
        SELECT json_build_object('firstName', u.first_name, 'lastName', u.last_name, 'department', u.department${includeEmail ? ", 'email', u.email" : ""})
        FROM public.users AS u WHERE u.user_id = requests.${userIdColumn}
    )`;
}
const reviewProfiles = `, ${profileColumn("user_id", true)} AS requester, ${profileColumn("assigned_approver_id")} AS approver`;
const units = new Set(["days", "weeks", "months"]);
const statuses = ["Submitted", "Approved", "Declined", "Completed"];
const datePattern = /^\d{4}-\d{2}-\d{2}$/;   // "YYYY-MM-DD"

function requestError(status, message, code) {
    return Object.assign(new Error(message), { status, code });
}

function text(value, message) {
    if (typeof value !== "string" || !value.trim()) throw requestError(400, message);
    return value.trim();
}

function isValidDuration(duration) {
    return Number.isInteger(duration?.amount) && duration.amount >= 1 && duration.amount <= 999 && units.has(duration.unit);
}

function validDuration(duration) {
    if (!isValidDuration(duration)) {
        throw requestError(400, "Enter a duration between 1 and 999 days, weeks, or months.");
    }
    return duration;
}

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

function validate(data, reason, duration) {
    const missing = [];
    if (typeof data !== "string" || data.trim() === "") missing.push("data");
    if (typeof reason !== "string" || reason.trim() === "") missing.push("reason");
    if (!isValidDuration(duration)) missing.push("duration");
    return missing;
}

function encodeGrant(saved, key) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const payload = Buffer.concat([cipher.update(JSON.stringify(saved), "utf8"), cipher.final()]);
    return "idex_" + Buffer.concat([iv, cipher.getAuthTag(), payload]).toString("base64url");
}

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

function createRequestService(query = (sql, params) => getPool().query(sql, params), tokenKey = process.env.REQUEST_TOKEN_KEY) {
    const key = /^[a-f0-9]{64}$/i.test(tokenKey ?? "") ? Buffer.from(tokenKey, "hex") : null;

    function serialize(row) {
        const saved = decodeGrant(row.api_token, key);
        const decision = saved?.decision ?? (row.decline_reason ? {
            explanation: row.decline_reason, approverId: row.assigned_approver_id,
        } : null);
        return {
            rid: row.request_id, uid: row.user_id, status: row.status, data: row.data, reason: row.reason,
            date: row.date_of_request, duration: { amount: row.duration_amount, unit: row.duration_unit },
            accessEndDate: row.access_end_date, declineReason: row.decline_reason, closeReason: row.close_reason,
            decision, accessGrant: saved?.grant,
            notification: saved && { rid: row.request_id, uid: row.user_id, status: row.status, date: decision.date },
        };
    }

    function visibleTo(review) {
        return review ? "(assigned_approver_id IS NULL OR assigned_approver_id = $1)" : "user_id = $1";
    }

    // Every request the user can see, newest first (the Home page and the approver's list).
    async function list(uid, review) {
        const { rows } = await query(`SELECT ${columns} FROM public.requests WHERE ${visibleTo(review)}
            ORDER BY date_of_request DESC, request_id DESC`, [uid]);
        return rows.map(serialize);
    }

    // The user can view requests that match the filters, newest first.
    // If no filter is applied then every request is given.
    // Each filter that is used adds one condition and one value.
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
        const { rows: [count] } = await query(
            "SELECT count(*)::int AS total FROM public.requests WHERE user_id = $1", [uid]);
        return { requests: rows.map(serialize), totalCount: count.total };
    }

    // The status is checked using the function getStatus(UID, RID), then Allowed or not.
    // Only Submitted and Approved requests can be closed. Someone else's request is "not found" (404).
    async function canCloseRequest(uid, rid) {
        const { rows: [row] } = await query(
            "SELECT status FROM public.requests WHERE user_id = $1 AND request_id = $2", [uid, rid]);
        if (!row) throw requestError(404, "This request could not be found.");
        return { isAllowed: row.status === "Submitted" || row.status === "Approved", status: row.status };
    }

    // Request details are found using getDetails(UID, RID). Null when the user can't see a request with that ID.
    async function details(uid, rid, review) {
        const profiles = review ? reviewProfiles : "";
        const { rows: [row] } = await query(`SELECT ${columns}${profiles} FROM public.requests
            WHERE ${visibleTo(review)} AND request_id = $2`, [uid, rid]);
        if (!row) return null;
        const request = serialize(row);
        return review ? { ...request, requester: row.requester, approver: row.approver } : request;
    }

    // Validates the form and then runs saveRequest. Returns the new request ID or throws MISSING_SECTIONS with the sections to highlight.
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

    // Records an approval with a duration and data scope, or a denial with an explanation.
    // Approving also creates the sealed API token. The UPDATE only changes the request while it is
    // still Submitted, so if two approvers decide at once, only the first one counts (409 for the other).
    async function decide(uid, rid, input, access) {
        const request = await details(uid, rid, true);
        if (!request) throw requestError(404, "This request could not be found.");
        if (request.status !== "Submitted") throw requestError(409, "This request has already been decided or closed.", "ALREADY_DECIDED");
        const explanation = text(input.explanation, "Enter a decision explanation.");
        const { status, scope } = input;
        if (status !== "Approved" && status !== "Declined") throw requestError(400, "Select approval or denial.");

        const now = new Date();
        const approved = status === "Approved";
        const saved = { status, decision: { explanation, approverId: uid, date: now.toISOString() } };
        let token = null;
        if (approved) {
            if (!key) throw requestError(503, "The request token key is not configured.");
            if (Buffer.byteLength(explanation) > 1000) throw requestError(400, "Enter a shorter approval explanation.");
            const duration = validDuration(input.duration);
            const expiresAt = expiresOn(duration, now);
            const approvedScope = access.validateScope(scope);
            saved.grant = { scope: approvedScope, duration, expiresAt };
            token = encodeGrant(saved, key);
        }

        const { rows: [row] } = await query(`UPDATE public.requests SET status = $3, assigned_approver_id = $1,
            decline_reason = $4, access_end_date = $5, api_endpoint = $6, api_token = $7
            WHERE request_id = $2 AND status = 'Submitted'
                AND (assigned_approver_id IS NULL OR assigned_approver_id = $1)
            RETURNING ${columns}, ${profileColumn("assigned_approver_id")} AS approver`, [uid, rid, status, approved ? null : explanation,
            saved.grant?.expiresAt.slice(0, 10) ?? null, approved ? "/graphql" : null, token]);
        if (!row) throw requestError(409, "This request has already been decided or closed.", "ALREADY_DECIDED");
        return { ...serialize(row), requester: request.requester, approver: row.approver };
    }

    // Close Request: close(UID, RID, reason) sets the status to Completed.
    // Throws 400 when the reason is empty, or 409 when the request is already Completed or Declined.
    // Closing also removes the access end date, endpoint and token, so API access stops at once.
    // Approvers can also revoke access to approved requests they can review.
    async function close(uid, rid, input, review = false) {
        const reason = text(input.reason, review ? "Enter a reason for revoking access." : "Enter a reason for closing the request.");
        const eligibleStatus = review ? "status = 'Approved'" : "status IN ('Submitted', 'Approved')";
        const profiles = review ? reviewProfiles : "";
        const { rows: [row] } = await query(`UPDATE public.requests SET status = 'Completed',
            close_reason = $3, access_end_date = NULL, api_endpoint = NULL, api_token = NULL
            WHERE ${visibleTo(review)} AND request_id = $2 AND ${eligibleStatus}
            RETURNING ${columns}${profiles}`, [uid, rid, reason]);
        if (!row) throw requestError(409, review ? "Access can no longer be revoked for this request." : "This request cannot be closed.");
        const request = serialize(row);
        return review ? { ...request, requester: row.requester, approver: row.approver } : request;
    }

    // The active API access for an Approved request, or null when there is none or it has expired.
    // Found either by token (when the GraphQL API receives a query) or by user and request ID (when Request Details asks for the token).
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
