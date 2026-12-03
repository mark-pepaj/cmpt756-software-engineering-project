(function () {
    "use strict";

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

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            copyWithFallback(text);
        }
    }

    window.idex.copyText = copyText;
})();
