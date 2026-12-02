/*
 * clipboard.js
 * One shared helper for copying text (a request ID, an API endpoint, an API token),
 * so every page copies the same way.
 *
 * Use it as: await window.idex.copyText("text to copy"). Load it after data-request.js.
 */

// Wrapped in a function that runs right away, so only window.idex.copyText is shared.
(function () {
    "use strict";

    // Older copy method for when the Clipboard API is blocked (it only works on https:// and localhost).
    // It selects the text in a hidden text box and runs the browser's copy command.
    // The box is fixed in place and see-through, so the page doesn't jump or flash while copying,
    // and it is removed right after.
    function copyWithFallback(text) {
        const hiddenTextArea = document.createElement("textarea");
        hiddenTextArea.value = text;
        hiddenTextArea.setAttribute("readonly", "");
        hiddenTextArea.style.position = "fixed";
        hiddenTextArea.style.opacity = "0";
        document.body.appendChild(hiddenTextArea);
        hiddenTextArea.select();
        document.execCommand("copy");
        hiddenTextArea.remove();
    }

    // Copies text: first with the modern Clipboard API, and if the browser refuses, with the fallback.
    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            copyWithFallback(text);
        }
    }

    window.idex.copyText = copyText;
})();
