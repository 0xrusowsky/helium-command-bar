const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const UPDATE_STATE_KEY = "extensionUpdateState";

/**
 * Outcome of the latest check for a newer unpacked extension version on disk.
 * @typedef {object} ExtensionUpdateState
 * @property {number} checkedAt Epoch milliseconds of the latest check attempt, successful or not.
 * @property {string} currentVersion Running extension version at the latest attempt.
 * @property {string} [availableVersion] Version found on disk by the latest successful check; absent if no check has succeeded.
 * @property {boolean} [updateAvailable] Whether `availableVersion` was newer than the running version at that check.
 */

/**
 * Compares dotted numeric versions; missing or non-numeric parts count as 0.
 * @param {string} left
 * @param {string} right
 * @returns {number} The sign of `left - right`: -1, 0 or 1.
 */
export function compareVersions(left, right) {
  const leftParts = left.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const rightParts = right.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (leftParts[index] || 0) - (rightParts[index] || 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

/**
 * Returns the stored result of the latest update check, or `null` if none has run.
 * @returns {Promise<ExtensionUpdateState | null>}
 */
export async function getExtensionUpdateState() {
  /** @type {{ [UPDATE_STATE_KEY]?: ExtensionUpdateState }} */
  const stored = await chrome.storage.local.get(UPDATE_STATE_KEY);
  return stored[UPDATE_STATE_KEY] ?? null;
}

/**
 * Checks whether the extension directory holds a newer version than the running one and stores the result.
 * Unless `force` is set, returns the stored result without checking when the last attempt is under a day old.
 * A failed check is logged and recorded as an attempt that keeps the previous result.
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<ExtensionUpdateState>}
 */
export async function checkForExtensionUpdate({ force = false } = {}) {
  const currentVersion = chrome.runtime.getManifest().version;
  const previous = await getExtensionUpdateState();
  if (!force && previous && previous.checkedAt > Date.now() - CHECK_INTERVAL_MS) {
    return previous;
  }

  try {
    const manifestUrl = new URL(chrome.runtime.getURL("manifest.json"));
    manifestUrl.searchParams.set("update-check", String(Date.now()));
    const response = await fetch(manifestUrl, { cache: "no-store" });
    if (!response.ok) throw new Error(`Manifest request failed: ${response.status}`);
    /** @type {chrome.runtime.Manifest} */
    const diskManifest = await response.json();
    /** @type {ExtensionUpdateState} */
    const state = {
      checkedAt: Date.now(),
      currentVersion,
      availableVersion: diskManifest.version,
      updateAvailable: compareVersions(diskManifest.version, currentVersion) > 0,
    };
    await chrome.storage.local.set({ [UPDATE_STATE_KEY]: state });
    return state;
  } catch (error) {
    // Record the attempt so a failing check does not run on every shortcut.
    /** @type {ExtensionUpdateState} */
    const state = { ...previous, checkedAt: Date.now(), currentVersion };
    await chrome.storage.local.set({ [UPDATE_STATE_KEY]: state });
    console.info("Could not check for an extension update", error);
    return state;
  }
}
