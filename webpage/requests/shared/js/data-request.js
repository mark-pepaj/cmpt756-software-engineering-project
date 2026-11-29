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
 */

(function (window) {
    "use strict";

    const idex = window.idex || (window.idex = {});

    const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

    // The four statuses a request can have.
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
    function fromIsoDate(isoDate) {
        return new Date(`${isoDate}T00:00:00`);
    }

    // Returns the ISO date that is "days" days from today (negative = in the past).
    function addDaysToToday(days) {
        return toIsoDate(new Date(getToday().getTime() + days * MILLISECONDS_PER_DAY));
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

    // Only requests that are still Submitted or Approved can be closed.
    // Completed and Declined requests have nothing left to close.
    function canBeClosed(request) {
        return request.status === REQUEST_STATUS.SUBMITTED || request.status === REQUEST_STATUS.APPROVED;
    }

    // Whole days of access left for an Approved request, or null when it doesn't apply.
    function getDaysLeft(request) {
        if (request.status !== REQUEST_STATUS.APPROVED || !request.accessEndDate) {
            return null;
        }
        const daysLeft = Math.round((fromIsoDate(request.accessEndDate) - getToday()) / MILLISECONDS_PER_DAY);
        return Math.max(0, daysLeft);
    }

    // { amount: 1, unit: "weeks" } becomes "1 week"; { amount: 3, unit: "months" } becomes "3 months".
    function formatDuration(duration) {
        const unitText = duration.amount === 1 ? duration.unit.replace(/s$/, "") : duration.unit;
        return `${duration.amount} ${unitText}`;
    }

    // The CSS classes for a status badge, for example "badge badge--approved".
    function getBadgeClassName(status) {
        return `badge badge--${status.toLowerCase()}`;
    }


    idex.REQUEST_STATUS = REQUEST_STATUS;
    idex.dateUtils = { getToday, toIsoDate, fromIsoDate, addDaysToToday, formatDate };
    idex.requestHelpers = { canBeClosed, getDaysLeft, formatDuration, getBadgeClassName };
})(window);
