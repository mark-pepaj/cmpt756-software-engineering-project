/*
 * clipboard.js
 * One shared helper for copying text (a request ID, an API endpoint, an API token),
 * so every page copies the same way.
 *
 * Use it as window.idex.copyText("text to copy"). Load it after data-request.js.
 */

(function (window, document) {
    "use strict";

    // Older copy method for browsers that block the Clipboard API (for example on file:// pages).
    // It selects the text in a hidden text box and runs the browser's copy command.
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

    /**
     * Copies text to the clipboard.
     * @param {string} text
     * @returns {Promise<void>} Resolves once the text has been copied.
     */
    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch (error) {
            copyWithFallback(text);
        }
    }

    window.idex.copyText = copyText;
})(window, document);
