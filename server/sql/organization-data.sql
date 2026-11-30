BEGIN;

CREATE SCHEMA IF NOT EXISTS organization_data;

CREATE TABLE IF NOT EXISTS organization_data."regionalOrders" (
    id integer PRIMARY KEY,
    "month" text NOT NULL,
    "region" text NOT NULL,
    "category" text NOT NULL,
    "revenue" double precision NOT NULL
);
INSERT INTO organization_data."regionalOrders" (id, "month", "region", "category", "revenue") VALUES
    (1, '2026-01', 'West', 'Office supplies', 14820.5),
    (2, '2026-02', 'North', 'Electronics', 21459.9)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS organization_data."supportTickets" (
    id integer PRIMARY KEY,
    "week" text NOT NULL,
    "product" text NOT NULL,
    "count" integer NOT NULL
);
INSERT INTO organization_data."supportTickets" (id, "week", "product", "count") VALUES
    (1, '2026-W05', 'Portal', 18),
    (2, '2026-W05', 'Mobile', 9)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS organization_data."warehouseInventory" (
    id integer PRIMARY KEY,
    "sku" text NOT NULL,
    "location" text NOT NULL,
    "date" text NOT NULL,
    "quantity" integer NOT NULL
);
INSERT INTO organization_data."warehouseInventory" (id, "sku", "location", "date", "quantity") VALUES
    (1, 'SKU-440', 'West', '2026-08-01', 86),
    (2, 'SKU-519', 'North', '2026-08-01', 124)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS organization_data."productReturns" (
    id integer PRIMARY KEY,
    "productLine" text NOT NULL,
    "reason" text NOT NULL,
    "refund" double precision NOT NULL,
    "date" text NOT NULL
);
INSERT INTO organization_data."productReturns" (id, "productLine", "reason", "refund", "date") VALUES
    (1, 'Essentials', 'Wrong size', 37.5, '2026-09-01'),
    (2, 'Studio', 'Damaged in shipment', 82, '2026-09-02')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS organization_data."websiteTraffic" (
    id integer PRIMARY KEY,
    "date" text NOT NULL,
    "source" text NOT NULL,
    "sessions" integer NOT NULL,
    "signUps" integer NOT NULL
);
INSERT INTO organization_data."websiteTraffic" (id, "date", "source", "sessions", "signUps") VALUES
    (1, '2026-05-01', 'Search', 4862, 63),
    (2, '2026-05-01', 'Referral', 559, 27)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS organization_data."deliveryTimes" (
    id integer PRIMARY KEY,
    "carrier" text NOT NULL,
    "region" text NOT NULL,
    "averageDays" double precision NOT NULL
);
INSERT INTO organization_data."deliveryTimes" (id, "carrier", "region", "averageDays") VALUES
    (1, 'Atlas Parcel', 'North', 2.4),
    (2, 'Glacier Freight', 'West', 3.1)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS organization_data."customerAccounts" (
    id integer PRIMARY KEY,
    "createdOn" text NOT NULL,
    "region" text NOT NULL,
    "name" text NOT NULL,
    "email" text NOT NULL,
    "phone" text NOT NULL
);
INSERT INTO organization_data."customerAccounts" (id, "createdOn", "region", "name", "email", "phone") VALUES
    (1, '2026-01-03', 'West', 'Mira Example', 'mira@example.invalid', '202-555-0101'),
    (2, '2026-01-05', 'North', 'Elliot Example', 'elliot@example.invalid', '202-555-0102')
ON CONFLICT (id) DO NOTHING;

COMMIT;
