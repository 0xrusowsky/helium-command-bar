/**
 * @file Message protocol between the background tab-viewer session and the
 * tab viewer injected into the session's origin tab. Types only.
 */

/**
 * One tab as displayed by the viewer.
 * @typedef {object} TabViewerTab
 * @property {string} title Never empty.
 * @property {string} subtitle Hostname or URL scheme; may be empty.
 * @property {string} favIconUrl May be empty.
 */

/**
 * One navigation block as displayed by the viewer. `key` identifies the block
 * for as long as it exists; `focusedIndex` is the split member that committing
 * the block focuses.
 * @typedef {{ key: string, type: "tab", tab: TabViewerTab }
 *   | { key: string, type: "split", members: TabViewerTab[], focusedIndex: number }} TabViewerItem
 */

/**
 * Displays or updates the viewer. The viewer responds with `true` once it has
 * rendered; any other outcome means the viewer is not installed in the tab.
 * @typedef {object} TabViewerShowMessage
 * @property {"helium-tab-viewer:show"} type
 * @property {string} sessionId
 * @property {string} accentColor A `#rrggbb` color.
 * @property {TabViewerItem[]} items
 * @property {number} selectedIndex Index into `items`.
 */

/**
 * Removes the viewer if it still displays `sessionId`.
 * @typedef {object} TabViewerHideMessage
 * @property {"helium-tab-viewer:hide"} type
 * @property {string} sessionId
 */

/**
 * A message from the background to the viewer.
 * @typedef {TabViewerShowMessage | TabViewerHideMessage} TabViewerCommand
 */

/**
 * A user action reported by the viewer:
 * - `hover` moves the selection to `blockKey`;
 * - `select` moves the selection to `blockKey` and commits it;
 * - `commit` activates the selected block and ends the session;
 * - `close-selected` closes the selected block's target tab, preferring
 *   `blockKey` when present, and keeps the session open;
 * - `cancel` ends the session without navigating;
 * - `heartbeat` only probes whether the extension is still reachable.
 * @typedef {{ type: "helium-tab-viewer:hover" | "helium-tab-viewer:select", blockKey: string }
 *   | { type: "helium-tab-viewer:close-selected", blockKey: string | undefined }
 *   | { type: "helium-tab-viewer:commit" | "helium-tab-viewer:cancel" | "helium-tab-viewer:heartbeat" }} TabViewerEventBody
 */

/**
 * A message from the viewer to the background, tagged with the session it
 * belongs to. The background answers none of them.
 * @typedef {TabViewerEventBody & { sessionId: string }} TabViewerEvent
 */

export {};
