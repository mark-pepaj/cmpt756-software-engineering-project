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
const loginPage = "/account/index.html";
const publicPages = new Set([loginPage, "/account/create_account.html", "/account/forgot_password.html"]);

function json(response, status, value) { // Sends a JSON response with the given status.
    response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    });
    response.end(JSON.stringify(value));
}

function httpError(status, message) { // Creates an error with an HTTP status.
    return Object.assign(new Error(message), { status });
}

async function readJson(request) { // Reads and validates a JSON request body.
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

async function servePage(request, response, url, auth) { // Serves site files and checks sessions for protected pages.
    if (request.method !== "GET" && request.method !== "HEAD") {
        throw httpError(405, "Use GET or HEAD.");
    }
    let pathname;
    try {
        pathname = decodeURIComponent(url.pathname);
    } catch {
        throw httpError(400, "Malformed URL.");
    }
    if (pathname === "/") pathname = loginPage;
    const filePath = resolve(siteRoot, "." + pathname);
    const contentType = mediaTypes[extname(filePath)];
    if (!filePath.startsWith(siteRoot + sep) || !contentType) {
        throw httpError(404, "Not found.");
    }
    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) throw httpError(404, "Not found.");
    if (pathname === loginPage) {
        db.wakeUp();
    }
    const signedInPage = extname(filePath) === ".html" && !publicPages.has(pathname);
    if (signedInPage && !auth.getUser(readSessionId(request))) {
        response.writeHead(302, { Location: "/", "Cache-Control": "no-store" }).end();
        return;
    }
    response.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": info.size,
        "X-Content-Type-Options": "nosniff",
        ...(signedInPage ? { "Cache-Control": "no-store" } : {}),
    });
    if (request.method === "HEAD") {
        response.end();
        return;
    }
    await pipeline(createReadStream(filePath), response);
}

const sessionCookie = "idex_session";

function readSessionId(request) { // Extracts the session ID from the request cookies.
    for (const part of (request.headers.cookie ?? "").split(";")) {
        const [name, ...value] = part.trim().split("=");
        if (name === sessionCookie) return value.join("=");
    }
    return null;
}

function sessionCookieHeader(value, maxAgeSeconds) { // Formats the session cookie.
    const secure = process.env.COOKIE_SECURE === "true" ? "; Secure" : "";
    return `${sessionCookie}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
}

function requireSameOrigin(request) { // Rejects cross-site requests.
    const { host, origin, "sec-fetch-site": fetchSite } = request.headers;
    if ((origin && origin !== `http://${host}` && origin !== `https://${host}`) ||
        (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none")) {
        throw httpError(403, "Cross-site requests are not allowed.");
    }
}

function requireUser(request, auth) { // Returns the signed-in user or throws a 401.
    const user = auth.getUser(readSessionId(request));
    if (!user) throw httpError(401, "Not signed in.");
    return user;
}

async function handleAuth(request, response, url, auth) { // Handles authentication and account routes.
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
    if (url.pathname === "/auth/forgot-password" && method === "POST") {
        requireSameOrigin(request);
        await auth.findAccount(await readJson(request));
        response.writeHead(204, { "Cache-Control": "no-store" }).end();
        return;
    }
    if (url.pathname === "/auth/logout" && method === "POST") {
        requireSameOrigin(request);
        auth.logout(readSessionId(request));
        response.writeHead(204, { "Set-Cookie": sessionCookieHeader("", 0), "Cache-Control": "no-store" }).end();
        return;
    }
    if (url.pathname === "/auth/account" && method === "GET") {
        json(response, 200, { account: await auth.getAccount(requireUser(request, auth).userId) });
        return;
    }
    if (url.pathname === "/auth/account" && method === "PUT") {
        requireSameOrigin(request);
        requireUser(request, auth);
        json(response, 200, { account: await auth.updateAccount(readSessionId(request), await readJson(request)) });
        return;
    }
    if (url.pathname === "/auth/me" && method === "GET") {
        json(response, 200, { user: requireUser(request, auth) });
        return;
    }
    throw httpError(404, "Not found.");
}

async function handleRequests(request, response, url, auth, requests, access) { // Handles data request and review routes.
    const user = requireUser(request, auth);
    const review = url.pathname.startsWith("/api/review/requests");
    if (review && user.role !== "Approver") throw httpError(403, "You need an approver account.");
    const base = review ? "/api/review/requests" : "/api/requests";
    const suffix = url.pathname.slice(base.length);
    const { method } = request;
    if (method !== "GET") requireSameOrigin(request);

    if (!suffix && method === "GET") {
        if (review) return json(response, 200, { requests: await requests.list(user.userId, true) });
        return json(response, 200, await requests.filterRequests(user.userId, Object.fromEntries(url.searchParams)));
    }
    if (!suffix && method === "POST" && !review) {
        return json(response, 201, { rid: await requests.submit(user.userId, await readJson(request)) });
    }
    const match = /^\/([a-zA-Z0-9_-]+)(?:\/(decision|close|token|can-close|revoke))?$/.exec(suffix);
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
    if (review && action === "revoke" && method === "POST") {
        return json(response, 200, await requests.close(user.userId, rid, await readJson(request), true));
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
    auth = createAuthService({
        findUserByEmail: db.findUserByEmail, createUser: db.createUser, findUserById: db.findUserById, updateUser: db.updateUser,
    }),
    requests = createRequestService(),
) { // Creates the HTTP server and wires up its services.
    const server = createServer(async (request, response) => { // Dispatches HTTP requests and handles errors.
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
            } else {
                await servePage(request, response, url, auth);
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
    const sessionCleanup = setInterval(() => auth.pruneExpired(), 60_000);
    sessionCleanup.unref();
    server.on("close", () => clearInterval(sessionCleanup));
    return server;
}

if (require.main === module) {
    const port = process.env.PORT || 8000;
    const database = connectOrganizationDatabase(process.env.ORG_DATABASE_URL);
    database.on("error", () => console.error("An idle organization database connection failed."));
    const requests = createRequestService();
    const access = createAccessService(Date.now, createOrganizationReader(database), requests.findGrant);
    const server = createApp(access, undefined, requests);
    server.on("close", () => { // Closes both database pools.
        database.end();
        db.closePool();
    });
    server.listen(port, "127.0.0.1", () => { // Logs the server address and warms the user database.
        console.log(`IDeX running at http://127.0.0.1:${port}`);
        db.wakeUp();
    });
}

module.exports = { createApp };
