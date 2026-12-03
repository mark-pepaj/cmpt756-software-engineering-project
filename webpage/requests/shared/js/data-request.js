(function (window) {
    "use strict";

    const idex = window.idex || (window.idex = {});

    const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

    const REQUEST_STATUS = Object.freeze({
        SUBMITTED: "Submitted",
        APPROVED: "Approved",
        DECLINED: "Declined",
        COMPLETED: "Completed",
    });

    function getToday() {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }

    function toIsoDate(date) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
    }

    function fromIsoDate(isoDate) {
        return new Date(`${isoDate}T00:00:00`);
    }

    function formatDate(isoDate) {
        return fromIsoDate(isoDate).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
        });
    }

    function getDaysLeft(request) {
        if (request.status !== REQUEST_STATUS.APPROVED || !request.accessEndDate) {
            return null;
        }
        const daysLeft = Math.round((fromIsoDate(request.accessEndDate) - getToday()) / MILLISECONDS_PER_DAY);
        return Math.max(0, daysLeft);
    }

    function formatDuration(duration) {
        const unitText = duration.amount === 1 ? duration.unit.replace(/s$/, "") : duration.unit;
        return `${duration.amount} ${unitText}`;
    }

    function getBadgeClassName(status) {
        return `badge badge--${status.toLowerCase()}`;
    }

    idex.REQUEST_STATUS = REQUEST_STATUS;
    idex.dateUtils = { getToday, toIsoDate, formatDate };
    idex.requestHelpers = { getDaysLeft, formatDuration, getBadgeClassName };
})(window);
