/**
 * Content script bridge for Hyvector integration.
 * Relays SVG data from the extension's service worker to the Hyvector web app
 * via window.postMessage, handling the async handshake between both sides.
 */

let cachedSvg;
let hyvectorReady = false;


chrome.runtime.sendMessage({name: 'checkForSvg'}, (response) => {
  if (chrome.runtime.lastError || !response) return;
  cachedSvg = response.payload;
  // If Hyvector signaled ready before the response arrived, send now
  if (hyvectorReady && cachedSvg) {
    window.postMessage({type: 'loadExtensionSvg', payload: cachedSvg}, window.origin);
  }
});


// Wait for the Hyvector app to signal it's ready
window.addEventListener('message', (event) => {
  if (event.origin !== window.origin) return;
  if (event.data?.type === 'hyvectorMounted') {
    hyvectorReady = true;
    if (cachedSvg) {
      window.postMessage({type: 'loadExtensionSvg', payload: cachedSvg}, window.origin);
    }
  }
});