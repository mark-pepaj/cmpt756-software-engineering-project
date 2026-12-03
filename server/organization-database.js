const { Pool } = require("pg");
const { datasets } = require("../webpage/requests/shared/data/access-catalog.json");

const columnsByDataset = new Map(datasets.map(({ id, fields }) =>
    [id, new Set(fields.map((field) => field.id))]
));

function quoteIdentifier(value) { // Quotes and escapes a SQL identifier.
    return '"' + value.replaceAll('"', '""') + '"';
}

function createOrganizationReader(database) { // Creates a reader for organization data.
    return async (dataset, fields) => { // Validates fields and fetches rows.
        const columns = columnsByDataset.get(dataset);
        if (!columns || fields.some((field) => !columns.has(field))) {
            throw new Error("Unknown organization dataset or field.");
        }
        const projection = fields.map((field) => { // Builds a SQL projection for a GraphQL field.
            const column = quoteIdentifier(field.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase()));
            const expression = field === "date" ? `to_char(${column}, 'YYYY-MM-DD')` : column;
            return `${expression} AS ${quoteIdentifier(field)}`;
        }).join(", ") || "1";
        const { rows } = await database.query(
            `SELECT ${projection} FROM public.mta_daily_ridership ORDER BY date`
        );
        return rows;
    };
}

function connectOrganizationDatabase(connectionString) { // Creates the organization database pool.
    if (!connectionString) {
        throw new Error("Set ORG_DATABASE_URL to the organization database connection string.");
    }
    return new Pool({
        connectionString,
        enableChannelBinding: true,
        connectionTimeoutMillis: 5000,
        query_timeout: 5000,
    });
}

module.exports = { connectOrganizationDatabase, createOrganizationReader };
