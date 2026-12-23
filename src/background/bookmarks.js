/** @import { Bookmark } from "../shared/search.js" */
import { flattenBookmarks } from "../shared/search.js";

/** @type {Promise<Bookmark[]> | null} */
let bookmarkCachePromise = null;

/**
 * Returns every bookmark in the tree, flattened. The result is cached until a
 * bookmark changes or {@link invalidateBookmarks} is called.
 * @returns {Promise<Bookmark[]>}
 */
export function getBookmarks() {
  bookmarkCachePromise ??= chrome.bookmarks.getTree().then(flattenBookmarks);
  return bookmarkCachePromise;
}

/** Drops the cached bookmarks so the next {@link getBookmarks} reads the tree again. */
export function invalidateBookmarks() {
  bookmarkCachePromise = null;
}

for (const event of [
  chrome.bookmarks.onCreated,
  chrome.bookmarks.onRemoved,
  chrome.bookmarks.onChanged,
  chrome.bookmarks.onMoved,
  chrome.bookmarks.onChildrenReordered,
  chrome.bookmarks.onImportEnded
]) {
  event.addListener(invalidateBookmarks);
}
