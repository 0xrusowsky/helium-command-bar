(() => {
  const rootId = `helium-command-bar-inactive-blur-${chrome.runtime.id}`;
  if (document.getElementById(rootId)) return;

  const root = document.createElement("div");
  root.id = rootId;
  root.setAttribute("aria-hidden", "true");

  /** @param {"focus" | "dim" | "blur"} mode */
  function applyMode(mode) {
    const focused = mode === "focus";
    const blur = mode === "blur";
    root.dataset.mode = mode;
    root.style.cssText = [
      "all: initial !important",
      "position: fixed !important",
      "inset: 0 !important",
      "z-index: 2147483646 !important",
      "display: block !important",
      "pointer-events: none !important",
      "border-radius: 7px !important",
      `background: ${focused ? "transparent" : `rgba(12, 10, 16, ${blur ? "0.12" : "0.075"})`} !important`,
      `box-shadow: ${focused ? "inset 0 0 0 3px rgba(0, 0, 0, 0.88), inset 0 0 9px 3px rgba(0, 0, 0, 0.20), inset 0 0 20px 7px rgba(0, 0, 0, 0.07)" : "none"} !important`,
      `backdrop-filter: ${blur ? "blur(3px)" : "none"} !important`,
      `-webkit-backdrop-filter: ${blur ? "blur(3px)" : "none"} !important`,
      "transition: background 140ms ease, box-shadow 140ms ease, backdrop-filter 140ms ease !important"
    ].join(";");
  }

  function cleanup() {
    root.remove();
    chrome.runtime.onMessage.removeListener(handleMessage);
    chrome.storage.onChanged.removeListener(removeWhenDisabled);
  }

  /**
   * Applies `helium-command-bar:set-inactive-effect` messages and ignores all others.
   * @param {unknown} message
   * @param {chrome.runtime.MessageSender} _sender
   * @param {(response: { ok: true }) => void} sendResponse
   */
  function handleMessage(message, _sender, sendResponse) {
    if (
      typeof message !== "object" ||
      message === null ||
      !("type" in message) ||
      message.type !== "helium-command-bar:set-inactive-effect"
    ) {
      return;
    }
    const mode = "mode" in message ? message.mode : undefined;
    if (mode === "focus" || mode === "blur") applyMode(mode);
    else cleanup();
    sendResponse({ ok: true });
  }

  /**
   * @param {Record<string, chrome.storage.StorageChange>} changes
   * @param {string} areaName
   */
  function removeWhenDisabled(changes, areaName) {
    if (areaName === "sync" && changes.blurInactiveSplitPane?.newValue === false) cleanup();
  }

  applyMode("dim");
  chrome.runtime.onMessage.addListener(handleMessage);
  chrome.storage.onChanged.addListener(removeWhenDisabled);
  document.documentElement.append(root);
})();
