-- Up Migration
-- The IDeX tables as they were first set up in Neon: users, requests and the helpers they use.
-- Later changes go in new numbered files (001_..., 002_...). Run them with `npm run migrate -- up`.

CREATE TYPE user_role AS ENUM ('Internal Requester', 'External Requester', 'Approver');
CREATE TYPE request_status AS ENUM ('Submitted', 'Approved', 'Declined', 'Completed');
CREATE TYPE duration_unit AS ENUM ('days', 'weeks', 'months');

CREATE TABLE users (
    user_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    first_name   text NOT NULL,
    last_name    text NOT NULL,
    role         user_role NOT NULL,
    department   text NOT NULL,
    email        text NOT NULL,
    phone_number text NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    password     text
);

-- Each email can have only one account, whatever its capitalization.
CREATE UNIQUE INDEX users_email_unique ON users (lower(email));

-- Request IDs: REQ-0001, REQ-0002, ... (more digits once past 9999).
CREATE SEQUENCE request_number_seq;

CREATE FUNCTION next_request_id() RETURNS text
LANGUAGE sql
AS $$ SELECT 'REQ-' || lpad(n::text, greatest(4, length(n::text)), '0') FROM (SELECT nextval('request_number_seq') AS n) s $$;

-- "Today" for IDeX is the date in New York.
CREATE FUNCTION idex_today() RETURNS date
LANGUAGE sql STABLE
AS $$ SELECT (now() AT TIME ZONE 'America/New_York')::date $$;

CREATE TABLE requests (
    request_id           text PRIMARY KEY DEFAULT next_request_id(),
    user_id              uuid NOT NULL REFERENCES users (user_id) ON DELETE RESTRICT,
    status               request_status NOT NULL DEFAULT 'Submitted',
    data                 text NOT NULL,
    reason               text NOT NULL,
    duration_amount      integer NOT NULL CHECK (duration_amount >= 1 AND duration_amount <= 999),
    duration_unit        duration_unit NOT NULL DEFAULT 'days',
    date_of_request      date NOT NULL DEFAULT idex_today(),
    access_end_date      date,
    decline_reason       text,
    close_reason         text,
    api_endpoint         text,
    api_token            text UNIQUE,
    assigned_approver_id uuid REFERENCES users (user_id) ON DELETE RESTRICT,

    CONSTRAINT access_only_when_approved
        CHECK (status = 'Approved' OR (api_endpoint IS NULL AND api_token IS NULL)),
    CONSTRAINT approved_has_access
        CHECK (status <> 'Approved' OR (access_end_date IS NOT NULL AND api_endpoint IS NOT NULL AND api_token IS NOT NULL)),
    CONSTRAINT declined_has_reason
        CHECK (status <> 'Declined' OR decline_reason IS NOT NULL)
);

CREATE INDEX requests_approver_idx ON requests (assigned_approver_id, status);
CREATE INDEX requests_user_date_idx ON requests (user_id, date_of_request DESC);

-- A request that isn't Approved never keeps an API endpoint or token.
CREATE FUNCTION clear_access_unless_approved() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.status <> 'Approved' THEN
        NEW.api_endpoint := NULL;
        NEW.api_token    := NULL;
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER requests_clear_access
    BEFORE INSERT OR UPDATE OF status, api_endpoint, api_token ON requests
    FOR EACH ROW EXECUTE FUNCTION clear_access_unless_approved();

-- Only a user with the Approver role can be assigned to a request.
CREATE FUNCTION check_assigned_approver() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.assigned_approver_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM users WHERE user_id = NEW.assigned_approver_id AND role = 'Approver') THEN
        RAISE EXCEPTION 'assigned_approver_id % is not an Approver', NEW.assigned_approver_id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER requests_check_approver
    BEFORE INSERT OR UPDATE OF assigned_approver_id ON requests
    FOR EACH ROW EXECUTE FUNCTION check_assigned_approver();

-- A new request goes to the approver with the fewest Submitted requests.
CREATE FUNCTION assign_approver() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.assigned_approver_id IS NULL AND NEW.status = 'Submitted' THEN
        -- One assignment at a time, so two requests submitted together can't both
        -- pick the same approver.
        PERFORM pg_advisory_xact_lock(hashtext('idex_assign_approver'));

        SELECT u.user_id INTO NEW.assigned_approver_id
        FROM users u
        LEFT JOIN requests r ON r.assigned_approver_id = u.user_id
        WHERE u.role = 'Approver'
        GROUP BY u.user_id
        ORDER BY count(r.request_id) FILTER (WHERE r.status = 'Submitted'),
                 max(substring(r.request_id FROM 5)::integer) NULLS FIRST,
                 u.user_id
        LIMIT 1;
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER requests_assign_approver
    BEFORE INSERT ON requests
    FOR EACH ROW EXECUTE FUNCTION assign_approver();

-- Marks Approved requests whose access period has ended as Completed. Returns how many changed.
CREATE FUNCTION complete_expired_requests() RETURNS integer
LANGUAGE sql
AS $$
    WITH expired AS (
        UPDATE requests
        SET status       = 'Completed',
            close_reason = 'Access period ended on ' || to_char(access_end_date, 'Mon FMDD, YYYY') || '.',
            api_endpoint = NULL,
            api_token    = NULL
        WHERE status = 'Approved'
          AND access_end_date < idex_today()
        RETURNING 1
    )
    SELECT count(*)::integer FROM expired
$$;

-- Down Migration

DROP FUNCTION complete_expired_requests();
DROP TABLE requests;
DROP FUNCTION assign_approver();
DROP FUNCTION check_assigned_approver();
DROP FUNCTION clear_access_unless_approved();
DROP FUNCTION idex_today();
DROP FUNCTION next_request_id();
DROP SEQUENCE request_number_seq;
DROP TABLE users;
DROP TYPE duration_unit;
DROP TYPE request_status;
DROP TYPE user_role;
