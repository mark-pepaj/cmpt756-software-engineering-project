const { createServer } = require("node:http");
const { stat } = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const { resolve, extname, sep } = require("node:path");
const { pipeline } = require("node:stream/promises");
const { createAccessService } = require("./access");
const { connectOrganizationDatabase, createOrganizationReader } = require("./organization-database");
const { createAuthService } = require("./auth");
const { createRequestService } = require("./requests");
const db = require("./db");
const catalog = require("../webpage/requests/shared/data/access-catalog.json");

const siteRoot = resolve(__dirname, "../webpage");
const mediaTypes = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
};
const maxBodySize = 16_384;
const localHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

function json(response, status, value) {
    response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    });
    response.end(JSON.stringify(value));
}

function httpError(status, message) {
    return Object.assign(new Error(message), { status });
}

async function readJson(request) {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] ?? "")) {
        throw httpError(415, "Use Content-Type: application/json.");
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > maxBodySize) {
            request.resume();
            throw httpError(413, "Request body is too large.");
        }
        chunks.push(chunk);
    }
    try {
        const payload = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error();
        return payload;
    } catch {
        throw httpError(400, "Expected a JSON object.");
    }
}

async function servePage(request, response, url) {
    if (request.method !== "GET" && request.method !== "HEAD") {
        throw httpError(405, "Use GET or HEAD.");
    }
    let pathname;
    try {
        pathname = decodeURIComponent(url.pathname);
    } catch {
        throw httpError(400, "Malformed URL.");
    }
    const filePath = resolve(siteRoot, "." + (pathname === "/" ? "/index.html" : pathname));
    const contentType = mediaTypes[extname(filePath)];
    if (!filePath.startsWith(siteRoot + sep) || !contentType) {
        throw httpError(404, "Not found.");
    }
    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) throw httpError(404, "Not found.");
    response.writeHead(200, { "Content-Type": contentType, "Content-Length": info.size, "X-Content-Type-Options": "nosniff" });
    if (request.method === "HEAD") {
        response.end();
        return;
    }
    await pipeline(createReadStream(filePath), response);
}

function authorizeDemoOrigin(request) {
    // This bridge connects the existing mock requester and approver pages to the
    // synthetic organization. Real accounts would be checked by a login service.
    const { host, origin, "sec-fetch-site": fetchSite } = request.headers;
    if (!localHost.test(host ?? "") || (origin && origin !== `http://${host}`) ||
        (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none")) {
        throw httpError(403, "Demo grant management requires the local IDeX origin.");
    }
}

const sessionCookie = "idex_session";

function readSessionId(request) {
    for (const part of (request.headers.cookie ?? "").split(";")) {
        const [name, ...value] = part.trim().split("=");
        if (name === sessionCookie) return value.join("=");
    }
    return null;
}

function sessionCookieHeader(value, maxAgeSeconds) {
    const secure = process.env.COOKIE_SECURE === "true" ? "; Secure" : "";
    return `${sessionCookie}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
}

function requireSameOrigin(request) {
    const { host, origin, "sec-fetch-site": fetchSite } = request.headers;
    if ((origin && origin !== `http://${host}` && origin !== `https://${host}`) ||
        (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none")) {
        throw httpError(403, "Cross-site requests are not allowed.");
    }
}

// Returns the signed-in user ({ userId, firstName, lastName, role, department, email }) or
// throws a 401. Routes that query the users or requests tables should take the user ID from
// here, never from the request body or URL, so nobody can ask for another user's records.
function requireUser(request, auth) {
    const user = auth.getUser(readSessionId(request));
    if (!user) throw httpError(401, "Not signed in.");
    return user;
}

async function handleAuth(request, response, url, auth) {
    const { method } = request;
    if (url.pathname === "/auth/login" && method === "POST") {
        requireSameOrigin(request);
        const { sessionId, user, maxAgeSeconds } = await auth.login(await readJson(request));
        response.setHeader("Set-Cookie", sessionCookieHeader(sessionId, maxAgeSeconds));
        json(response, 200, { user });
        return;
    }
    if (url.pathname === "/auth/signup" && method === "POST") {
        requireSameOrigin(request);
        const { sessionId, user, maxAgeSeconds } = await auth.signup(await readJson(request));
        response.setHeader("Set-Cookie", sessionCookieHeader(sessionId, maxAgeSeconds));
        json(response, 201, { user });
        return;
    }
    if (url.pathname === "/auth/logout" && method === "POST") {
        requireSameOrigin(request);
        auth.logout(readSessionId(request));
        response.writeHead(204, { "Set-Cookie": sessionCookieHeader("", 0), "Cache-Control": "no-store" }).end();
        return;
    }
    if (url.pathname === "/auth/me" && method === "GET") {
        json(response, 200, { user: requireUser(request, auth) });
        return;
    }
    throw httpError(404, "Not found.");
}

async function handleDemo(request, response, url, access) {
    authorizeDemoOrigin(request);
    const { method } = request;
    if (url.pathname === "/demo/access/catalog" && method === "GET") {
        json(response, 200, catalog);
        return;
    }
    if (url.pathname === "/demo/access/grants" && method === "POST") {
        const grant = access.issueAccess(await readJson(request));
        json(response, 201, grant);
        return;
    }
    const grantPath = /^\/demo\/access\/grants\/([a-zA-Z0-9-]+)$/.exec(url.pathname);
    if (grantPath && (method === "GET" || method === "DELETE")) {
        const [, grantId] = grantPath;
        const uid = url.searchParams.get("uid");
        const rid = url.searchParams.get("rid");
        if (method === "GET") {
            const grant = grantId === "sample" ? access.viewSampleAccess(uid, rid) : access.viewAccess(uid, rid, grantId);
            json(response, 200, grant);
        } else {
            if (grantId === "sample") {
                access.revokeSampleAccess(uid, rid);
            } else {
                access.revokeAccess(uid, rid, grantId);
            }
            response.writeHead(204, { "Cache-Control": "no-store" }).end();
        }
        return;
    }
    throw httpError(404, "Not found.");
}

async function handleRequests(request, response, url, auth, requests, access) {
    const user = requireUser(request, auth);
    const review = url.pathname.startsWith("/api/review/requests");
    if (review && user.role !== "Approver") throw httpError(403, "You need an approver account.");
    const base = review ? "/api/review/requests" : "/api/requests";
    const suffix = url.pathname.slice(base.length);
    const { method } = request;
    if (method !== "GET") requireSameOrigin(request);

    if (!suffix && method === "GET") {
        if (review) return json(response, 200, { requests: await requests.list(user.userId, true) });
        // View Requests: getRequests / filterRequests, filtered by the database.
        return json(response, 200, await requests.filterRequests(user.userId, Object.fromEntries(url.searchParams)));
    }
    if (!suffix && method === "POST" && !review) {
        return json(response, 201, { rid: await requests.submit(user.userId, await readJson(request)) });
    }
    const match = /^\/([a-zA-Z0-9_-]+)(?:\/(decision|close|token|can-close))?$/.exec(suffix);
    if (!match) throw httpError(404, "Not found.");
    const [, rid, action] = match;
    if (!action && method === "GET") {
        const result = await requests.details(user.userId, rid, review);
        if (!result) throw httpError(404, "This request could not be found.");
        return json(response, 200, result);
    }
    if (review && action === "decision" && method === "POST") {
        return json(response, 200, await requests.decide(user.userId, rid, await readJson(request), access));
    }
    if (!review && action === "can-close" && method === "GET") {
        return json(response, 200, await requests.canCloseRequest(user.userId, rid));
    }
    if (!review && action === "close" && method === "POST") {
        return json(response, 200, await requests.close(user.userId, rid, await readJson(request)));
    }
    if (!review && action === "token" && method === "GET") {
        const grant = await requests.findGrant(null, user.userId, rid);
        if (!grant) throw httpError(404, "No active API access for this request.");
        const { endpoint, token, expiresAt, accessEndDate, scope } = grant;
        const query = `query ApprovedData {\n  ${scope.dataset} {\n    ${scope.fields.join("\n    ")}\n  }\n}`;
        return json(response, 200, { endpoint, token, expiresAt, accessEndDate, query });
    }
    throw httpError(404, "Not found.");
}

function createApp(
    access = createAccessService(),
    auth = createAuthService({ findUserByEmail: db.findUserByEmail, createUser: db.createUser }),
    requests = createRequestService(),
) {
    const server = createServer(async (request, response) => {
        let url;
        try {
            url = new URL(request.url, "http://localhost");
            if (url.pathname === "/graphql") {
                if (request.method !== "POST") {
                    response.setHeader("Allow", "POST");
                    throw httpError(405, "Send a GraphQL query with POST.");
                }
                const result = await access.queryData(request.headers.authorization, await readJson(request));
                json(response, 200, result);
            } else if (url.pathname.startsWith("/auth/")) {
                await handleAuth(request, response, url, auth);
            } else if (/^\/api\/(?:review\/)?requests(?:\/|$)/.test(url.pathname)) {
                await handleRequests(request, response, url, auth, requests, access);
            } else if (url.pathname.startsWith("/demo/access/")) {
                await handleDemo(request, response, url, access);
            } else {
                await servePage(request, response, url);
            }
        } catch (error) {
            if (response.headersSent) {
                response.destroy();
                return;
            }
            const status = error.status ?? 500;
            if (status === 500) console.error(error);
            const message = error.status ? error.message : "Internal server error.";
            json(response, status, url?.pathname === "/graphql" ? { errors: [{ message }] } :
                { error: message, ...(status === 409 && error.code === "ALREADY_DECIDED" ? { code: error.code } : {}),
                    ...(error.code === "MISSING_SECTIONS" ? { code: error.code, missingSections: error.missingSections } : {}) });
        }
    });
    const expirationScheduler = setInterval(() => {
        access.expireAccess();
        auth.pruneExpired();
    }, 60_000);
    expirationScheduler.unref();
    server.on("close", () => clearInterval(expirationScheduler));
    return server;
}

if (require.main === module) {
    const port = process.env.PORT || 8000;
    const database = connectOrganizationDatabase(process.env.ORG_DATABASE_URL);
    database.on("error", () => console.error("An idle organization database connection failed."));
    const requests = createRequestService();
    const access = createAccessService(Date.now, createOrganizationReader(database),
        process.env.DATABASE_URL ? requests.findGrant : undefined);
    const server = createApp(access, undefined, requests);
    server.on("close", () => {
        database.end();
        db.closePool();
    });
    server.listen(port, "127.0.0.1", () => {
        console.log(`IDeX running at http://127.0.0.1:${port}`);
    });
}

module.exports = { createApp };
