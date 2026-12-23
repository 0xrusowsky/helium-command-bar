/** @import { CommandBarActionResult, CommandBarChildRow, CommandBarOverlaySession, CommandBarPage, CommandBarResults, CommandBarRow, CommandBarSection, CommandBarTab } from "../shared/command-bar-protocol.js" */
/** @import { ResultSection, TabBookmarkMetadata } from "../shared/search.js" */
import { getBookmarks, invalidateBookmarks } from "./bookmarks.js";
import { clearInactiveSplitBlur, ensureInactiveSplitBlur } from "./inactive-split-blur.js";
import { runMaintenance } from "./maintenance.js";
import {
  attachBookmarkMetadata,
  bookmarkUrlKey,
  bookmarksInFolders,
  displayTabTitle,
  filterBookmarks,
  filterHistory,
  filterRecentlyClosed,
  filterSettings,
  filterTabActions,
  filterTabBlocks,
  getSettingById,
  getSettingForTab,
  hostnameFor,
  resolveInput
} from "../shared/search.js";
import { getSettings, saveSettings } from "../shared/settings.js";
import { commandBarThemeCss } from "../shared/theme.js";
import { getExtensionUpdateState } from "../shared/update.js";

const MAX_INPUT_LENGTH = 4096;
// A split view has only a handful of panes.
const MAX_BLURRED_PARTNERS = 16;

/** @typedef {chrome.tabs.Tab & { id: number }} IdentifiedTab */

/** @type {Promise<string> | undefined} */
let commandBarCssPromise;

/** @returns {Promise<string>} The popup stylesheet adapted to the overlay's shadow root, without the theme. */
function getCommandBarCss() {
  if (!commandBarCssPromise) {
    commandBarCssPromise = fetch(chrome.runtime.getURL("src/pages/popup/popup.css"))
      .then((response) => response.text())
      .then((css) => `${css.replaceAll(":root", ":host")}
        :host {
          color-scheme: light dark;
        }
        .command-bar {
          width: min(620px, calc(100vw - 32px));
          max-height: min(580px, calc(100vh - 40px));
          overflow: hidden;
          border-radius: 15px;
          color: var(--text);
          font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          box-shadow: 0 24px 80px rgba(0, 0, 0, 0.35);
        }
      `);
  }
  return commandBarCssPromise;
}

/**
 * @param {chrome.tabs.Tab} tab
 * @returns {tab is IdentifiedTab}
 */
function hasTabId(tab) {
  return tab.id !== undefined;
}

/**
 * @param {unknown} value
 * @returns {value is number}
 */
function isTabId(value) {
  return typeof value === "number" && Number.isInteger(value);
}

/**
 * Reads untrusted typed text from a message field.
 * @param {unknown} value
 * @returns {string} The typed text capped at MAX_INPUT_LENGTH characters; empty when absent.
 */
export function readInput(value) {
  return typeof value === "string" ? value.slice(0, MAX_INPUT_LENGTH) : "";
}

/**
 * @param {unknown} value
 * @param {string} name Names the field in the error.
 * @returns {string}
 * @throws {Error} when `value` is not a non-empty string.
 */
function readId(value, name) {
  if (typeof value !== "string" || !value) throw new Error(`Invalid ${name}`);
  return value;
}

/** @param {Pick<chrome.tabs.Tab, "url" | "pendingUrl">} tab */
function tabUrl(tab) {
  return tab.url || tab.pendingUrl || "";
}

/** @param {string} pageUrl */
function faviconUrlForPage(pageUrl) {
  const url = new URL(chrome.runtime.getURL("/_favicon/"));
  url.searchParams.set("pageUrl", pageUrl);
  url.searchParams.set("size", "32");
  return url.href;
}

/**
 * @param {string} title
 * @param {string} url
 * @param {string} favIconUrl
 * @returns {CommandBarPage}
 */
function commandBarPage(title, url, favIconUrl) {
  return {
    title,
    url,
    hostname: hostnameFor({ url }),
    // Web pages and extension pages cannot load chrome:// icons.
    favIconUrl: favIconUrl.startsWith("chrome://") ? "" : favIconUrl
  };
}

/**
 * Returns the display data extension pages show for an open tab.
 * @param {IdentifiedTab & Partial<TabBookmarkMetadata>} tab
 * @returns {CommandBarTab}
 */
export function commandBarTab(tab) {
  return {
    ...commandBarPage(displayTabTitle(tab), tabUrl(tab), tab.favIconUrl || ""),
    id: tab.id,
    active: tab.active,
    pinned: tab.pinned,
    bookmarkId: tab.bookmarkId || null
  };
}

/**
 * Returns the tab a request acts on: the overlay's own tab, or for the popup,
 * which has no tab, the active tab of the last-focused window.
 * @param {chrome.runtime.MessageSender} sender
 * @returns {Promise<IdentifiedTab>}
 */
async function resolveRequesterTab(sender) {
  const tab = sender.tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!tab || !hasTabId(tab)) throw new Error("No requester tab");
  return tab;
}

/** @param {number} tabId */
async function focusTab(tabId) {
  const tab = await chrome.tabs.update(tabId, { active: true });
  if (!tab) throw new Error("Could not activate tab");
  await chrome.windows.update(tab.windowId, { focused: true });
}

/**
 * Opens `url` in a new active tab in the requester tab's window.
 * @param {string} url
 * @param {chrome.runtime.MessageSender} sender
 */
async function openInNewTab(url, sender) {
  const requesterTab = await resolveRequesterTab(sender);
  await chrome.tabs.create({ url, active: true, windowId: requesterTab.windowId });
}

/**
 * Searches open tabs, bookmarks, history and commands for `query` as seen from
 * `requesterTab`, which is left out of the open tabs and is the target of tab
 * actions.
 * @param {string} query
 * @param {IdentifiedTab} requesterTab
 * @returns {Promise<CommandBarResults>}
 */
async function queryRows(query, requesterTab) {
  const [allTabs, sessions, bookmarks, historyItems, settings, updateState] = await Promise.all([
    chrome.tabs.query({}),
    chrome.sessions.getRecentlyClosed({ maxResults: 25 }),
    getBookmarks(),
    query.trim() ? chrome.history.search({ text: query, startTime: 0, maxResults: 500 }) : [],
    getSettings(["defaultSplitMode", "showFavorites", "showRecentlyClosed", "favoriteFolderIds", "resultSectionOrder"]),
    getExtensionUpdateState()
  ]);

  // Tabs showing a browser destination appear as that destination, preferring
  // the active, then the most recently used, tab for each.
  /** @type {Map<string, IdentifiedTab>} */
  const openSettingTabs = new Map();
  /** @type {IdentifiedTab[]} */
  const otherTabs = [];
  for (const tab of allTabs.filter(hasTabId)) {
    const setting = getSettingForTab(tab);
    if (!setting) {
      if (tab.id !== requesterTab.id) otherTabs.push(tab);
      continue;
    }
    const current = openSettingTabs.get(setting.id);
    if (
      !current ||
      (Number(tab.active) - Number(current.active) || (tab.lastAccessed ?? 0) - (current.lastAccessed ?? 0)) > 0
    ) {
      openSettingTabs.set(setting.id, tab);
    }
  }
  /** @param {string} settingId */
  const openSettingTab = (settingId) => {
    const tab = openSettingTabs.get(settingId);
    return tab ? commandBarTab(tab) : null;
  };

  // The requester's bookmark state drives the favorite action even when
  // bookmarks are hidden from results.
  const configuredBookmarks = bookmarksInFolders(bookmarks, settings.favoriteFolderIds);
  const [requesterActionTab, ...bookmarkedTabs] = attachBookmarkMetadata(
    [requesterTab, ...otherTabs],
    configuredBookmarks
  );
  /** @type {Array<IdentifiedTab & Partial<TabBookmarkMetadata>>} */
  const regularTabs = settings.showFavorites ? bookmarkedTabs : otherTabs;

  const matchedBlocks = filterTabBlocks(regularTabs, query, chrome.tabs.SPLIT_VIEW_ID_NONE);
  const matchedBookmarks = settings.showFavorites
    ? filterBookmarks(configuredBookmarks, query, regularTabs)
    : [];
  const matchedClosed = settings.showRecentlyClosed ? filterRecentlyClosed(sessions, query) : [];
  const matchedHistory = filterHistory(historyItems, query, {
    excludedUrls: [
      ...allTabs.map(tabUrl),
      ...sessions.flatMap((session) => (session.tab ? [session.tab] : session.window?.tabs ?? []).map(tabUrl))
    ],
    bookmarkUrls: matchedBookmarks.map((bookmark) => bookmark.url)
  });

  /** @type {CommandBarRow[]} */
  const openRows = matchedBlocks.map((block) => {
    if (block.type !== "split") return { kind: "tab", tab: commandBarTab(block.members[0]) };
    const representative = block.members.find((tab) => tab.active) ??
      block.members.reduce((latest, tab) => (tab.lastAccessed ?? 0) > (latest.lastAccessed ?? 0) ? tab : latest);
    return {
      kind: "split",
      splitKey: block.key,
      tabs: block.members.map(commandBarTab),
      representativeTabId: representative.id
    };
  });

  const extensionSettings = getSettingById("extension-settings");
  /** @type {CommandBarChildRow[]} */
  const extensionChildRows = [
    ...(extensionSettings
      ? [{ kind: /** @type {const} */ ("setting"), setting: extensionSettings, tab: openSettingTab(extensionSettings.id) }]
      : []),
    { kind: "reload", description: "Reload the Helium Command Bar extension" }
  ];
  /** @type {CommandBarRow[]} */
  const settingRows = filterSettings(query).map((setting) => ({
    kind: "setting",
    setting,
    tab: openSettingTab(setting.id),
    children: setting.id === "extensions" ? extensionChildRows : []
  }));
  /** @type {CommandBarRow[]} */
  const actionRows = filterTabActions(query, requesterActionTab).map((action) => ({ kind: "tab-action", action }));
  const target = resolveInput(query);
  /** @type {CommandBarRow[]} */
  const searchRows = [
    ...(updateState?.updateAvailable
      ? [{ kind: /** @type {const} */ ("reload"), description: `Reload version ${updateState.availableVersion}` }]
      : []),
    ...(target ? [{ kind: /** @type {const} */ ("launch"), target }] : []),
    ...settingRows,
    ...actionRows
  ];

  /** @type {Record<ResultSection, CommandBarRow[]>} */
  const sectionRows = {
    open: openRows,
    favorites: matchedBookmarks.map((bookmark) => ({
      kind: "bookmark",
      bookmark: {
        ...commandBarPage(bookmark.title, bookmark.url, faviconUrlForPage(bookmark.url)),
        id: bookmark.id,
        folder: bookmark.folder
      }
    })),
    closed: [
      ...matchedClosed.map((closed) => ({
        kind: /** @type {const} */ ("closed"),
        closed: {
          ...commandBarPage(closed.title, closed.url, closed.favIconUrl || faviconUrlForPage(closed.url)),
          sessionId: closed.sessionId
        }
      })),
      ...matchedHistory.map((history) => ({
        kind: /** @type {const} */ ("history"),
        history: commandBarPage(history.title, history.url, faviconUrlForPage(history.url))
      }))
    ]
  };
  /** @type {CommandBarSection[]} */
  const sections = [
    { id: "search", rows: searchRows },
    ...settings.resultSectionOrder.map((id) => ({ id, rows: sectionRows[id] }))
  ];

  const openTabCount = matchedBlocks.reduce((count, block) => count + block.members.length, 0);
  const historyCount = matchedClosed.length + matchedHistory.length;
  const matchCount = openTabCount + matchedBookmarks.length + historyCount + settingRows.length + actionRows.length;
  return {
    sections: sections.filter((section) => section.rows.length > 0),
    label: !query.trim() || matchCount > 0
      ? `${openTabCount} open · ${matchedBookmarks.length} bookmarks · ${historyCount} history`
      : "No matching tabs",
    defaultSplitExpanded: settings.defaultSplitMode === "expanded"
  };
}

/**
 * Handles a `helium-command-bar:*` request from the overlay or the popup, as
 * described by `CommandBarRequest` in src/shared/command-bar-protocol.js.
 * @param {{ type: string } & Record<string, unknown>} message Untrusted; every field is validated.
 * @param {chrome.runtime.MessageSender} sender
 * @returns {Promise<CommandBarResults | CommandBarOverlaySession | CommandBarActionResult | undefined>}
 *   The request's response, or undefined for an unknown request type.
 * @throws {Error} when a field is invalid, there is no requester tab, or the browser rejects the action.
 */
export async function handleCommandBarMessage(message, sender) {
  switch (message.type) {
    case "helium-command-bar:open-overlay": {
      const requesterTab = await resolveRequesterTab(sender);
      const [css, { commandBarColor }, blurredPartnerIds, results] = await Promise.all([
        getCommandBarCss(),
        getSettings(["commandBarColor"]),
        ensureInactiveSplitBlur(requesterTab),
        queryRows("", requesterTab)
      ]);
      return { css: `${css}\n${commandBarThemeCss(commandBarColor, ":host")}`, blurredPartnerIds, results };
    }

    case "helium-command-bar:close-overlay":
    case "helium-command-bar:reload-extension": {
      const requesterTab = await resolveRequesterTab(sender);
      const blurredPartnerIds = Array.isArray(message.blurredPartnerIds)
        ? message.blurredPartnerIds.slice(0, MAX_BLURRED_PARTNERS).filter(isTabId)
        : [];
      await clearInactiveSplitBlur(requesterTab.id, blurredPartnerIds);
      if (message.type === "helium-command-bar:reload-extension") chrome.runtime.reload();
      return { ok: true };
    }

    case "helium-command-bar:query":
      return queryRows(readInput(message.query), await resolveRequesterTab(sender));

    case "helium-command-bar:activate-tab":
      if (!isTabId(message.tabId)) throw new Error("Invalid tab");
      await focusTab(message.tabId);
      return { ok: true };

    case "helium-command-bar:close-tab":
      if (!isTabId(message.tabId)) throw new Error("Invalid tab");
      await chrome.tabs.remove(message.tabId);
      return { ok: true };

    case "helium-command-bar:set-pinned": {
      const requesterTab = await resolveRequesterTab(sender);
      await chrome.tabs.update(requesterTab.id, { pinned: message.pinned === true });
      return { ok: true };
    }

    case "helium-command-bar:set-favorite": {
      const requesterTab = await resolveRequesterTab(sender);
      const pageUrl = tabUrl(requesterTab);
      if (!pageUrl) return { ok: false };
      const pageKey = bookmarkUrlKey(pageUrl);
      const [bookmarks, { favoriteFolderIds }] = await Promise.all([
        getBookmarks(),
        getSettings(["favoriteFolderIds"])
      ]);
      const favoriteMatches = bookmarksInFolders(
        bookmarks.filter((bookmark) => bookmarkUrlKey(bookmark.url) === pageKey),
        favoriteFolderIds
      );

      if (message.favorite === true) {
        if (!favoriteMatches.length) {
          /** @type {chrome.bookmarks.CreateDetails} */
          const createDetails = { title: displayTabTitle(requesterTab) || pageUrl, url: pageUrl };
          if (favoriteFolderIds) {
            /** @type {string | undefined} */
            let parentId = favoriteFolderIds[0];
            if (!parentId) {
              const [root] = await chrome.bookmarks.getTree();
              parentId = root?.children?.find((node) => !node.url)?.id;
              if (parentId) await saveSettings({ favoriteFolderIds: [parentId] });
            }
            if (parentId) createDetails.parentId = parentId;
          }
          await chrome.bookmarks.create(createDetails);
        }
      } else {
        const bookmark = favoriteMatches.find((candidate) => candidate.id === message.bookmarkId) ??
          favoriteMatches[0];
        if (bookmark) await chrome.bookmarks.remove(bookmark.id);
      }
      invalidateBookmarks();
      return { ok: true };
    }

    case "helium-command-bar:restore-session":
      await chrome.sessions.restore(readId(message.sessionId, "session"));
      return { ok: true };

    case "helium-command-bar:open-setting": {
      const setting = typeof message.settingId === "string" ? getSettingById(message.settingId) : null;
      if (!setting) throw new Error("Unknown browser destination");
      if (message.tabId !== null) {
        if (!isTabId(message.tabId)) throw new Error("Invalid tab");
        if (getSettingForTab(await chrome.tabs.get(message.tabId))?.id === setting.id) {
          await focusTab(message.tabId);
          return { ok: true };
        }
      }
      await openInNewTab(setting.extensionOptions ? chrome.runtime.getURL(setting.url) : setting.url, sender);
      return { ok: true };
    }

    case "helium-command-bar:open-bookmark": {
      const [bookmark] = await chrome.bookmarks.get(readId(message.bookmarkId, "bookmark"));
      if (!bookmark?.url) return { ok: false };
      const bookmarkKey = bookmarkUrlKey(bookmark.url);
      const existingTab = (await chrome.tabs.query({}))
        .filter(hasTabId)
        .find((tab) => bookmarkUrlKey(tabUrl(tab)) === bookmarkKey);
      if (existingTab) await focusTab(existingTab.id);
      else await openInNewTab(bookmark.url, sender);
      return { ok: true };
    }

    case "helium-command-bar:open-history": {
      const target = resolveInput(readInput(message.url));
      if (target?.kind !== "url") throw new Error("Invalid history URL");
      await openInNewTab(target.url, sender);
      return { ok: true };
    }

    case "helium-command-bar:open-input": {
      const target = resolveInput(readInput(message.input));
      if (!target) return { ok: false };
      if (target.kind === "url") await openInNewTab(target.url, sender);
      else await chrome.search.query({ text: target.text, disposition: "NEW_TAB" });
      return { ok: true };
    }

    default:
      return undefined;
  }
}

/** @param {IdentifiedTab} tab */
async function openAnchoredFallback(tab) {
  await chrome.action.setPopup({ tabId: tab.id, popup: "src/pages/popup/popup.html" });
  try {
    await chrome.action.openPopup({ windowId: tab.windowId });
    // Changing the future action behavior does not close the popup that is
    // already open. The next invocation can therefore try the overlay again.
    await chrome.action.setPopup({ tabId: tab.id, popup: "" });
  } catch (error) {
    // Older Chromium builds may not support openPopup(). Leave the normal
    // popup assigned so the user can open it by clicking the toolbar action.
    console.info("Click the toolbar action to open the command bar on this protected page", error);
  }
}

/** @param {chrome.tabs.Tab | undefined} tab */
async function openCommandBar(tab) {
  if (!tab || !hasTabId(tab)) return;

  // Reassert the active browser window and tab before injecting. This gives
  // the page a chance to reclaim native focus from browser-owned controls such
  // as the find bar; the overlay follows up by focusing its query input.
  try {
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tab.id, { active: true });
  } catch {
    // The invocation can still succeed if the window or tab changed mid-flight.
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["src/content/command-bar-view.js", "src/content/overlay.js"]
    });
  } catch (error) {
    // Chromium blocks content scripts on internal pages, the Web Store, and
    // other protected surfaces. Fall back to the original anchored popup.
    console.info("Using the anchored popup on this protected page", error);
    await openAnchoredFallback(tab);
  }

  // Maintenance must not delay injection: users often begin typing
  // immediately after the shortcut, while the page still owns input focus.
  void runMaintenance(tab.id).catch((error) => {
    // Cleanup is optional and should never affect the command bar.
    console.info("Could not clean up tabs", error);
  });
}

chrome.action.onClicked.addListener(openCommandBar);
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "open-command-bar") return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    // Extension shortcuts also fire while the address bar or another browser
    // control has keyboard focus; that control already handles the input, so
    // only open when the page itself is focused.
    if (tab && hasTabId(tab)) {
      const [focusCheck] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => document.hasFocus()
      }).catch(() => {
        // Protected pages reject injection; openCommandBar falls back to the popup there.
        return [];
      });
      if (focusCheck?.result === false) return;
    }
    await openCommandBar(tab);
  } catch (error) {
    console.error(`Could not handle command ${command}`, error);
  }
});
