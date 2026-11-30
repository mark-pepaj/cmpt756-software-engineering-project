const { createServer } = require("node:http");
const { stat } = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const { resolve, extname, sep } = require("node:path");
const { pipeline } = require("node:stream/promises");
const { createAccessService } = require("./access");
const { connectOrganizationDatabase, createOrganizationReader } = require("./organization-database");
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

function createApp(access = createAccessService()) {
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
            const message = error.status ? error.message : "Internal server error.";
            json(response, status, url?.pathname === "/graphql" ? { errors: [{ message }] } : { error: message });
        }
    });
    const expirationScheduler = setInterval(() => access.expireAccess(), 60_000);
    expirationScheduler.unref();
    server.on("close", () => clearInterval(expirationScheduler));
    return server;
}

if (require.main === module) {
    const port = process.env.PORT || 8000;
    const database = connectOrganizationDatabase(process.env.ORG_DATABASE_URL);
    database.on("error", () => console.error("An idle organization database connection failed."));
    const access = createAccessService(Date.now, createOrganizationReader(database));
    const server = createApp(access);
    server.on("close", () => database.end());
    server.listen(port, "127.0.0.1", () => {
        console.log(`IDeX running at http://127.0.0.1:${port}`);
    });
}

module.exports = { createApp };
