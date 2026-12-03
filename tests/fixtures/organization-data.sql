-- Fixture for disposable PostgreSQL system tests. The Neon project already has this table.
BEGIN;

CREATE TABLE IF NOT EXISTS public.mta_daily_ridership (
    date date PRIMARY KEY,
    subways_ridership integer,
    subways_pct_prepandemic smallint,
    buses_ridership integer,
    buses_pct_prepandemic smallint,
    lirr_ridership integer,
    lirr_pct_prepandemic smallint,
    metro_north_ridership integer,
    metro_north_pct_prepandemic smallint,
    access_a_ride_trips integer,
    access_a_ride_pct_prepandemic smallint,
    bridges_tunnels_traffic integer,
    bridges_tunnels_pct_prepandemic smallint,
    sir_ridership integer,
    sir_pct_prepandemic smallint
);

INSERT INTO public.mta_daily_ridership (date, subways_ridership, buses_ridership) VALUES
    ('2020-02-29', 50, 10),
    ('2020-03-01', 100, 25),
    ('2020-03-02', 200, 50),
    ('2020-04-01', 300, 75)
ON CONFLICT (date) DO NOTHING;

COMMIT;
