const { randomBytes, randomUUID, createHash } = require("node:crypto");
const { buildSchema, execute, GraphQLError, parse, validate, getOperationAST } = require("graphql");

const catalog = require("../webpage/requests/shared/data/access-catalog.json");

const datasets = new Map(catalog.datasets.map((dataset) => [dataset.id, dataset]));
const schema = buildSchema(`
    schema { query: Query }
    type Query {
        ${catalog.datasets.map(({ id }) => `${id}: [${id}Row!]!`).join("\n")}
    }
    ${catalog.datasets.map(({ id, fields }) => `
        type ${id}Row {
            ${fields.map((field) => `${field.id}: ${field.type}${field.nullable ? "" : "!"}`).join("\n")}
        }
    `).join("\n")}
`);

function tokenFingerprint(token) {
    return createHash("sha256").update(token).digest("hex");
}

function accessError(message, status = 400) {
    return Object.assign(new Error(message), { status });
}

function validateScope(scope, allowPii) {
    const dataset = datasets.get(scope?.dataset);
    const fields = new Set(Array.isArray(scope?.fields) ? scope.fields : []);
    if (!dataset || !fields.size) throw accessError("Select a dataset and at least one valid permitted field.");
    for (const fieldId of fields) {
        const field = dataset.fields.find(({ id }) => id === fieldId);
        if (!field || (field.pii && !allowPii)) {
            throw accessError("The approved scope contains a field without permission.");
        }
    }
    return { dataset: dataset.id, fields: [...fields] };
}

function createAccessService(now = Date.now, readOrganizationData, findStoredGrant) {
    const grants = new Map();
    const tokenRecords = new Map();
    const sampleGrants = new Map();

    function issueAccess({ uid, rid, expiresAt, scope, allowPii }) {
        const expiration = Date.parse(expiresAt);
        if (typeof uid !== "string" || !uid || typeof rid !== "string" || !rid ||
            typeof expiresAt !== "string" || !Number.isFinite(expiration) || expiration <= now() ||
            typeof allowPii !== "boolean") {
            throw accessError("A requester, request, approved scope and future expiration are required.");
        }
        const approvedScope = validateScope(scope, allowPii);
        const fields = new Set(approvedScope.fields);

        const grantId = randomUUID();
        const token = randomBytes(32).toString("base64url");
        const grant = {
            grantId, token, uid, rid, expiration, allowPii, dataset: approvedScope.dataset, fields,
            expiresAt: new Date(expiration).toISOString(), status: "active",
            query: `query ApprovedData {\n  ${approvedScope.dataset} {\n    ${[...fields].join("\n    ")}\n  }\n}`,
        };
        grants.set(grantId, grant);
        tokenRecords.set(tokenFingerprint(token), { grantId, status: "active" });
        return describeGrant(grant);
    }

    function describeGrant({ grantId, token, expiresAt, query }) {
        return { grantId, token, expiresAt, query };
    }

    function deactivate(grant, status) {
        grant.status = status;
        tokenRecords.get(tokenFingerprint(grant.token)).status = status;
    }

    function expireAccess(currentTime = now()) {
        for (const grant of grants.values()) {
            if (grant.status === "active" && grant.expiration <= currentTime) {
                deactivate(grant, "expired");
            }
        }
    }

    function findOwnedGrant(uid, rid, grantId) {
        const grant = grants.get(grantId);
        if (!grant || grant.uid !== uid || grant.rid !== rid) {
            throw accessError("invalid_access", 403);
        }
        return grant;
    }

    function viewAccess(uid, rid, grantId) {
        expireAccess();
        const grant = findOwnedGrant(uid, rid, grantId);
        if (grant.status !== "active") {
            throw accessError("invalid_access", 403);
        }
        return describeGrant(grant);
    }

    function revokeAccess(uid, rid, grantId) {
        if (!grants.has(grantId)) {
            throw accessError("Grant not found.", 404);
        }
        const grant = findOwnedGrant(uid, rid, grantId);
        deactivate(grant, "revoked");
    }

    function viewSampleAccess(uid, rid) {
        const samples = {
            "REQ-0417": { fields: ["date", "subwaysRidership"], days: 27 },
            "REQ-0362": { fields: ["date", "busesRidership"], days: 50 },
            "REQ-0331": { fields: ["date", "lirrRidership", "metroNorthRidership"], days: 112 },
        };
        const sample = Object.hasOwn(samples, rid) && samples[rid];
        if (uid !== "U-1001" || !sample) {
            throw accessError("invalid_access", 403);
        }
        if (!sampleGrants.has(rid)) {
            const expiration = new Date(now());
            expiration.setDate(expiration.getDate() + sample.days + 1);
            expiration.setHours(0, 0, 0, 0);
            const scope = {
                dataset: "mtaDailyRidership",
                fields: sample.fields,
            };
            const { grantId } = issueAccess({ uid, rid, scope, expiresAt: expiration.toISOString(), allowPii: false });
            sampleGrants.set(rid, grantId);
        }
        return viewAccess(uid, rid, sampleGrants.get(rid));
    }

    function validateToken(authorization) {
        const token = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(authorization ?? "")?.[1];
        const record = token && tokenRecords.get(tokenFingerprint(token));
        const grant = record && grants.get(record.grantId);
        if (!grant || record.status !== "active" || grant.status !== "active") {
            return null;
        }
        if (grant.expiration <= now()) {
            deactivate(grant, "expired");
            return null;
        }
        return grant;
    }

    function authorizeAccess(grant, document, operation) {
        // Check field names, not aliases. Walk fragments (including on the query root)
        // and check even conditional selections before giving the resolver any data.
        const fragments = new Map(document.definitions.filter(({ kind }) => kind === "FragmentDefinition")
            .map((fragment) => [fragment.name.value, fragment.selectionSet]));
        const checkedFragments = new Set();
        const fields = new Set();

        function allows(selectionSet, parent) {
            return selectionSet.selections.every((selection) => {
                if (selection.kind === "FragmentSpread") {
                    const key = `${parent}:${selection.name.value}`;
                    if (checkedFragments.has(key)) return true;
                    checkedFragments.add(key);
                    return allows(fragments.get(selection.name.value), parent);
                }
                if (selection.kind === "InlineFragment") {
                    return allows(selection.selectionSet, parent);
                }
                const field = selection.name.value;
                if (field === "__typename") return true;
                if (parent === "root") {
                    return field === grant.dataset && allows(selection.selectionSet, "row");
                }
                if (!grant.fields.has(field)) return false;
                fields.add(field);
                return true;
            });
        }

        return allows(operation.selectionSet, "root") ? fields : null;
    }

    function queryData(authorization, input) {
        const grant = validateToken(authorization);
        const token = /^Bearer (idex_[A-Za-z0-9_-]{40,2400})$/i.exec(authorization ?? "")?.[1];
        if (grant || !token || !findStoredGrant) return runQuery(grant, input);
        return findStoredGrant(token).then((saved) => {
            const active = saved && Date.parse(saved.expiresAt) > now();
            if (!active) return runQuery(null, input);
            const scope = validateScope(saved.scope, saved.allowPii);
            return runQuery({ dataset: scope.dataset, fields: new Set(scope.fields) }, input);
        });
    }

    function runQuery(grant, { query, operationName, variables }) {
        if (!grant) {
            return { errors: [new GraphQLError("invalid_token", { extensions: { code: "INVALID_TOKEN" } })] };
        }
        if (typeof query !== "string" || (operationName != null && typeof operationName !== "string") ||
            (variables != null && (typeof variables !== "object" || Array.isArray(variables)))) {
            return { errors: [new GraphQLError("Expected a GraphQL query and optional operationName and variables.")] };
        }

        let document;
        try {
            document = parse(query, { maxTokens: 750 });
        } catch (error) {
            return { errors: [error] };
        }
        const errors = validate(schema, document);
        if (errors.length) return { errors };
        const operation = getOperationAST(document, operationName);
        if (!operation) {
            return { errors: [new GraphQLError("Select one GraphQL operation with operationName.")] };
        }
        const fields = authorizeAccess(grant, document, operation);
        if (!fields) {
            return { errors: [new GraphQLError("invalid_access", { extensions: { code: "INVALID_ACCESS" } })] };
        }

        let rows;
        return execute({
            schema, document, operationName, variableValues: variables,
            rootValue: {
                [grant.dataset]: () => {
                    rows ??= Promise.resolve().then(() => {
                        if (!readOrganizationData) throw new Error("Organization database unavailable");
                        return readOrganizationData(grant.dataset, [...fields]);
                    }).catch(() => {
                        throw new GraphQLError("Organization database unavailable.", {
                            extensions: { code: "ORGANIZATION_DATABASE_UNAVAILABLE" },
                        });
                    });
                    return rows;
                },
            },
        });
    }

    return { issueAccess, viewAccess, viewSampleAccess, revokeAccess, revokeSampleAccess(uid, rid) {
        const grantId = sampleGrants.get(rid);
        if (grantId) revokeAccess(uid, rid, grantId);
    }, expireAccess, queryData, validateScope };
}

module.exports = { createAccessService };
