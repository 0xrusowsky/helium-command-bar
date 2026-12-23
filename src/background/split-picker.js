import { getBookmarks } from "./bookmarks.js";
import { commandBarTab, readInput } from "./command-bar.js";
import {
  attachBookmarkMetadata,
  bookmarksInFolders,
  filterRecentlyClosed,
  filterTabs,
  resolveInput,
  sessionToItem
} from "../shared/search.js";
import { isSplitTab } from "../shared/navigation.js";
import { getSettings } from "../shared/settings.js";

/** @typedef {import("../shared/split-picker-protocol.js").SplitPickerQueryResponse} SplitPickerQueryResponse */
/** @typedef {import("../shared/split-picker-protocol.js").SplitPickerActionResponse} SplitPickerActionResponse */

const NATIVE_SPLIT_PICKER_URL = "chrome://tab-search.top-chrome/split_new_tab_page.html";
/** Extension-root path of the enhanced split picker page. */
export const SPLIT_PICKER_PAGE = "src/pages/split-picker/split-picker.html";
const RECENTLY_CLOSED_LIMIT = 25;
/** @type {Set<number>} */
const interceptingSplitTabs = new Set();

/**
 * @param {string} input
 * @param {number} pickerTabId
 * @returns {Promise<SplitPickerQueryResponse>}
 */
async function querySplitPickerRows(input, pickerTabId) {
  const [tabs, sessions, bookmarks, settings] = await Promise.all([
    chrome.tabs.query({}),
    chrome.sessions.getRecentlyClosed({ maxResults: RECENTLY_CLOSED_LIMIT }),
    getBookmarks(),
    getSettings(["showFavorites", "showRecentlyClosed", "favoriteFolderIds"])
  ]);
  const enabledBookmarks = settings.showFavorites
    ? bookmarksInFolders(bookmarks, settings.favoriteFolderIds)
    : [];
  const pickerPageUrl = chrome.runtime.getURL(SPLIT_PICKER_PAGE);
  const eligibleTabs = attachBookmarkMetadata(tabs.filter(
    /** @returns {tab is chrome.tabs.Tab & { id: number }} */
    (tab) =>
      tab.id !== undefined &&
      tab.id !== pickerTabId &&
      !isSplitTab(tab, chrome.tabs.SPLIT_VIEW_ID_NONE) &&
      tab.url !== pickerPageUrl
  ), enabledBookmarks);
  const matchedTabs = filterTabs(eligibleTabs, input);
  const matchedClosed = settings.showRecentlyClosed
    ? filterRecentlyClosed(sessions, input)
    : [];
  const target = resolveInput(input);

  return {
    rows: [
      ...(target ? [/** @type {const} */ ({ kind: "launch", target })] : []),
      ...matchedTabs.map((tab) => /** @type {const} */ ({ kind: "tab", tab: commandBarTab(tab) })),
      ...matchedClosed.map((closed) => /** @type {const} */ ({ kind: "closed", closed }))
    ],
    label: `${matchedTabs.length} open · ${matchedClosed.length} recently closed`
  };
}

/**
 * Handles a `split-picker:*` message (a `SplitPickerMessage`) from the split picker page open in `senderTab`.
 * @param {{ type: string, [field: string]: unknown }} message Untrusted payload; fields are validated here.
 * @param {chrome.tabs.Tab} senderTab
 * @returns {Promise<SplitPickerQueryResponse | SplitPickerActionResponse | undefined>} `undefined` for unknown message types.
 * @throws {Error} If the payload or sender tab is invalid.
 */
export async function handleSplitPickerMessage(message, senderTab) {
  const pickerTabId = senderTab.id;
  if (pickerTabId === undefined) throw new Error("Invalid sender tab");

  switch (message.type) {
    case "split-picker:query":
      return querySplitPickerRows(readInput(message.query), pickerTabId);

    case "split-picker:open-input": {
      const target = resolveInput(readInput(message.input));
      if (!target) return { ok: false };

      if (target.kind === "url") {
        await chrome.tabs.update(pickerTabId, { url: target.url });
      } else if (chrome.search?.query) {
        await chrome.tabs.update(pickerTabId, { active: true });
        chrome.search.query({ text: target.text, disposition: "CURRENT_TAB" });
      } else {
        await chrome.tabs.update(pickerTabId, {
          url: `https://www.google.com/search?q=${encodeURIComponent(target.text)}`
        });
      }
      return { ok: true };
    }

    case "split-picker:open-tab": {
      const tabId = Number(message.tabId);
      if (!Number.isInteger(tabId)) throw new Error("Invalid tab");
      const sourceTab = await chrome.tabs.get(tabId);
      const url = sourceTab.url || sourceTab.pendingUrl;
      if (!url) return { ok: false };
      await chrome.tabs.update(pickerTabId, { url });
      return { ok: true };
    }

    case "split-picker:open-closed": {
      const { sessionId } = message;
      if (typeof sessionId !== "string" || !sessionId) throw new Error("Invalid session");
      const sessions = await chrome.sessions.getRecentlyClosed({ maxResults: RECENTLY_CLOSED_LIMIT });
      const item = sessions.map(sessionToItem).find((candidate) => candidate?.sessionId === sessionId);
      if (!item?.url) return { ok: false };
      await chrome.tabs.update(pickerTabId, { url: item.url });
      return { ok: true };
    }

    case "split-picker:close":
      await chrome.tabs.remove(pickerTabId);
      return { ok: true };

    default:
      return undefined;
  }
}

/** @param {chrome.tabs.Tab} tab */
async function enhanceNativeSplitPicker(tab) {
  const tabId = tab.id;
  if (
    tabId === undefined ||
    !tab.url?.startsWith(NATIVE_SPLIT_PICKER_URL) ||
    !isSplitTab(tab, chrome.tabs.SPLIT_VIEW_ID_NONE) ||
    interceptingSplitTabs.has(tabId)
  ) {
    return;
  }

  interceptingSplitTabs.add(tabId);
  try {
    await chrome.tabs.update(tabId, {
      url: chrome.runtime.getURL(SPLIT_PICKER_PAGE)
    });
  } catch (error) {
    console.error("Could not open the enhanced split picker", error);
  } finally {
    interceptingSplitTabs.delete(tabId);
  }
}

async function scanForNativeSplitPickers() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(enhanceNativeSplitPicker));
}

chrome.tabs.onCreated.addListener((tab) => void enhanceNativeSplitPicker(tab));
chrome.tabs.onUpdated.addListener((_tabId, _changeInfo, tab) => void enhanceNativeSplitPicker(tab));
chrome.tabs.onRemoved.addListener((tabId) => interceptingSplitTabs.delete(tabId));
chrome.runtime.onInstalled.addListener(() => void scanForNativeSplitPickers());
chrome.runtime.onStartup.addListener(() => void scanForNativeSplitPickers());
