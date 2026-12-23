// Runs after command-bar-view.js in the same isolated world. Injecting again
// while the overlay is open closes it.
(async () => {
  const rootId = `helium-command-bar-${chrome.runtime.id}`;
  const existing = document.getElementById(rootId);
  if (existing) {
    existing.dispatchEvent(new CustomEvent("helium-command-bar:request-close"));
    return;
  }

  const root = document.createElement("div");
  root.id = rootId;
  root.style.cssText = [
    "all: initial !important",
    "position: fixed !important",
    "inset: 0 !important",
    "z-index: 2147483647 !important",
    "display: block !important"
  ].join(";");
  document.documentElement.append(root);

  // Claim keyboard focus before loading command-bar data. Without this, the
  // page's previously focused input keeps receiving characters while the
  // service worker gathers tabs, bookmarks, and sessions.
  let pendingQuery = "";
  root.tabIndex = -1;
  root.focus({ preventScroll: true });
  /** @param {KeyboardEvent} event */
  const capturePendingInput = (event) => {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Backspace") {
      event.preventDefault();
      event.stopPropagation();
      pendingQuery = pendingQuery.slice(0, -1);
    } else if (event.key.length === 1) {
      event.preventDefault();
      event.stopPropagation();
      pendingQuery += event.key;
    }
  };
  root.addEventListener("keydown", capturePendingInput);

  /** @type {import("../shared/command-bar-protocol.js").CommandBarOverlaySession} */
  let session;
  try {
    session = await sendCommandBarRequest({ type: "helium-command-bar:open-overlay" });
  } catch (error) {
    console.error("Could not open Helium Command Bar", error);
    root.remove();
    return;
  }
  root.removeEventListener("keydown", capturePendingInput);
  if (!root.isConnected) return;

  /** @param {"helium-command-bar:close-overlay" | "helium-command-bar:reload-extension"} type */
  function closeOverlay(type) {
    // Remove the DOM before touching extension APIs: a reload invalidates this
    // script's extension context but leaves its DOM behind.
    root.remove();
    try {
      sendCommandBarRequest({ type, blurredPartnerIds: session.blurredPartnerIds }).catch(() => {
        // The overlay is gone, and a reload never answers.
      });
    } catch {
      // The extension may already have reloaded.
    }
  }

  const shadow = root.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = session.css;

  const backdrop = document.createElement("div");
  Object.assign(backdrop.style, {
    all: "initial",
    position: "absolute",
    inset: "0",
    display: "grid",
    placeItems: "center",
    boxSizing: "border-box",
    padding: "20px",
    background: "rgba(12, 10, 16, 0.18)",
    backdropFilter: "blur(2px)"
  });

  const commandBar = createCommandBar({
    query: pendingQuery,
    results: session.results,
    close: () => closeOverlay("helium-command-bar:close-overlay"),
    reloadExtension: () => closeOverlay("helium-command-bar:reload-extension")
  });
  backdrop.append(commandBar.element);
  shadow.append(style, backdrop);

  // Keep command-bar keystrokes and clicks from reaching page-level bubble
  // listeners. The UI itself remains in an isolated JavaScript world.
  for (const eventName of ["keydown", "keyup", "keypress", "input", "click", "mousedown", "mouseup"]) {
    commandBar.element.addEventListener(eventName, (event) => event.stopPropagation());
  }
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) closeOverlay("helium-command-bar:close-overlay");
  });
  root.addEventListener(
    "helium-command-bar:request-close",
    () => closeOverlay("helium-command-bar:close-overlay"),
    { once: true }
  );

  function focusCommandBar() {
    if (!root.isConnected) return;
    // Browser-owned controls such as the find bar can retain the native Views
    // focus even after a renderer input becomes document.activeElement.
    // Request both window and element focus, then retry after the command event
    // and asynchronous overlay setup have finished.
    window.focus();
    commandBar.focus();
  }

  focusCommandBar();
  for (const delay of [0, 50, 150, 300]) {
    setTimeout(focusCommandBar, delay);
  }
})();
