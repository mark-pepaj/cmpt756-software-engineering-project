const { buildSchema, execute, GraphQLError, parse, validate, getOperationAST } = require("../packages/node_modules/graphql"); // initalize functions from graphql librarty

const catalog = require("../webpage/requests/shared/data/access-catalog.json"); // loads access catalog which contains list datasets and data fields available in idex

const datasets = new Map(catalog.datasets.map((dataset) => [dataset.id, dataset])); // maps the dataset in cataloge to a dataset id for lookup
// builds the graphql schema from the datasets and fields in the catalog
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

function accessError(message, status = 400) { // creates an error with the http status to return
    return Object.assign(new Error(message), { status });
}

function validateScope(scope) { // checks that the dataset and fields exist in the catalog
    const dataset = datasets.get(scope?.dataset);
    const fields = new Set(Array.isArray(scope?.fields) ? scope.fields : []);
    if (!dataset || !fields.size) throw accessError("Select a dataset and at least one valid permitted field."); // if they try to make the query without a scope
    for (const fieldId of fields) { // iterate over all datafields in scope
        const field = dataset.fields.find(({ id }) => id === fieldId); // searching algorithm to locate the field based on fieldid inputted by approver
        if (!field) { // handle error where selected field doesn't exist in the dataset
            throw accessError("The approved scope contains a field without permission.");
        }
    }
    const approved = { dataset: dataset.id, fields: [...fields] };
    if (scope.startMonth === undefined && scope.endMonth === undefined) return approved;

    const { startMonth, endMonth } = scope;
    const monthPattern = /^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/;
    if (typeof startMonth !== "string" || typeof endMonth !== "string" ||
        startMonth.length !== 7 || endMonth.length !== 7 ||
        !monthPattern.test(startMonth) || !monthPattern.test(endMonth) || startMonth > endMonth) {
        throw accessError("Enter a valid data month range in YYYY-MM format, with the first month on or before the last.");
    }
    return { ...approved, startMonth, endMonth };
}


function createAccessService(now = Date.now, readOrganizationData, findStoredGrant) { // creates the service using the data reader and grant lookup
    function authorizeAccess(grant, document, operation) { // checks whether the grant allows the selected operation
        const fragments = new Map(document.definitions.filter(({ kind }) => kind === "FragmentDefinition") // bound the scope using graphqls fragment feature
            .map((fragment) => [fragment.name.value, fragment.selectionSet]));
        const checkedFragments = new Set();
        const fields = new Set();

        function allows(selectionSet, parent) { // checks each selection with a recursive depth-first search
            return selectionSet.selections.every((selection) => {
                if (selection.kind === "FragmentSpread") { // looks up the named fragment and checks its selections
                    const key = `${parent}:${selection.name.value}`;
                    if (checkedFragments.has(key)) return true;
                    checkedFragments.add(key);
                    return allows(fragments.get(selection.name.value), parent);
                }
                if (selection.kind === "InlineFragment") { // checks the selections written directly in the fragment
                    return allows(selection.selectionSet, parent);
                }
                const field = selection.name.value;
                if (field === "__typename") return true;
                if (parent === "root") { // checks the dataset before checking its row fields
                    return field === grant.dataset && allows(selection.selectionSet, "row");
                }
                if (!grant.fields.has(field)) return false;
                fields.add(field);
                return true;
            });
        }

        return allows(operation.selectionSet, "root") ? fields : null;
    }

    async function queryData(authorization, input) { // checks the bearer token and runs the query
        const token = /^Bearer (idex_[A-Za-z0-9_-]{40,2400})$/i.exec(authorization ?? "")?.[1];
        const saved = token && findStoredGrant ? await findStoredGrant(token) : null;
        if (!saved || !(Date.parse(saved.expiresAt) > now())) return runQuery(null, input); // rejects an unknown, closed, or expired token
        const scope = validateScope(saved.scope);
        return runQuery({ ...scope, fields: new Set(scope.fields) }, input);
    }

    function runQuery(grant, { query, operationName, variables }) { // checks and executes the selected operation
        if (!grant) { // returns an error if the user has no active grant
            return { errors: [new GraphQLError("invalid_token", { extensions: { code: "INVALID_TOKEN" } })] };
        }
        if (typeof query !== "string" || (operationName != null && typeof operationName !== "string") || // checks the types of the query inputs
            (variables != null && (typeof variables !== "object" || Array.isArray(variables)))) {
            return { errors: [new GraphQLError("Expected a GraphQL query and optional operationName and variables.")] };
        }

        let document;
        try {
            document = parse(query, { maxTokens: 750 }); // parses the query text into a document
        } catch (error) {
            return { errors: [error] };
        }
        const errors = validate(schema, document); // checks the document against the schema
        if (errors.length) return { errors };
        const operation = getOperationAST(document, operationName); // selects the operation to run
        if (!operation) {
            return { errors: [new GraphQLError("Select one GraphQL operation with operationName.")] };
        }
        const fields = authorizeAccess(grant, document, operation); // checks the selected operation against the grant
        if (!fields) {
            return { errors: [new GraphQLError("invalid_access", { extensions: { code: "INVALID_ACCESS" } })] };
        }

        let rows;
        return execute({ // runs the operation and builds the graphql response
            schema, document, operationName, variableValues: variables,
            rootValue: {
                [grant.dataset]: () => {
                    rows ??= Promise.resolve().then(() => {
                        if (!readOrganizationData) throw new Error("Organization database unavailable");
                        return readOrganizationData(grant.dataset, [...fields], grant.startMonth, grant.endMonth);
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
