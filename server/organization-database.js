const { Pool } = require("pg");
const { datasets } = require("../webpage/requests/shared/data/access-catalog.json");

const columnsByDataset = new Map(datasets.map(({ id, fields }) =>
    [id, new Set(fields.map((field) => field.id))]
));

function quoteIdentifier(value) {
    return '"' + value.replaceAll('"', '""') + '"';
}

function createOrganizationReader(database) {
    return async (dataset, fields) => {
        const columns = columnsByDataset.get(dataset);
        if (!columns || fields.some((field) => !columns.has(field))) {
            throw new Error("Unknown organization dataset or field.");
        }
        const projection = fields.map(quoteIdentifier).join(", ") || "1";
        const { rows } = await database.query(
            `SELECT ${projection} FROM organization_data.${quoteIdentifier(dataset)} ORDER BY id`
        );
        return rows;
    };
}

function connectOrganizationDatabase(connectionString) {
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
