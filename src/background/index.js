import "./action-icon.js";
import "./preview-promotion.js";
import "./split-navigation.js";
import { handleCommandBarMessage } from "./command-bar.js";
import { SPLIT_PICKER_PAGE, handleSplitPickerMessage } from "./split-picker.js";

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id || typeof message?.type !== "string") return undefined;
  if (message.type.startsWith("split-picker:")) {
    // Content scripts in any tab share this extension's ID; only the picker page may drive the picker.
    return sender.tab && sender.url?.startsWith(chrome.runtime.getURL(SPLIT_PICKER_PAGE))
      ? handleSplitPickerMessage(message, sender.tab)
      : undefined;
  }
  if (message.type.startsWith("helium-command-bar:")) return handleCommandBarMessage(message, sender);
  return undefined;
});
