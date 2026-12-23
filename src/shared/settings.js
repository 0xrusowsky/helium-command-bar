import { normalizeResultSectionOrder } from "./search.js";
import { normalizeThemeColor } from "./theme.js";

/** @typedef {"compact" | "expanded"} SplitMode */

/**
 * User preferences persisted in `chrome.storage.sync`.
 * @typedef {object} Settings
 * @property {SplitMode} defaultSplitMode Layout of the split view picker when the command bar opens.
 * @property {string} commandBarColor Accent color as a lowercase `#rrggbb` string.
 * @property {boolean} blurInactiveSplitPane Whether to blur the unfocused split pane; only effective while the `<all_urls>` host permission is granted.
 * @property {boolean} closeDuplicateTabsOnActivation Whether activating a tab closes other tabs showing the same page.
 * @property {boolean} closeNewTabsOnActivation Whether activating a tab closes unfocused new tab pages.
 * @property {boolean} showFavorites Whether bookmarks appear in results.
 * @property {boolean} showRecentlyClosed Whether recently closed tabs appear in results.
 * @property {string[] | null} favoriteFolderIds Bookmark folders whose bookmarks appear in results; `null` means every folder.
 * @property {import("./search.js").ResultSection[]} resultSectionOrder Order of the result sections; always contains each section exactly once.
 * @property {string[]} arcSetupCompleted Identifiers of the completed Arc-like setup steps.
 */

/** @typedef {keyof Settings} SettingKey */

/**
 * Coerces a raw stored value into a valid setting value; missing or malformed values yield the default.
 * @type {{ [K in SettingKey]: (value: unknown) => Settings[K] }}
 */
const SETTING_NORMALIZERS = {
  defaultSplitMode: (value) => (isSplitMode(value) ? value : "compact"),
  commandBarColor: normalizeThemeColor,
  blurInactiveSplitPane: (value) => value === true,
  closeDuplicateTabsOnActivation: (value) => value === true,
  closeNewTabsOnActivation: (value) => value === true,
  showFavorites: (value) => value !== false,
  showRecentlyClosed: (value) => value !== false,
  favoriteFolderIds: (value) => (Array.isArray(value) ? value.filter((id) => typeof id === "string") : null),
  resultSectionOrder: normalizeResultSectionOrder,
  arcSetupCompleted: (value) => (Array.isArray(value) ? value.filter((step) => typeof step === "string") : [])
};

/**
 * Returns whether `value` names a split view layout.
 * @param {unknown} value
 * @returns {value is SplitMode}
 */
export function isSplitMode(value) {
  return value === "compact" || value === "expanded";
}

/**
 * @param {string} key
 * @returns {key is SettingKey}
 */
function isSettingKey(key) {
  return Object.hasOwn(SETTING_NORMALIZERS, key);
}

/**
 * @template {SettingKey} K
 * @param {readonly K[]} keys
 * @param {(key: K) => unknown} storedValue
 * @returns {Pick<Settings, K>}
 */
function normalizeSettings(keys, storedValue) {
  // Object.fromEntries loses the per-key value types that SETTING_NORMALIZERS guarantees.
  return /** @type {Pick<Settings, K>} */ (Object.fromEntries(
    keys.map((key) => [key, SETTING_NORMALIZERS[key](storedValue(key))])
  ));
}

/**
 * Reads the given settings from sync storage. Missing or malformed stored values read as their defaults.
 * @template {SettingKey} K
 * @param {K[]} keys
 * @returns {Promise<Pick<Settings, K>>}
 */
export async function getSettings(keys) {
  const stored = await chrome.storage.sync.get(keys);
  return normalizeSettings(keys, (key) => stored[key]);
}

/**
 * Writes the given settings to sync storage, leaving the others unchanged.
 * @param {Partial<Settings>} changes
 * @returns {Promise<void>}
 */
export function saveSettings(changes) {
  return chrome.storage.sync.set(changes);
}

/**
 * Calls `listener` whenever settings change in sync storage, from any extension context.
 * The argument holds only the changed settings, normalized like {@link getSettings}; a removed setting reads as its default.
 * @param {(changes: Partial<Settings>) => void} listener
 */
export function onSettingsChanged(listener) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") return;
    const keys = Object.keys(changes).filter(isSettingKey);
    if (keys.length) listener(normalizeSettings(keys, (key) => changes[key].newValue));
  });
}
