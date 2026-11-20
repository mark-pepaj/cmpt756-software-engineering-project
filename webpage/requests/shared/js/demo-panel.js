/*
 * demo-panel.js
 * Connects the small "Demo" box in the corner of each page to the mock request service,
 * so you can try the empty, slow and failed states without a backend.
 *
 * Each checkbox in the panel names the setting it controls with data-demo-setting,
 * for example <input type="checkbox" data-demo-setting="simulateServerFailure">.
 *
 * Not part of the real product: delete this file, the panel markup and its CSS
 * once the backend is connected.
 *
 * Needs: request-service.js.
 */

(function (window, document) {
    "use strict";

    const { requestService } = window.idex;

    const demoPanel = {
        /**
         * @param {Object} [callbacks]
         * @param {Function} [callbacks.onSettingChange]  Runs after a checkbox changes, with the setting name.
         * @param {Function} [callbacks.onReset]          Runs after "Reset demo data" is pressed.
         */
        init(callbacks = {}) {
            const panel = document.querySelector(".demo-panel");
            if (!panel) {
                return;
            }

            const settings = requestService.getDemoSettings();

            // Show the saved settings, then save any change the user makes.
            panel.querySelectorAll("[data-demo-setting]").forEach((checkbox) => {
                const settingName = checkbox.dataset.demoSetting;
                checkbox.checked = Boolean(settings[settingName]);

                checkbox.addEventListener("change", () => {
                    requestService.updateDemoSettings({ [settingName]: checkbox.checked });
                    if (callbacks.onSettingChange) {
                        callbacks.onSettingChange(settingName);
                    }
                });
            });

            const resetButton = panel.querySelector("[data-demo-action='reset']");
            if (resetButton) {
                resetButton.addEventListener("click", () => {
                    requestService.resetDemoData();
                    if (callbacks.onReset) {
                        callbacks.onReset();
                    }
                });
            }
        },
    };

    window.idex.demoPanel = demoPanel;
})(window, document);
