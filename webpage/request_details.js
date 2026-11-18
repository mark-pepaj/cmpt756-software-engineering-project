// IDeX - Request Details page, opened as request_details.html?id=REQ-0421.
// Frontend only: data comes from mock_requests.js (window.IdexMock) until the backend exists.

(function () {
    "use strict";

    const Mock = window.IdexMock;
    const UID = Mock.UID;

    const stateCard = document.getElementById("state-card");
    const stateAlert = document.getElementById("state-alert");
    const stateAlertTitle = document.getElementById("state-alert-title");
    const stateAlertBody = document.getElementById("state-alert-body");
    const stateMessage = document.getElementById("state-message");
    const retryButton = document.getElementById("retry-button");

    const detailsCard = document.getElementById("details-card");
    const detailId = document.getElementById("detail-id");
    const detailStatus = document.getElementById("detail-status");
    const note = document.getElementById("detail-note");
    const noteIcon = document.getElementById("note-icon");
    const noteTitle = document.getElementById("note-title");
    const noteBody = document.getElementById("note-body");
    const detailDate = document.getElementById("detail-date");
    const detailDuration = document.getElementById("detail-duration");
    const detailEndItem = document.getElementById("detail-end-item");
    const detailEnd = document.getElementById("detail-end");
    const detailData = document.getElementById("detail-data");
    const detailReason = document.getElementById("detail-reason");

    const rid = (new URLSearchParams(window.location.search).get("id") || "").trim();

    function showState(options) {
        detailsCard.hidden = true;
        stateCard.hidden = false;
        stateAlert.hidden = !options.alertTitle;
        stateAlertTitle.textContent = options.alertTitle || "";
        stateAlertBody.textContent = options.alertBody || "";
        stateMessage.hidden = !options.message;
        stateMessage.textContent = options.message || "";
        retryButton.hidden = !options.retry;
    }

    function showNote(kind, icon, title, body) {
        note.hidden = false;
        note.className = "note note--" + kind;
        noteIcon.src = icon;
        noteTitle.textContent = title;
        noteBody.textContent = body;
    }

    function daysLeftTitle(days) {
        if (days === 0) return "Access ends today";
        return days + (days === 1 ? " day" : " days") + " of access left";
    }

    function render(request) {
        document.title = "IDeX - " + request.rid;
        detailId.textContent = request.rid;
        detailStatus.className = "badge badge--" + request.status.toLowerCase();
        detailStatus.textContent = request.status;
        detailDate.textContent = Mock.formatDate(request.date);
        detailDuration.textContent = Mock.formatDuration(request.duration);
        detailData.textContent = request.data;
        detailReason.textContent = request.reason;

        note.hidden = true;
        detailEndItem.hidden = true;

        if (request.status === "Approved" && request.accessEndDate) {
            const end = Mock.formatDate(request.accessEndDate);
            detailEnd.textContent = end;
            detailEndItem.hidden = false;
            showNote("approved", "assets/clock-icon.svg", daysLeftTitle(Mock.getDaysLeft(request)),
                "Your access ends automatically on " + end + ".");
        } else if (request.status === "Declined" && request.declineReason) {
            showNote("declined", "assets/error-icon.svg", "Reason for decline", request.declineReason);
        } else if (request.status === "Completed" && request.closeReason) {
            showNote("completed", "assets/info-icon.svg", "Reason for closing", request.closeReason);
        }

        stateCard.hidden = true;
        detailsCard.hidden = false;
    }

    function load() {
        if (!rid) {
            showState({
                alertTitle: "No request was chosen.",
                alertBody: "Go back to My Requests and choose View More Details on a request.",
            });
            return;
        }

        showState({ message: "Loading request…" });
        Mock.getDetails(UID, rid)
            .then((request) => {
                if (!request) {
                    showState({
                        alertTitle: "We couldn’t find request " + rid + ".",
                        alertBody: "It may have been removed, or the link may be wrong. Go back to My Requests to see your requests.",
                    });
                    return;
                }
                render(request);
            })
            .catch(() => {
                showState({
                    alertTitle: "We couldn’t load this request.",
                    alertBody: "Something went wrong on our end. Check your connection, then try again.",
                    retry: true,
                });
            });
    }

    retryButton.addEventListener("click", load);

    // ---- Demo panel (delete with the panel once the backend exists) ----

    const demoFail = document.getElementById("demo-fail");
    const demoSlow = document.getElementById("demo-slow");
    const demo = Mock.getDemo();
    demoFail.checked = demo.fail;
    demoSlow.checked = demo.slow;

    demoFail.addEventListener("change", () => {
        Mock.setDemo({ fail: demoFail.checked });
        load();
    });
    demoSlow.addEventListener("change", () => Mock.setDemo({ slow: demoSlow.checked }));

    load();
})();
