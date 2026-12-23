/**
 * @file Message protocol between the split picker page and the service worker. Types only.
 */

/**
 * Messages the split picker page sends to the service worker, and their responses.
 *
 * Every message is sent with `chrome.runtime.sendMessage` from the picker page, which acts on its own tab.
 * `split-picker:query` answers with a {@link SplitPickerQueryResponse}; every other message answers with a
 * {@link SplitPickerActionResponse}, or rejects if its payload is invalid.
 * @typedef {{ type: "split-picker:query", query: string }
 *   | { type: "split-picker:open-input", input: string }
 *   | { type: "split-picker:open-tab", tabId: number }
 *   | { type: "split-picker:open-closed", sessionId: string }
 *   | { type: "split-picker:close" }} SplitPickerMessage
 */

/**
 * One selectable picker row: a URL or search for the typed input, an open tab to copy, or a recently closed tab.
 * @typedef {{ kind: "launch", target: import("./search.js").ResolvedInput }
 *   | { kind: "tab", tab: import("./command-bar-protocol.js").CommandBarTab }
 *   | { kind: "closed", closed: import("./search.js").ClosedItem }} SplitPickerRow
 */

/**
 * @typedef {object} SplitPickerQueryResponse
 * @property {SplitPickerRow[]} rows Rows in display order.
 * @property {string} label Summary of the matched open and recently closed tab counts.
 */

/**
 * @typedef {object} SplitPickerActionResponse
 * @property {boolean} ok Whether the picker tab was navigated or closed; false if the target had no URL to open.
 */

export {};
