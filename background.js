// Sift — background service worker.
// Opens the side panel from the toolbar icon and the right-click menu,
// and hands selected text to the panel for analysis.

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.contextMenus.create({
    id: "sift-analyse-selection",
    title: "Analyse selected ingredients with Sift",
    contexts: ["selection"]
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "sift-analyse-selection" || !info.selectionText) return;
  await chrome.storage.session.set({
    pendingSelection: {
      text: info.selectionText,
      pageTitle: tab?.title || "",
      url: tab?.url || "",
      at: Date.now()
    }
  });
  if (tab?.id !== undefined) {
    try { await chrome.sidePanel.open({ tabId: tab.id }); } catch (e) { /* panel may already be open */ }
  }
  chrome.runtime.sendMessage({ type: "sift:selection" }).catch(() => {});
});
