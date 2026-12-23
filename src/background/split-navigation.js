import {
  Direction,
  buildTabBlocks,
  getAdjacentBlockIndex,
  getSplitPaneCycleTarget,
  isSplitTab,
  selectBlockMember,
  setRememberedTabId,
  sortTabBlocksByRecentUse,
} from "../shared/navigation.js";
import { getSettings } from "../shared/settings.js";
import { runMaintenance } from "./maintenance.js";

/** @typedef {import("../shared/navigation.js").TabBlock<chrome.tabs.Tab>} TabBlock */
/** @typedef {import("../shared/navigation.js").FocusState} FocusState */
/** @typedef {import("../shared/tab-viewer-protocol.js").TabViewerTab} TabViewerTab */
/** @typedef {import("../shared/tab-viewer-protocol.js").TabViewerItem} TabViewerItem */
/** @typedef {import("../shared/tab-viewer-protocol.js").TabViewerCommand} TabViewerCommand */
/** @typedef {import("../shared/tab-viewer-protocol.js").TabViewerEvent} TabViewerEvent */

/**
 * @typedef {object} NavigationCommand
 * @property {"pane" | "block"} type Cycle split panes, or open the tab viewer.
 * @property {Direction} direction
 */

/**
 * A tab viewer shown in one window. Activating any tab other than
 * `originTabId` ends the session.
 * @typedef {object} ViewerSession
 * @property {string} id
 * @property {number} windowId
 * @property {number} originTabId The tab displaying the viewer.
 * @property {string} accentColor
 * @property {string} selectedBlockKey
 */

const FOCUS_STATE_KEY = "lastFocusedBySplit";

/** @type {ReadonlyMap<string, NavigationCommand>} */
const COMMANDS = new Map([
  ["cycle-split-pane", { type: "pane", direction: Direction.NEXT }],
  ["previous-split-pane", { type: "pane", direction: Direction.PREVIOUS }],
  ["next-tab-block", { type: "block", direction: Direction.NEXT }],
  ["previous-tab-block", { type: "block", direction: Direction.PREVIOUS }],
]);

/** Settles once every enqueued navigation task has; never rejects. */
let navigationQueue = Promise.resolve();
/** Settles once every focus-state write has; never rejects. */
let focusStateQueue = Promise.resolve();
/** @type {Map<number, ViewerSession>} */
const viewerSessions = new Map();

/**
 * Runs `task` once every previously enqueued navigation task has settled,
 * logging `failureMessage` if it fails.
 * @param {string} failureMessage
 * @param {() => Promise<unknown>} task
 */
function enqueueNavigation(failureMessage, task) {
  navigationQueue = navigationQueue.then(task).then(
    () => undefined,
    (error) => console.error(failureMessage, error),
  );
}

/** @returns {Promise<FocusState>} */
async function readFocusState() {
  const stored = await chrome.storage.session.get(FOCUS_STATE_KEY);
  // Only mutateFocusState writes this key.
  return /** @type {FocusState | undefined} */ (stored[FOCUS_STATE_KEY]) ?? {};
}

/** @returns {Promise<FocusState>} the focus state after pending writes. */
async function getFocusState() {
  await focusStateQueue;
  return readFocusState();
}

/**
 * Applies `mutate` to the stored focus state once earlier writes finish. The
 * returned promise reports this write's failure; later writes still run.
 * @param {(focusState: FocusState) => void} mutate
 */
function mutateFocusState(mutate) {
  const update = focusStateQueue.then(async () => {
    const focusState = await readFocusState();
    mutate(focusState);
    await chrome.storage.session.set({ [FOCUS_STATE_KEY]: focusState });
  });
  focusStateQueue = update.catch(() => undefined);
  return update;
}

/** @param {chrome.tabs.Tab} tab */
async function rememberFocusedSplitTab(tab) {
  const tabId = tab.id;
  if (tabId === undefined || !isSplitTab(tab, chrome.tabs.SPLIT_VIEW_ID_NONE)) return;

  await mutateFocusState((focusState) => {
    setRememberedTabId(focusState, tab.windowId, tab.splitViewId, tabId);
  });
}

/**
 * @param {chrome.tabs.Tab | null} tab
 * @param {number | undefined} activeTabId
 */
async function activateTab(tab, activeTabId) {
  if (tab?.id === undefined) return;
  if (tab.id !== activeTabId) await chrome.tabs.update(tab.id, { active: true });
  await rememberFocusedSplitTab(tab);
}

/**
 * @param {chrome.tabs.Tab} tab
 * @returns {tab is chrome.tabs.Tab & { id: number }}
 */
function isActiveTab(tab) {
  return tab.active && tab.id !== undefined;
}

/** @param {readonly chrome.tabs.Tab[]} tabs */
function recentTabBlocks(tabs) {
  return sortTabBlocksByRecentUse(buildTabBlocks(tabs, chrome.tabs.SPLIT_VIEW_ID_NONE));
}

/** @param {chrome.tabs.Tab} tab */
function tabSubtitle(tab) {
  const value = tab.url || tab.pendingUrl || "";
  try {
    const url = new URL(value);
    return url.hostname || url.protocol.replace(":", "");
  } catch {
    return value;
  }
}

/**
 * @param {chrome.tabs.Tab} tab
 * @returns {TabViewerTab}
 */
function tabForViewer(tab) {
  return {
    title: tab.title || "Untitled tab",
    subtitle: tabSubtitle(tab),
    favIconUrl: tab.favIconUrl || "",
  };
}

/**
 * @param {readonly TabBlock[]} blocks
 * @param {FocusState} focusState
 * @returns {TabViewerItem[]}
 */
function viewerItems(blocks, focusState) {
  return blocks.map((block) => {
    if (block.type === "tab") {
      return { key: block.key, type: "tab", tab: tabForViewer(block.members[0]) };
    }
    const focusedTab = selectBlockMember(block, focusState);
    return {
      key: block.key,
      type: "split",
      members: block.members.map(tabForViewer),
      focusedIndex: block.members.findIndex((member) => member === focusedTab),
    };
  });
}

/** @param {ViewerSession} session */
async function hideViewer(session) {
  /** @type {TabViewerCommand} */
  const message = { type: "helium-tab-viewer:hide", sessionId: session.id };
  try {
    await chrome.tabs.sendMessage(session.originTabId, message);
  } catch {
    // The origin tab may be closed, navigating, or protected.
  }
}

/**
 * Displays `blocks` in the session's origin tab, injecting the viewer first
 * when the tab's document does not have it yet.
 * @param {ViewerSession} session
 * @param {readonly TabBlock[]} blocks
 * @param {FocusState} focusState
 * @returns {Promise<boolean>} false when the tab cannot display the viewer.
 */
async function showViewer(session, blocks, focusState) {
  /** @type {TabViewerCommand} */
  const message = {
    type: "helium-tab-viewer:show",
    sessionId: session.id,
    accentColor: session.accentColor,
    items: viewerItems(blocks, focusState),
    selectedIndex: blocks.findIndex(
      (block) => block.key === session.selectedBlockKey,
    ),
  };
  try {
    if (await chrome.tabs.sendMessage(session.originTabId, message) === true) {
      return true;
    }
  } catch {
    // No viewer is listening in the tab's current document.
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId: session.originTabId },
      files: ["src/content/tab-viewer.js"],
    });
    return await chrome.tabs.sendMessage(session.originTabId, message) === true;
  } catch {
    // The origin tab may be closed, navigating, or protected.
    return false;
  }
}

/**
 * Ends `session` without navigating, unless it already ended.
 * @param {ViewerSession} session
 */
async function cancelViewerSession(session) {
  if (viewerSessions.get(session.windowId) !== session) return;
  viewerSessions.delete(session.windowId);
  await hideViewer(session);
}

/**
 * Ends `session` by activating its selected block, unless it already ended.
 * @param {ViewerSession} session
 */
async function commitViewerSession(session) {
  if (viewerSessions.get(session.windowId) !== session) return;
  viewerSessions.delete(session.windowId);

  const [, tabs, focusState] = await Promise.all([
    hideViewer(session),
    chrome.tabs.query({ windowId: session.windowId }),
    getFocusState(),
  ]);
  const selectedBlock = buildTabBlocks(tabs, chrome.tabs.SPLIT_VIEW_ID_NONE).find(
    (block) => block.key === session.selectedBlockKey,
  );
  if (!selectedBlock) return;

  const activeTab = tabs.find(isActiveTab);
  await activateTab(selectBlockMember(selectedBlock, focusState), activeTab?.id);
}

/**
 * Closes the selected block's target tab and moves the selection to the block
 * that takes its place, keeping `session` open unless it already ended or the
 * closed tab was its origin.
 * @param {ViewerSession} session
 */
async function closeViewerSelection(session) {
  const { windowId } = session;
  if (viewerSessions.get(windowId) !== session) return;

  const [tabs, focusState] = await Promise.all([
    chrome.tabs.query({ windowId }),
    getFocusState(),
  ]);
  const blocks = recentTabBlocks(tabs);
  const selectedIndex = blocks.findIndex(
    (block) => block.key === session.selectedBlockKey,
  );
  const target = selectBlockMember(blocks[selectedIndex], focusState);
  if (target?.id === undefined) return;

  await chrome.tabs.remove(target.id);
  if (
    target.id === session.originTabId ||
    viewerSessions.get(windowId) !== session
  ) {
    return;
  }

  const remainingBlocks = recentTabBlocks(await chrome.tabs.query({ windowId }));
  if (!remainingBlocks.length) {
    await cancelViewerSession(session);
    return;
  }

  const nextIndex = Math.min(selectedIndex, remainingBlocks.length - 1);
  session.selectedBlockKey = remainingBlocks[nextIndex].key;
  // A missed update only leaves the viewer stale: commit and cancel act on
  // the session's selection.
  await showViewer(session, remainingBlocks, focusState);
}

/**
 * Opens the tab viewer in `activeTab`, or advances its open session's
 * selection, falling back to activating the block directly when the tab
 * cannot display the viewer.
 * @param {Direction} direction
 * @param {chrome.tabs.Tab & { id: number }} activeTab
 * @param {readonly chrome.tabs.Tab[]} tabs `activeTab`'s window.
 * @param {ViewerSession | undefined} session `activeTab`'s open session.
 */
async function runBlockViewer(direction, activeTab, tabs, session) {
  const blocks = recentTabBlocks(tabs);
  const selectedIndex = getAdjacentBlockIndex(
    blocks,
    activeTab.id,
    session?.selectedBlockKey,
    direction,
  );
  if (selectedIndex === -1) return;
  const selectedBlockKey = blocks[selectedIndex].key;

  const [focusState, accentColor] = await Promise.all([
    getFocusState(),
    session?.accentColor ?? getSettings(["commandBarColor"])
      .then((settings) => settings.commandBarColor),
  ]);
  if (session) {
    session.selectedBlockKey = selectedBlockKey;
  } else {
    session = {
      id: crypto.randomUUID(),
      windowId: activeTab.windowId,
      originTabId: activeTab.id,
      accentColor,
      selectedBlockKey,
    };
    viewerSessions.set(activeTab.windowId, session);
  }

  if (!await showViewer(session, blocks, focusState)) {
    if (viewerSessions.get(activeTab.windowId) === session) {
      viewerSessions.delete(activeTab.windowId);
    }
    const target = selectBlockMember(blocks[selectedIndex], focusState);
    await activateTab(target, activeTab.id);
  }
}

/** @param {NavigationCommand} command */
async function runCommand(command) {
  let tabs = await chrome.tabs.query({ lastFocusedWindow: true });
  let activeTab = tabs.find(isActiveTab);
  if (!activeTab) return;

  let session = viewerSessions.get(activeTab.windowId);
  if (session && session.originTabId !== activeTab.id) {
    await cancelViewerSession(session);
    session = undefined;
  }

  // An open viewer session already ran cleanup when it started.
  if (!(command.type === "block" && session)) {
    try {
      await runMaintenance(activeTab.id);
    } catch (error) {
      // Cleanup should never prevent the requested navigation.
      console.info("Could not clean up tabs", error);
    }

    // Cleanup can remove tabs from the active window, so refresh them.
    tabs = await chrome.tabs.query({ windowId: activeTab.windowId });
    activeTab = tabs.find(isActiveTab);
    if (!activeTab) return;
  }

  if (command.type === "block") {
    await runBlockViewer(command.direction, activeTab, tabs, session);
  } else {
    const target = getSplitPaneCycleTarget(
      tabs,
      activeTab.id,
      command.direction,
      chrome.tabs.SPLIT_VIEW_ID_NONE,
    );
    await activateTab(target, activeTab.id);
  }
}

chrome.commands.onCommand.addListener((commandName) => {
  const command = COMMANDS.get(commandName);
  if (!command) return;
  enqueueNavigation(
    `Split navigation command failed: ${commandName}`,
    () => runCommand(command),
  );
});

chrome.runtime.onMessage.addListener((message, sender) => {
  const session = sender.tab?.windowId === undefined
    ? undefined
    : viewerSessions.get(sender.tab.windowId);
  if (
    !session ||
    sender.tab?.id !== session.originTabId ||
    message?.sessionId !== session.id
  ) {
    return;
  }

  // Only the session's viewer knows its random session ID.
  /** @type {TabViewerEvent} */
  const event = message;
  switch (event.type) {
    case "helium-tab-viewer:hover":
      session.selectedBlockKey = event.blockKey;
      break;
    case "helium-tab-viewer:select":
      session.selectedBlockKey = event.blockKey;
      enqueueNavigation("Tab viewer commit failed", () => commitViewerSession(session));
      break;
    case "helium-tab-viewer:commit":
      enqueueNavigation("Tab viewer commit failed", () => commitViewerSession(session));
      break;
    case "helium-tab-viewer:close-selected":
      if (event.blockKey) session.selectedBlockKey = event.blockKey;
      enqueueNavigation(
        "Closing viewer selection failed",
        () => closeViewerSelection(session),
      );
      break;
    case "helium-tab-viewer:cancel":
      enqueueNavigation("Tab viewer cancel failed", () => cancelViewerSession(session));
      break;
    case "helium-tab-viewer:heartbeat":
      break;
  }
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  const session = viewerSessions.get(windowId);
  if (session && session.originTabId !== tabId) void cancelViewerSession(session);
  chrome.tabs.get(tabId).then(rememberFocusedSplitTab).catch(() => {
    // The tab can disappear before the asynchronous lookup finishes.
  });
});

chrome.tabs.onRemoved.addListener((tabId, { windowId }) => {
  const session = viewerSessions.get(windowId);
  if (session?.originTabId === tabId) void cancelViewerSession(session);
  mutateFocusState((focusState) => {
    for (const [key, rememberedTabId] of Object.entries(focusState)) {
      if (rememberedTabId === tabId) delete focusState[key];
    }
  }).catch((error) => console.error("Could not forget a closed tab", error));
});

chrome.windows.onRemoved.addListener((windowId) => {
  const session = viewerSessions.get(windowId);
  if (session) void cancelViewerSession(session);
});
