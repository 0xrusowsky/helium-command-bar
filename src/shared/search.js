/** @import { BlockTab, TabBlock } from "./navigation.js" */
import { buildTabBlocks } from "./navigation.js";

/**
 * The page fields text search reads. `searchTitle`, when set, is matched in
 * place of `title`.
 * @typedef {object} SearchablePage
 * @property {string} [title]
 * @property {string} [searchTitle]
 * @property {string} [url]
 * @property {string} [pendingUrl]
 */

/** @typedef {"open" | "favorites" | "closed"} ResultSection */

/**
 * A browser destination the command bar can open and recognize in open tabs.
 * @typedef {object} SettingsEntry
 * @property {string} id
 * @property {string} title
 * @property {string} url browser URL, or an extension-root-relative page path when `extensionOptions` is set.
 * @property {string} description
 * @property {string} keywords space-separated extra search terms.
 * @property {"settings" | "keyboard" | "extensions" | "bookmarks"} icon
 * @property {readonly string[]} aliases URL prefixes identifying a tab that shows this destination.
 * @property {true} [extensionOptions] set only for this extension's options page.
 * @property {true} [hidden] excluded from search results.
 */

/**
 * A command on the current tab, with its effect precomputed from the tab's state.
 * @typedef {{
 *   id: "toggle-pin",
 *   title: string,
 *   description: string,
 *   keywords: string,
 *   icon: "pin",
 *   nextPinned: boolean,
 * } | {
 *   id: "toggle-favorite",
 *   title: string,
 *   description: string,
 *   keywords: string,
 *   icon: "favorite",
 *   nextFavorite: boolean,
 *   bookmarkId: string | null,
 * }} TabAction
 */

/**
 * Bookmark fields merged into a tab whose URL is bookmarked.
 * @typedef {object} TabBookmarkMetadata
 * @property {string} bookmarkId
 * @property {string} bookmarkTitle
 * @property {string} searchTitle the tab and bookmark titles, so either matches.
 */

/**
 * A bookmark (not a folder) from the bookmark tree.
 * @typedef {object} Bookmark
 * @property {string} id
 * @property {string} title the bookmark title, or its URL when untitled.
 * @property {string} url
 * @property {string} folder the titled ancestor folders joined with " / ".
 * @property {string[]} folderIds every ancestor folder ID, root first.
 * @property {number} dateAdded 0 when unknown.
 * @property {number} lastAccessed last use, else creation time, else 0.
 */

/**
 * @typedef {Pick<chrome.bookmarks.BookmarkTreeNode, "id" | "url" | "dateAdded" | "dateLastUsed"> & {
 *   title?: string,
 *   children?: BookmarkSourceNode[],
 * }} BookmarkSourceNode
 */

/** @typedef {SearchablePage & { sessionId?: string, active?: boolean, favIconUrl?: string }} ClosedTab */

/**
 * The fields of a chrome.sessions.Session that recently-closed search reads.
 * @typedef {object} ClosedSession
 * @property {number} [lastModified]
 * @property {ClosedTab} [tab]
 * @property {{ sessionId?: string, tabs?: ClosedTab[] }} [window]
 */

/**
 * A recently closed tab or window. A window is titled after its active (or
 * first) tab plus a count of the others; placeholder tabs are left out.
 * @typedef {object} ClosedItem
 * @property {string} sessionId
 * @property {string} title
 * @property {string} url
 * @property {string} favIconUrl
 * @property {number} tabCount
 * @property {boolean} isWindow
 * @property {number} lastModified
 * @property {string} searchableTitle every tab title, space-separated.
 * @property {string} searchableUrl every tab URL, space-separated.
 */

/**
 * @typedef {object} HistoryResult
 * @property {string} title
 * @property {string} url
 * @property {number} lastVisitTime
 * @property {number} visitCount
 * @property {number} typedCount
 */

/**
 * What typed command-bar input should do: open `url` (`display` is the text
 * as typed) or run a web search for `text`.
 * @typedef {{ kind: "url", url: string, display: string } | { kind: "search", text: string }} ResolvedInput
 */

const ALLOWED_PROTOCOLS = new Set([
  "http:",
  "https:",
  "file:",
  "about:",
  "chrome:",
  "helium:"
]);

/** @type {readonly ResultSection[]} */
export const DEFAULT_RESULT_SECTION_ORDER = Object.freeze([
  "open",
  "favorites",
  "closed"
]);

/**
 * Returns every result section exactly once: the known sections of `value` in
 * their given order, then any missing ones in default order.
 * @param {unknown} value a stored, unvalidated setting.
 * @returns {ResultSection[]}
 */
export function normalizeResultSectionOrder(value) {
  /** @type {ResultSection[]} */
  const normalized = [];
  for (const key of Array.isArray(value) ? value : []) {
    const section = DEFAULT_RESULT_SECTION_ORDER.find((candidate) => candidate === key);
    if (section && !normalized.includes(section)) normalized.push(section);
  }
  for (const key of DEFAULT_RESULT_SECTION_ORDER) {
    if (!normalized.includes(key)) normalized.push(key);
  }
  return normalized;
}

/** @type {readonly SettingsEntry[]} */
export const SETTINGS_ENTRIES = Object.freeze([
  Object.freeze({
    id: "extension-settings",
    title: "Helium Command Bar settings",
    url: "src/pages/options/options.html",
    description: "Configure the Helium Command Bar extension",
    keywords: "extension options preferences configuration command bar",
    icon: "settings",
    extensionOptions: true,
    hidden: true,
    aliases: []
  }),
  Object.freeze({
    id: "settings",
    title: "Settings",
    url: "helium://settings",
    description: "Open Helium settings",
    keywords: "preferences configuration browser settings",
    icon: "settings",
    aliases: ["helium://settings", "chrome://settings"]
  }),
  Object.freeze({
    id: "keyboard-shortcuts",
    title: "Keyboard shortcuts",
    url: "helium://settings/system/shortcuts",
    description: "Customize browser keyboard shortcuts",
    keywords: "hotkeys key bindings commands system settings",
    icon: "keyboard",
    aliases: [
      "helium://settings/system/shortcuts",
      "chrome://settings/system/shortcuts"
    ]
  }),
  Object.freeze({
    id: "extensions",
    title: "Extensions",
    url: "helium://extensions",
    description: "Manage browser extensions",
    keywords: "extensions add-ons addons plugins manage installed developer mode",
    icon: "extensions",
    aliases: ["helium://extensions", "chrome://extensions"]
  }),
  Object.freeze({
    id: "bookmarks",
    title: "Manage bookmarks",
    url: "helium://bookmarks",
    description: "Open the browser bookmark manager",
    keywords: "bookmarks favorites favourites manage edit organize folders library",
    icon: "bookmarks",
    aliases: ["helium://bookmarks", "chrome://bookmarks"]
  })
]);

/**
 * Lowercases, strips diacritics and trims `value` for matching.
 * @param {string} value
 */
export function normalize(value) {
  return value
    .toLocaleLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/**
 * @param {string} needle
 * @param {string} haystack
 * @returns {number | null}
 */
function subsequenceScore(needle, haystack) {
  if (!needle || !haystack) return null;

  let bestScore = null;
  let start = haystack.indexOf(needle[0]);
  while (start !== -1) {
    let position = start;
    let score = start === 0 || /[\s/._-]/.test(haystack[start - 1]) ? 22 : 8;
    let matched = true;

    for (let index = 1; index < needle.length; index += 1) {
      const next = haystack.indexOf(needle[index], position + 1);
      if (next === -1) {
        matched = false;
        break;
      }

      const gap = next - position - 1;
      const isBoundary = next === 0 || /[\s/._-]/.test(haystack[next - 1]);
      score += (isBoundary ? 22 : 8) - Math.min(gap, 7);
      position = next;
    }

    if (matched) {
      const span = position - start + 1;
      // Fuzzy matches must remain locally dense. Without this constraint, a
      // query such as "youtu" can match unrelated long titles merely because
      // those five letters occur somewhere in order across the whole string.
      const maximumSpan = needle.length + Math.max(2, Math.floor(needle.length * 0.75));
      if (span <= maximumSpan) {
        score += needle.length * 10 - (span - needle.length) * 4;
        bestScore = Math.max(bestScore ?? -Infinity, score);
      }
    }

    start = haystack.indexOf(needle[0], start + 1);
  }

  return bestScore;
}

/**
 * @param {string} token
 * @param {string} field
 * @param {number} weight
 * @returns {number | null}
 */
function fieldScore(token, field, weight) {
  if (!field) return null;
  if (field === token) return 1000 * weight;
  if (field.startsWith(token)) return (600 - token.length) * weight;

  let substringIndex = field.indexOf(token);
  if (token.length <= 2) {
    while (substringIndex !== -1) {
      if (/[^\p{L}\p{N}]/u.test(field[substringIndex - 1] || "")) {
        return (400 - Math.min(substringIndex, 100)) * weight;
      }
      substringIndex = field.indexOf(token, substringIndex + 1);
    }
    return null;
  }

  if (substringIndex !== -1) {
    return (400 - Math.min(substringIndex, 100)) * weight;
  }

  const fuzzy = subsequenceScore(token, field);
  return fuzzy === null ? null : fuzzy * weight;
}

/**
 * @param {string} token
 * @param {string} value
 * @returns {number | null}
 */
function urlComponentScore(token, value) {
  if (!value) return null;

  try {
    const url = new URL(value);
    const hostParts = normalize(url.hostname).split(".").filter(Boolean);
    const pathParts = url.pathname
      .split("/")
      .filter(Boolean)
      .map((part) => {
        try {
          return normalize(decodeURIComponent(part));
        } catch {
          return normalize(part);
        }
      });
    const parts = [...hostParts, ...pathParts];
    /** @type {number | null} */
    let best = null;

    parts.forEach((part, index) => {
      const isFinalPathPart = pathParts.length > 0 && index === parts.length - 1;
      let score = null;
      if (part === token) score = isFinalPathPart ? 950 : 800;
      else if (part.startsWith(token)) score = isFinalPathPart ? 600 : 450;
      else if (token.length > 2 && part.includes(token)) score = 250;
      if (score !== null) best = Math.max(best ?? -Infinity, score);
    });
    return best;
  } catch {
    return null;
  }
}

/**
 * Scores how well `tab` matches every whitespace-separated query token;
 * higher is better. Returns 0 for a blank query and null when any token fails
 * to match.
 * @param {SearchablePage} tab
 * @param {string} query
 * @returns {number | null}
 */
export function scoreTab(tab, query) {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return 0;

  const title = normalize(tab.searchTitle || tab.title || "");
  const rawUrl = tab.url || tab.pendingUrl || "";
  const url = normalize(rawUrl);
  const tokens = normalizedQuery.split(/\s+/);
  let total = 0;

  for (const token of tokens) {
    const titleScore = fieldScore(token, title, 1.4);
    const urlScore = fieldScore(token, url, 1);
    const componentScore = urlComponentScore(token, rawUrl);
    const best = Math.max(titleScore ?? -1, urlScore ?? -1, componentScore ?? -1);
    if (best < 0) return null;
    total += best;
  }

  if (title === normalizedQuery || url === normalizedQuery) total += 2000;
  return total;
}

/**
 * Returns the items whose page matches `query`, best score first. Equal
 * scores, and every item for a blank query, are ordered by `compareTies`,
 * then by input order.
 * @template T
 * @param {readonly T[]} items
 * @param {string} query
 * @param {(item: T) => SearchablePage} pageOf the text to match for an item.
 * @param {(left: T, right: T) => number} [compareTies]
 * @returns {T[]}
 */
function rankByScore(items, query, pageOf, compareTies = () => 0) {
  /** @type {{ item: T, score: number }[]} */
  const scored = [];
  for (const item of items) {
    const score = scoreTab(pageOf(item), query);
    if (score !== null) scored.push({ item, score });
  }
  scored.sort((left, right) => right.score - left.score || compareTies(left.item, right.item));
  return scored.map(({ item }) => item);
}

/**
 * Returns the visible settings entries matching `query`, best first; none for a blank query.
 * @param {string} query
 * @returns {SettingsEntry[]}
 */
export function filterSettings(query) {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return [];

  return rankByScore(
    SETTINGS_ENTRIES.filter((setting) => !setting.hidden),
    normalizedQuery,
    (setting) => ({ title: `${setting.title} ${setting.keywords}`, url: setting.url })
  );
}

/**
 * @param {string} id
 * @returns {SettingsEntry | null}
 */
export function getSettingById(id) {
  return SETTINGS_ENTRIES.find((setting) => setting.id === id) || null;
}

/**
 * Returns the current-tab actions matching `query`, best first; none for a
 * blank query or a tab without an ID.
 * @param {string} query
 * @param {{ id?: number, pinned?: boolean, bookmarkId?: string | null } | null | undefined} currentTab
 * @returns {TabAction[]}
 */
export function filterTabActions(query, currentTab) {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery || !currentTab?.id) return [];

  /** @type {TabAction[]} */
  const actions = [
    {
      id: "toggle-pin",
      title: currentTab.pinned ? "Unpin tab" : "Pin tab",
      description: currentTab.pinned
        ? "Move the current tab back to regular tabs"
        : "Keep the current tab pinned in the tab strip",
      keywords: "pin pinned unpin tab keep",
      nextPinned: !currentTab.pinned,
      icon: "pin"
    },
    {
      id: "toggle-favorite",
      title: currentTab.bookmarkId ? "Remove from Favorites" : "Add to Favorites",
      description: currentTab.bookmarkId
        ? "Remove the current page from browser bookmarks"
        : "Add the current page to browser bookmarks",
      keywords: "favorite favourite star bookmark add remove current page",
      nextFavorite: !currentTab.bookmarkId,
      bookmarkId: currentTab.bookmarkId || null,
      icon: "favorite"
    }
  ];

  return rankByScore(
    actions,
    normalizedQuery,
    (action) => ({ title: `${action.title} ${action.keywords}`, url: "" })
  );
}

const NORMALIZED_SETTING_ALIASES = SETTINGS_ENTRIES.flatMap((setting) =>
  setting.aliases.map((alias) => ({ setting, normalizedAlias: normalize(alias).replace(/\/$/, "") }))
);

/**
 * Returns the settings entry an open tab shows, preferring the most specific
 * alias, or null when the tab shows none.
 * @param {Pick<SearchablePage, "url" | "pendingUrl"> | null | undefined} tab
 * @returns {SettingsEntry | null}
 */
export function getSettingForTab(tab) {
  const url = normalize(tab?.url || tab?.pendingUrl || "").replace(/[?#].*$/, "").replace(/\/$/, "");
  if (/^chrome-extension:\/\/[^/]+\/src\/pages\/options\/options\.html$/.test(url)) {
    return getSettingById("extension-settings");
  }
  let bestMatch = null;
  let bestLength = -1;

  for (const { setting, normalizedAlias } of NORMALIZED_SETTING_ALIASES) {
    if (
      (url === normalizedAlias || url.startsWith(`${normalizedAlias}/`)) &&
      normalizedAlias.length > bestLength
    ) {
      bestMatch = setting;
      bestLength = normalizedAlias.length;
    }
  }
  return bestMatch;
}

/**
 * Returns the tab title without redundant site branding (currently GitHub's).
 * @param {SearchablePage | null | undefined} tab
 */
export function cleanTabTitle(tab) {
  const title = tab?.title || "";
  const value = tab?.url || tab?.pendingUrl || "";
  try {
    const hostname = new URL(value).hostname.toLocaleLowerCase();
    if (hostname === "github.com" || hostname.endsWith(".github.com")) {
      return title.replace(/^github\s*[-–—]\s*/i, "").trim() || title;
    }
  } catch {
    // Keep the original title for malformed and internal URLs.
  }
  return title;
}

/**
 * Returns the bookmark title of a bookmarked tab, else its cleaned title.
 * @param {(SearchablePage & { bookmarkTitle?: string }) | null | undefined} tab
 */
export function displayTabTitle(tab) {
  return tab?.bookmarkTitle || cleanTabTitle(tab);
}

/**
 * Returns the tabs matching `query`, best first and then most recently
 * accessed first; a blank query keeps every tab.
 * @template {SearchablePage & { lastAccessed?: number }} T
 * @param {readonly T[]} tabs
 * @param {string} query
 * @returns {T[]}
 */
export function filterTabs(tabs, query) {
  return rankByScore(
    tabs,
    query,
    (tab) => tab,
    (left, right) => (right.lastAccessed || 0) - (left.lastAccessed || 0)
  );
}

/**
 * Returns the URL identity used to match bookmarks to pages: the URL without
 * its fragment, or the normalized text when it is not a valid URL.
 * @param {string} value
 */
export function bookmarkUrlKey(value) {
  try {
    const url = new URL(value);
    url.hash = "";
    return url.href;
  } catch {
    return normalize(value || "");
  }
}

/**
 * Returns the IDs of tabs whose exact URL another tab also shows, keeping one
 * tab per URL: `preferredTabId`, else a pinned, else an active, else the most
 * recently accessed tab.
 * @param {ReadonlyArray<Pick<Partial<chrome.tabs.Tab>, "id" | "url" | "pendingUrl" | "pinned" | "active" | "lastAccessed">>} tabs
 * @param {number} [preferredTabId]
 * @returns {number[]}
 */
export function duplicateTabIds(tabs, preferredTabId) {
  /** @type {Map<string, typeof tabs[number][]>} */
  const tabsByUrl = new Map();
  for (const tab of tabs || []) {
    const url = tab?.url || tab?.pendingUrl || "";
    if (!url) continue;
    const matchingTabs = tabsByUrl.get(url);
    if (matchingTabs) matchingTabs.push(tab);
    else tabsByUrl.set(url, [tab]);
  }

  /** @type {number[]} */
  const duplicateIds = [];
  for (const matchingTabs of tabsByUrl.values()) {
    if (matchingTabs.length < 2) continue;
    const survivor = [...matchingTabs].sort((left, right) =>
      Number(right.id === preferredTabId) - Number(left.id === preferredTabId) ||
      Number(Boolean(right.pinned)) - Number(Boolean(left.pinned)) ||
      Number(Boolean(right.active)) - Number(Boolean(left.active)) ||
      (right.lastAccessed || 0) - (left.lastAccessed || 0)
    )[0];
    duplicateIds.push(...matchingTabs
      .filter((tab) => tab.id !== survivor.id)
      .map((tab) => tab.id)
      .filter(/** @returns {id is number} */ (id) => Number.isInteger(id)));
  }
  return duplicateIds;
}

/**
 * Returns every bookmark in the trees under `nodes`, depth-first.
 * @param {readonly BookmarkSourceNode[] | null | undefined} nodes
 * @returns {Bookmark[]}
 */
export function flattenBookmarks(nodes) {
  /** @type {Bookmark[]} */
  const bookmarks = [];

  /**
   * @param {BookmarkSourceNode} node
   * @param {{ id: string, title: string }[]} folders
   */
  function visit(node, folders) {
    if (node.url) {
      bookmarks.push({
        id: node.id,
        title: node.title || node.url,
        url: node.url,
        folder: folders.map((folder) => folder.title).filter(Boolean).join(" / "),
        folderIds: folders.map((folder) => folder.id),
        dateAdded: node.dateAdded || 0,
        lastAccessed: node.dateLastUsed || node.dateAdded || 0
      });
      return;
    }

    const nextFolders = node.id
      ? [...folders, { id: node.id, title: node.title || "" }]
      : folders;
    for (const child of node.children || []) visit(child, nextFolders);
  }

  for (const node of nodes || []) visit(node, []);
  return bookmarks;
}

/**
 * Returns `tabs` with each bookmarked tab replaced by a copy carrying the
 * metadata of its most recently used bookmark; other tabs are returned as is.
 * @template {SearchablePage & Partial<TabBookmarkMetadata>} T
 * @param {readonly T[]} tabs
 * @param {ReadonlyArray<Pick<Bookmark, "id" | "url"> & Partial<Pick<Bookmark, "title" | "dateAdded" | "lastAccessed">>>} bookmarks
 * @returns {Array<T & Partial<TabBookmarkMetadata>>}
 */
export function attachBookmarkMetadata(tabs, bookmarks) {
  /** @param {typeof bookmarks[number]} bookmark */
  const recency = (bookmark) => bookmark.lastAccessed || bookmark.dateAdded || 0;
  /** @type {Map<string, typeof bookmarks[number]>} */
  const bookmarksByUrl = new Map();
  for (const bookmark of bookmarks || []) {
    const key = bookmarkUrlKey(bookmark.url);
    if (!key) continue;
    const current = bookmarksByUrl.get(key);
    if (!current || recency(bookmark) > recency(current)) bookmarksByUrl.set(key, bookmark);
  }

  return (tabs || []).map((tab) => {
    const bookmark = bookmarksByUrl.get(bookmarkUrlKey(tab.url || tab.pendingUrl || ""));
    if (!bookmark) return tab;
    return {
      ...tab,
      bookmarkId: bookmark.id,
      bookmarkTitle: bookmark.title || tab.title || "",
      searchTitle: `${tab.title || ""} ${bookmark.title || ""}`.trim()
    };
  });
}

/**
 * Returns the bookmarks whose own folder is one of `selectedFolderIds`, or all
 * of them when no folder selection is configured. Subfolders count only when
 * selected themselves.
 * @template {Partial<Pick<Bookmark, "folderIds">>} T
 * @param {readonly T[]} bookmarks
 * @param {readonly string[] | null} [selectedFolderIds] null means no selection.
 * @returns {readonly T[]}
 */
export function bookmarksInFolders(bookmarks, selectedFolderIds = null) {
  if (!Array.isArray(selectedFolderIds)) return bookmarks || [];
  const selectedFolders = new Set(selectedFolderIds);
  return (bookmarks || []).filter((bookmark) => {
    const parentFolderId = bookmark.folderIds?.at(-1);
    return parentFolderId !== undefined && selectedFolders.has(parentFolderId);
  });
}

/**
 * Returns up to `limit` bookmarks in the selected folders that match `query`
 * and whose page is not among `representedOpenTabs`, ranked like filterTabs.
 * @template {Pick<Bookmark, "url"> & Partial<Pick<Bookmark, "title" | "folderIds" | "lastAccessed">>} T
 * @param {readonly T[]} bookmarks
 * @param {string} query
 * @param {readonly Pick<SearchablePage, "url" | "pendingUrl">[]} representedOpenTabs
 * @param {readonly string[] | null} [selectedFolderIds] null means every folder.
 * @param {number} [limit]
 * @returns {T[]}
 */
export function filterBookmarks(
  bookmarks,
  query,
  representedOpenTabs,
  selectedFolderIds = null,
  limit = 100
) {
  const openUrls = new Set((representedOpenTabs || [])
    .map((tab) => bookmarkUrlKey(tab.url || tab.pendingUrl || ""))
    .filter(Boolean));
  return filterTabs(
    bookmarksInFolders(bookmarks, selectedFolderIds).filter((bookmark) =>
      !openUrls.has(bookmarkUrlKey(bookmark.url))
    ),
    query
  ).slice(0, limit);
}

/**
 * Groups `tabs` into blocks (see buildTabBlocks) and returns those where some
 * member matches each query token, best first and then most recently
 * accessed first; a blank query keeps every block.
 * @template {BlockTab & SearchablePage} T
 * @param {readonly T[]} tabs
 * @param {string} query
 * @param {number} [splitViewIdNone] the browser's "no split" ID.
 * @returns {TabBlock<T>[]}
 */
export function filterTabBlocks(tabs, query, splitViewIdNone = -1) {
  return rankByScore(
    buildTabBlocks(tabs, splitViewIdNone),
    query,
    (block) => ({
      title: block.members.map((tab) => tab.searchTitle || tab.title || "").join(" "),
      url: block.members.map((tab) => tab.url || tab.pendingUrl || "").join(" ")
    }),
    (left, right) => right.lastAccessed - left.lastAccessed
  );
}

/**
 * Returns whether a closed or visited page is browser chrome (settings, New
 * Tab, split placeholders) rather than content worth offering again.
 * @param {SearchablePage | null | undefined} tab
 */
export function isIgnoredRecentlyClosedTab(tab) {
  const title = normalize(tab?.title || "")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ");
  const url = normalize(tab?.url || tab?.pendingUrl || "");

  const isSettingsPage = /^(?:helium|chrome):\/\/(?:settings|extensions|bookmarks)(?:\/|$)/.test(url);
  const isNewTabPage = /^(?:helium|chrome):\/\/(?:newtab|new-tab)(?:\/|$)/.test(url) ||
    url === "about:newtab";
  const isNewSplitPage = url.includes("tab-search.top-chrome/split_new_tab_page.html") ||
    /\/split-picker\.html(?:[?#]|$)/.test(url);
  const isSettingsTitle = title === "settings" ||
    title === "keyboard shortcuts" ||
    title === "extensions" ||
    title === "bookmarks" ||
    title === "bookmark manager" ||
    title === "manage bookmarks" ||
    /^settings\s*-\s*keyboard shortcuts$/.test(title);
  const isPlaceholderTitle = title === "new tab" || title === "new split tab";

  return isSettingsPage || isNewTabPage || isNewSplitPage || isSettingsTitle || isPlaceholderTitle;
}

/**
 * Converts a recently closed session to a result, or null when it has no ID
 * or only placeholder tabs.
 * @param {ClosedSession} session
 * @returns {ClosedItem | null}
 */
export function sessionToItem(session) {
  const sessionId = session.tab?.sessionId || session.window?.sessionId;
  if (!sessionId) return null;

  const tabs = (session.tab ? [session.tab] : (session.window?.tabs || []))
    .filter((tab) => !isIgnoredRecentlyClosedTab(tab));
  if (!tabs.length) return null;

  const primaryTab = tabs.find((tab) => tab.active) || tabs[0];
  const isWindow = Boolean(session.window);
  const extraTabs = Math.max(0, tabs.length - 1);
  const primaryTitle = cleanTabTitle(primaryTab) || "Untitled tab";

  return {
    sessionId,
    title: isWindow && extraTabs ? `${primaryTitle} + ${extraTabs} more` : primaryTitle,
    url: primaryTab.url || primaryTab.pendingUrl || "",
    favIconUrl: primaryTab.favIconUrl || "",
    tabCount: tabs.length,
    isWindow,
    lastModified: session.lastModified || 0,
    searchableTitle: tabs.map((tab) => tab.title || "").join(" "),
    searchableUrl: tabs.map((tab) => tab.url || tab.pendingUrl || "").join(" ")
  };
}

/**
 * Returns the page `value` addresses without its query and fragment
 * (scheme, host and path), or null when it is not a valid URL.
 * @param {string} value
 * @returns {string | null}
 */
function urlPathKey(value) {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return null;
  }
}

/**
 * Returns up to `limit` history entries matching `query`, skipping
 * browser-chrome pages, pages in `excludedUrls` (exact URL ignoring the
 * fragment), pages in `bookmarkUrls`, and any query variant of a bookmarked
 * page whose bookmark has no query; best match first, then most typed, most
 * visited and most recent. None for a blank query.
 *
 * Entries sharing a URL, or sharing a page and title but differing in query
 * (an app's view state), collapse to the first one, so `historyItems` should
 * be most recent first, as `chrome.history.search` returns them.
 * @param {readonly Pick<chrome.history.HistoryItem, "title" | "url" | "lastVisitTime" | "visitCount" | "typedCount">[]} historyItems
 * @param {string} query
 * @param {{ excludedUrls?: readonly string[], bookmarkUrls?: readonly string[] }} [represented]
 *   Pages the command bar already shows elsewhere.
 * @param {number} [limit]
 * @returns {HistoryResult[]}
 */
export function filterHistory(historyItems, query, { excludedUrls = [], bookmarkUrls = [] } = {}, limit = 50) {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return [];

  const excluded = new Set([...excludedUrls, ...bookmarkUrls].map(bookmarkUrlKey).filter(Boolean));
  /** @type {Set<string>} */
  const bookmarkedPages = new Set();
  for (const bookmarkUrl of bookmarkUrls) {
    const pageKey = urlPathKey(bookmarkUrl);
    // A bookmark with a query names one view of its page, not every view.
    if (pageKey && !new URL(bookmarkUrl).search) bookmarkedPages.add(pageKey);
  }
  const seen = new Set();
  const seenPageTitles = new Set();
  /** @type {{ item: HistoryResult, score: number }[]} */
  const scored = [];
  for (const historyItem of historyItems || []) {
    const url = historyItem.url;
    const key = bookmarkUrlKey(url || "");
    if (!url || !key || excluded.has(key) || seen.has(key) || isIgnoredRecentlyClosedTab(historyItem)) continue;
    const pageKey = urlPathKey(url);
    if (pageKey && bookmarkedPages.has(pageKey)) continue;
    const title = cleanTabTitle(historyItem);
    const normalizedTitle = normalize(title);
    const pageTitleKey = pageKey && normalizedTitle ? `${pageKey}\n${normalizedTitle}` : null;
    if (pageTitleKey && seenPageTitles.has(pageTitleKey)) continue;
    seen.add(key);
    if (pageTitleKey) seenPageTitles.add(pageTitleKey);
    const score = scoreTab(historyItem, normalizedQuery);
    if (score === null) continue;
    scored.push({
      item: {
        title: title || url,
        url,
        lastVisitTime: historyItem.lastVisitTime || 0,
        visitCount: historyItem.visitCount || 0,
        typedCount: historyItem.typedCount || 0
      },
      score
    });
  }

  scored.sort((left, right) =>
    right.score - left.score ||
    (right.item.typedCount - left.item.typedCount) ||
    (right.item.visitCount - left.item.visitCount) ||
    (right.item.lastVisitTime - left.item.lastVisitTime)
  );
  return scored.slice(0, limit).map(({ item }) => item);
}

/**
 * Returns the recently closed sessions matching `query` in any of their tabs,
 * best first and then most recently closed first; a blank query keeps all.
 * @param {readonly ClosedSession[]} sessions
 * @param {string} query
 * @returns {ClosedItem[]}
 */
export function filterRecentlyClosed(sessions, query) {
  return rankByScore(
    sessions.map(sessionToItem).filter((item) => item !== null),
    query,
    (item) => ({ title: item.searchableTitle, url: item.searchableUrl }),
    (left, right) => right.lastModified - left.lastModified
  );
}

/** @param {string} value */
function isLikelyHost(value) {
  const host = value.split(/[/?#]/, 1)[0];
  if (/^localhost(?::\d+)?$/i.test(host)) return true;
  if (/^\[(?:[0-9a-f:]+)](?::\d+)?$/i.test(host)) return true;
  if (/^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?$/.test(host)) return true;
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d+)?$/i.test(host);
}

/**
 * Interprets command-bar input as a URL to open or a search; null when blank.
 * Only http(s), file, about, chrome and helium URLs are opened.
 * @param {string} input
 * @returns {ResolvedInput | null}
 */
export function resolveInput(input) {
  const value = input.trim();
  if (!value) return null;

  const explicitScheme = value.match(/^([a-z][a-z\d+.-]*):/i);
  if (explicitScheme) {
    const protocol = `${explicitScheme[1].toLocaleLowerCase()}:`;
    if (!ALLOWED_PROTOCOLS.has(protocol)) return { kind: "search", text: value };

    try {
      const url = new URL(value);
      return { kind: "url", url: url.href, display: value };
    } catch {
      // Internal browser URLs are not all accepted by URL(), but Chromium may open them.
      if (protocol === "about:" || protocol === "chrome:" || protocol === "helium:") {
        return { kind: "url", url: value, display: value };
      }
      return { kind: "search", text: value };
    }
  }

  if (!/\s/.test(value) && isLikelyHost(value)) {
    const url = new URL(`https://${value}`);
    return { kind: "url", url: url.href, display: value };
  }

  return { kind: "search", text: value };
}

/**
 * Returns the hostname of the page (the scheme for host-less URLs), or the raw
 * URL when it cannot be parsed.
 * @param {Pick<SearchablePage, "url" | "pendingUrl">} tab
 */
export function hostnameFor(tab) {
  const value = tab.url || tab.pendingUrl || "";
  try {
    const url = new URL(value);
    return url.hostname || url.protocol.replace(":", "");
  } catch {
    return value;
  }
}
