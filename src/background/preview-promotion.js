/** @type {number | undefined} */
let lastFocusedWindowId;
/** @type {number | undefined} */
let previousFocusedWindowId;

/**
 * @param {number} sourceWindowId
 * @returns {Promise<chrome.windows.Window | undefined>} The normal window to move the tab into, if any.
 */
async function findPromotionDestination(sourceWindowId) {
  if (previousFocusedWindowId !== undefined && previousFocusedWindowId !== sourceWindowId) {
    try {
      const previousWindow = await chrome.windows.get(previousFocusedWindowId);
      if (previousWindow.type === "normal") return previousWindow;
    } catch {
      previousFocusedWindowId = undefined;
    }
  }

  // Avoid populating every tab in every window on the hot path. The usual
  // case has one other Helium window; only query tab counts when there are
  // multiple fallback candidates.
  const candidates = (await chrome.windows.getAll()).filter((window) =>
    window.type === "normal" && window.id !== sourceWindowId
  );
  if (candidates.length <= 1) return candidates[0];

  const candidatesWithCounts = await Promise.all(candidates.map(async (window) => ({
    window,
    count: (await chrome.tabs.query({ windowId: window.id })).length
  })));
  candidatesWithCounts.sort((first, second) => second.count - first.count);
  return candidatesWithCounts[0]?.window;
}

async function promoteCurrentTabToMainWindow() {
  const [sourceTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (sourceTab?.id === undefined) return;

  const destinationWindow = await findPromotionDestination(sourceTab.windowId);
  if (destinationWindow?.id === undefined) return;

  // Keep the source window alive with an inactive blank reserve tab. Moving
  // the only tab otherwise makes Chromium close the preview window during the
  // compositor handoff, which can flash while the live renderer is reparented.
  // Hammerspoon hides this reserve window and reuses it as the next warm
  // preview after the move completes.
  try {
    await chrome.tabs.create({
      windowId: sourceTab.windowId,
      url: "about:blank",
      active: false
    });
  } catch (error) {
    console.info("Could not create preview reserve tab", error);
  }

  const movedTab = await chrome.tabs.move(sourceTab.id, {
    windowId: destinationWindow.id,
    index: -1
  });
  if (movedTab.id === undefined) return;

  // Activate the moved tab before focusing the destination window. Doing
  // these concurrently makes Chromium reparent and focus the renderer in the
  // same compositor turn, which can produce a visible flash during promotion.
  // Moving an active tab normally preserves its active state; avoid a
  // redundant tabs.update in that case and retain the fallback for browsers
  // that return it inactive.
  if (!movedTab.active) await chrome.tabs.update(movedTab.id, { active: true });
  await chrome.windows.update(destinationWindow.id, { focused: true });

  // Empty-window cleanup is deliberately off the critical path because
  // Chromium often closes the source window itself when its only tab is moved.
  void (async () => {
    try {
      const remainingTabs = await chrome.tabs.query({ windowId: sourceTab.windowId });
      if (!remainingTabs.length) await chrome.windows.remove(sourceTab.windowId);
    } catch {
      // The source window may already have been closed by Chromium.
    }
  })();
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "promote-preview-tab") return;
  try {
    await promoteCurrentTabToMainWindow();
  } catch (error) {
    console.error(`Could not handle command ${command}`, error);
  }
});
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  if (lastFocusedWindowId !== windowId) {
    previousFocusedWindowId = lastFocusedWindowId;
    lastFocusedWindowId = windowId;
  }
});
void chrome.windows.getLastFocused().then((window) => {
  if (window.id !== undefined) lastFocusedWindowId = window.id;
}).catch(() => {
  // With no window yet, tracking starts at the first focus change.
});
