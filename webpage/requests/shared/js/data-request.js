/*
 * data-request.js
 * Shared helpers for working with data requests and dates.
 *
 * A data request is a plain object with these fields:
 *   rid            Unique request ID, for example "REQ-0421".
 *   uid            ID of the user who made the request.
 *   data           The data the user needs.
 *   reason         Why the user needs the data.
 *   duration       How long access is needed, for example { amount: 4, unit: "weeks" }
 *                  (unit is "days", "weeks" or "months").
 *   status         One of REQUEST_STATUS below.
 *   date           Date submitted, as "YYYY-MM-DD".
 *   declineReason  Set by the approver when the request is Declined (otherwise missing).
 *   accessEndDate  Set when the request is Approved (otherwise missing).
 *   closeReason    Set by the user when they close the request (otherwise missing).
 *
 * Everything is added to one global namespace, window.idex, so the pages can share
 * code without leaving many separate globals around. Load this file first.
 *
 * How the shared scripts fit together:
 *   Each page's HTML loads the shared scripts first, then its own script. Each shared script
 *   adds its part to window.idex:
 *     data-request.js     idex.REQUEST_STATUS, idex.dateUtils, idex.requestHelpers (this file)
 *     request-service.js  idex.requestService   (calls to the server's /api/requests routes)
 *     session.js          idex.session          (who is signed in; also sets up the header)
 *     access-service.js   idex.accessService    (dataset list and GraphQL queries)
 *     clipboard.js        idex.copyText         (Copy buttons)
 *   A page script then takes what it needs, for example:
 *     const { requestService, session } = window.idex;
 */

// Wrapped in a function that runs right away, so only window.idex is shared with other scripts.
(function (window) {
    "use strict";

    // Use window.idex if another script already made it; otherwise make it now.
    const idex = window.idex || (window.idex = {});

    const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

    // The four statuses a request can have, matching the status column in the database.
    // Pages write REQUEST_STATUS.APPROVED instead of typing "Approved", so the spelling lives
    // in one place. Object.freeze stops any script from changing these values by accident.
    const REQUEST_STATUS = Object.freeze({
        SUBMITTED: "Submitted",
        APPROVED: "Approved",
        DECLINED: "Declined",
        COMPLETED: "Completed",
    });


    // ---------------------------------------------------------------------
    // Date helpers. Dates are stored as ISO strings ("2026-11-18") so they
    // can be compared as plain text and match what <input type="date"> gives.
    // ---------------------------------------------------------------------

    // Returns today's date at midnight, local time.
    function getToday() {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }

    // Turns a Date into "YYYY-MM-DD".
    function toIsoDate(date) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
    }

    // Turns "YYYY-MM-DD" into a Date at local midnight.
    // (Without the "T00:00:00", the browser would read it as midnight in UTC instead, which can
    // show as the day before in time zones west of UTC, such as Vancouver.)
    function fromIsoDate(isoDate) {
        return new Date(`${isoDate}T00:00:00`);
    }

    // Shows a date the way the design does, for example "Nov 18, 2026".
    function formatDate(isoDate) {
        return fromIsoDate(isoDate).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
        });
    }


    // ---------------------------------------------------------------------
    // Request helpers. Each one takes a request object (see the top of this file).
    // ---------------------------------------------------------------------

    // Whole days of access left for an Approved request, or null when it doesn't apply.
    // Subtracting two Dates gives milliseconds, so dividing by MILLISECONDS_PER_DAY gives days.
    // Math.round evens out the extra or missing hour when clocks change for daylight saving,
    // and Math.max(0, ...) shows 0 instead of a negative number once the end date has passed.
    function getDaysLeft(request) {
        if (request.status !== REQUEST_STATUS.APPROVED || !request.accessEndDate) {
            return null;
        }
        const daysLeft = Math.round((fromIsoDate(request.accessEndDate) - getToday()) / MILLISECONDS_PER_DAY);
        return Math.max(0, daysLeft);
    }

    // { amount: 1, unit: "weeks" } becomes "1 week"; { amount: 3, unit: "months" } becomes "3 months".
    // For an amount of 1, replace(/s$/, "") removes the "s" at the end of the unit.
    function formatDuration(duration) {
        const unitText = duration.amount === 1 ? duration.unit.replace(/s$/, "") : duration.unit;
        return `${duration.amount} ${unitText}`;
    }

    // The CSS classes for a status badge, for example "badge badge--approved".
    function getBadgeClassName(status) {
        return `badge badge--${status.toLowerCase()}`;
    }


    // Share these with the page scripts. fromIsoDate is only used in this file, so it isn't shared.
    idex.REQUEST_STATUS = REQUEST_STATUS;
    idex.dateUtils = { getToday, toIsoDate, formatDate };
    idex.requestHelpers = { getDaysLeft, formatDuration, getBadgeClassName };
})(window);
