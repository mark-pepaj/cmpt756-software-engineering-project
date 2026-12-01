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

// findStoredGrant(token) resolves to the approved grant saved with that token
// ({ scope, allowPii, expiresAt }), or null when no Approved request has it.
function createAccessService(now = Date.now, readOrganizationData, findStoredGrant) {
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

    // Runs a GraphQL query with the token from "Authorization: Bearer <token>".
    // An unknown, closed or expired token gets an invalid_token error.
    async function queryData(authorization, input) {
        const token = /^Bearer (idex_[A-Za-z0-9_-]{40,2400})$/i.exec(authorization ?? "")?.[1];
        const saved = token && findStoredGrant ? await findStoredGrant(token) : null;
        if (!saved || !(Date.parse(saved.expiresAt) > now())) return runQuery(null, input);
        const scope = validateScope(saved.scope, saved.allowPii);
        return runQuery({ dataset: scope.dataset, fields: new Set(scope.fields) }, input);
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

    return { queryData, validateScope };
}

module.exports = { createAccessService };
