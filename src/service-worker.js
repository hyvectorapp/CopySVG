/** IDs for the context menu items */
const CONTEXT_MENU_ID = 'contextMenu';
const COPY_MENU_ID = 'copyMenu';
const COPY_BITMAP_MENU_ID = 'copyBitmapMenu';
const OPEN_MENU_ID = 'openMenu';
const OPEN_HYVECTOR_MENU_ID = 'openHyvectorMenu';

/** Suppress "menu already exists" error if called after a service worker restart. */
const suppressLastError = () => void chrome.runtime.lastError;


/**
 * Create the main context menu item with sub menu items.
 */
function initContextMenu() {
  chrome.contextMenus.create({
    id: CONTEXT_MENU_ID,
    title: chrome.i18n.getMessage('contextMenuTitle') || 'SVG image',
    contexts: ['all'],
    enabled: false
  }, suppressLastError);

  const subMenuItems = [
    { id: COPY_MENU_ID,         i18nKey: 'copyMenuTitle',        fallback: 'Copy' },
    { id: COPY_BITMAP_MENU_ID,  i18nKey: 'copyBitmapMenuTitle',  fallback: 'Copy as Bitmap' },
    { id: OPEN_MENU_ID,         i18nKey: 'openMenuTitle',        fallback: 'Open in new tab' },
    { id: OPEN_HYVECTOR_MENU_ID, i18nKey: 'openHyvectorMenuTitle', fallback: 'Open in Hyvector' },
  ];
  for (const item of subMenuItems) {
    chrome.contextMenus.create({
      id: item.id,
      parentId: CONTEXT_MENU_ID,
      title: chrome.i18n.getMessage(item.i18nKey) || item.fallback,
      contexts: ['all'],
    }, suppressLastError);
  }
}


// Initialize context menu when the extension is installed or the service worker restarts.
chrome.runtime.onInstalled.addListener(initContextMenu);
chrome.runtime.onStartup.addListener(initContextMenu);


function disableContextMenu() {
  chrome.contextMenus.update(CONTEXT_MENU_ID, {enabled: false});
}


// Only the content script enables the menu, per right-click. Reset it on a tab switch
// or navigation, so a page without the content script does not inherit the state.
chrome.tabs.onActivated.addListener(disableContextMenu);
chrome.tabs.onUpdated.addListener(function(tabId, changeInfo) {
  if (changeInfo.status === 'loading') {
    disableContextMenu();
  }
});


/**
 * Maps menu IDs to the message names sent to the content script.
 */
const MENU_ID_TO_MESSAGE = {
  [COPY_MENU_ID]: 'copyMenuClicked',
  [COPY_BITMAP_MENU_ID]: 'copyBitmapMenuClicked',
  [OPEN_MENU_ID]: 'openMenuClicked',
  [OPEN_HYVECTOR_MENU_ID]: 'openHyvectorMenuClicked',
};


/**
 * Resolves when the host permission request (if any) has settled.
 */
let hostPermissionReady = Promise.resolve();


/**
 * The URL that the last right-clicked SVG will need fetched (set by
 * setContextMenuEnabled). Undefined when the SVG is inline or a data URI.
 * Mirrored to session storage so it survives a service worker termination
 * while the context menu is open.
 */
let pendingFetchUrl;
const PENDING_FETCH_URL_KEY = 'pendingFetchUrl';


/**
 * Derives an origin pattern (e.g. "https://upload.wikimedia.org/*") from a URL
 * for use with the chrome.permissions API. Uses hostname (not host): match
 * patterns must not contain a port and implicitly match all ports.
 */
function originPatternFromUrl(url) {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return undefined;
  }
}


/**
 * Requests the optional host permission needed to fetch the given URL.
 * Resolves when the request has settled; never rejects.
 */
function requestHostPermission(url) {
  const origin = originPatternFromUrl(url);
  if (!origin) return Promise.resolve();
  return chrome.permissions.request({origins: [origin]}).catch(() => {});
}

// Sends the clicked item's message only to its frame, so other frames don't act on the click.
chrome.contextMenus.onClicked.addListener(function(info, tab) {
  const messageName = MENU_ID_TO_MESSAGE[info.menuItemId];
  if (messageName) {
    // Send message to content script immediately so the user gesture is still
    // active when the content script writes to the clipboard. The content script
    // is missing in tabs opened before the install and on restricted pages.
    chrome.tabs.sendMessage(tab.id, {name: messageName}, {frameId: info.frameId})
      .catch(disableContextMenu);
    // Only request host permission when the SVG actually needs a cross-origin
    // fetch, and request just the specific origin instead of <all_urls>.
    // chrome.permissions.request() requires a user gesture and will fail if
    // called later (e.g. from a fetchSvg message handler).
    // The fetchSvg handler awaits hostPermissionReady before checking.
    if (pendingFetchUrl) {
      hostPermissionReady = requestHostPermission(pendingFetchUrl);
    } else {
      // The worker may have been terminated while the context menu was open,
      // losing the in-memory URL — fall back to the session storage mirror.
      // Chrome may no longer consider the user gesture active after the async
      // read; then the request fails and fetchSvg reports permissionDenied,
      // which is no worse than not asking at all.
      hostPermissionReady = chrome.storage.session.get(PENDING_FETCH_URL_KEY)
        .then((stored) => {
          const url = stored[PENDING_FETCH_URL_KEY];
          return url ? requestHostPermission(url) : undefined;
        })
        .catch(() => {});
    }
  }
});


/**
 * Key prefix for SVGs waiting to be picked up by a Hyvector tab's content bridge.
 * Keyed per tab so only the tab created for an SVG can claim it (the bridge runs
 * on every hyvector.com page) and concurrent "Open in Hyvector" actions don't
 * overwrite each other. Kept in chrome.storage.session rather than a plain
 * variable: MV3 service workers are terminated after ~30s idle, and a slow
 * Hyvector load can outlive the worker.
 */
const PENDING_SVG_KEY_PREFIX = 'pendingSvg-';


/**
 * Resolves when all pending openHyvector stores have been written. Hyvector is a
 * PWA served instantly from its service worker cache, so the new tab's
 * checkForSvg can arrive before the storage write below has finished. Always
 * resolves (errors are logged), so checkForSvg never hangs on it.
 */
let pendingSvgStored = Promise.resolve();

// Discard a staged SVG if its Hyvector tab is closed before claiming it.
chrome.tabs.onRemoved.addListener(function(tabId) {
  chrome.storage.session.remove(PENDING_SVG_KEY_PREFIX + tabId);
});

// Handle messages from content script.
chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
  if (message.name === 'openHyvector') {
    pendingSvgStored = pendingSvgStored
      .then(() => chrome.tabs.create({url: 'https://hyvector.com/app/?empty'}))
      .then((tab) => chrome.storage.session.set({
        [PENDING_SVG_KEY_PREFIX + tab.id]: message.svgStr
      }))
      .catch((error) => console.error('Failed to stage SVG for Hyvector:', error));
  } else if (message.name === 'checkForSvg') {
    (async () => {
      let payload = null;
      try {
        await pendingSvgStored;
        const key = PENDING_SVG_KEY_PREFIX + sender.tab?.id;
        payload = (await chrome.storage.session.get(key))[key] ?? null;
        if (payload !== null) {
          // Clear so a page refresh doesn't reload the old SVG
          await chrome.storage.session.remove(key);
        }
      } catch (error) {
        console.error('Failed to read pending SVG:', error);
      }
      sendResponse({payload});
    })();
    return true; // Keep message channel open for async sendResponse
  } else if (message.name === 'openRawSvg') {
    if (typeof message.url !== 'string' || !message.url.startsWith('data:image/svg+xml')) {
      sendResponse({success: false, error: 'Invalid URL'});
      return;
    }
    chrome.tabs.create({url: message.url})
    .then(() => {
      sendResponse({success: true});
    })
    .catch((error) => {
      console.error('Failed to open SVG tab:', error);
      sendResponse({success: false, error: error.message});
    });
    return true; // Keep message channel open for async sendResponse
  } else if (message.name === 'setContextMenuEnabled') {
    // Update context menu's enabled status
    chrome.contextMenus.update(CONTEXT_MENU_ID, {enabled: message.enabled});
    pendingFetchUrl = message.fetchUrl;
    if (message.fetchUrl) {
      chrome.storage.session.set({[PENDING_FETCH_URL_KEY]: message.fetchUrl});
    } else {
      chrome.storage.session.remove(PENDING_FETCH_URL_KEY);
    }
  } else if (message.name === 'fetchSvg') {
    // Fetches the SVG source from a URL. Done in the service worker to bypass CORS restrictions.
    // Requires optional host permission, which is requested in the onClicked handler above.
    (async () => {
      try {
        // Wait for any in-flight permission request triggered by the context menu click
        await hostPermissionReady;
        const origin = originPatternFromUrl(message.url);
        if (!origin) {
          sendResponse({error: 'Invalid URL'});
          return;
        }
        const hasPermission = await chrome.permissions.contains({origins: [origin]});
        if (!hasPermission) {
          sendResponse({error: 'permissionDenied'});
          return;
        }
        const response = await fetch(message.url);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        sendResponse({svgStr: await response.text()});
      } catch (error) {
        console.error('Failed to fetch SVG:', error);
        sendResponse({error: error.message});
      }
    })();
    return true; // Keep message channel open for async sendResponse call above
  } else if (message.name === 'requestMainFrameToCopySvg') {
    // Request the tab's main frame to copy an svg to the clipboard.
    chrome.tabs.sendMessage(sender.tab.id, {
      name: 'copySvgToClipboard',
      svgStr: message.svgStr,
      width: message.width,
      height: message.height,
      originalSvgStr: message.originalSvgStr,
      asBitmap: message.asBitmap
    }, {frameId: 0});
  }
});