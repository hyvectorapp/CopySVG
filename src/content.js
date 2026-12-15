/** SVG type constant: Inline SVG element */
const TYPE_SVG_ELEMENT = 1;
/** SVG type constant: Image element with SVG source */
const TYPE_IMG_ELEMENT = 2;
/** SVG type constant: CSS background/mask image */
const TYPE_CSS_BACKGROUND = 3;
/** SVG type constant: Embed or object element with SVG source */
const TYPE_EMBED_ELEMENT = 4;
/** Regex to identify data URIs for svg image. */
const dataUrlPattern = /^\s*data:image\/svg\+xml/;
/** Clipboard type of the SVG image format, which Chrome 124+ can write and vector apps read. */
const SVG_TYPE = 'image/svg+xml';
/** Chrome's limit for a URL's length; a longer data URL opens a blank tab. */
const MAX_URL_LENGTH = 2 * 1024 * 1024;
/**
 * @typedef {Object} SvgData
 * @property {number} type - SVG type (TYPE_SVG_ELEMENT | TYPE_IMG_ELEMENT | TYPE_CSS_BACKGROUND | TYPE_EMBED_ELEMENT)
 * @property {Element} element - DOM element containing the SVG
 * @property {string} [url] - SVG URL (only for TYPE_IMG_ELEMENT, TYPE_CSS_BACKGROUND and TYPE_EMBED_ELEMENT)
 *
 * @type {SvgData|null} Data for the SVG element at the last right-click position
 */
let svgData = null;


/**
 * Checks whether a URL points to an SVG file by its path, so that query strings
 * like "?x=.svg?" can't make an arbitrary endpoint look like an SVG.
 *
 * @param {string} url - Absolute or page-relative URL
 * @returns {boolean}
 */
function isSvgFileUrl(url) {
  try {
    return new URL(url, document.baseURI).pathname.toLowerCase().endsWith('.svg');
  } catch {
    return false;
  }
}


/**
 * Checks whether a URL is on the page's own origin. Such files are fetched by the
 * content script itself: no host permission is needed, and the page's cookies apply.
 *
 * @param {string} url - Absolute or page-relative URL
 * @returns {boolean}
 */
function isSameOriginUrl(url) {
  try {
    return new URL(url, document.baseURI).origin === location.origin;
  } catch {
    return false;
  }
}


/**
 * Checks if a CSS property value contains an SVG URL and returns it.
 *
 * @param {CSSStyleDeclaration} style - The computed style object
 * @param {string} propertyName - The CSS property name to check
 * @returns {string|null} The SVG URL if found, null otherwise
 */
function getSvgUrlFromCssProperty(style, propertyName) {
  const propertyValue = style.getPropertyValue(propertyName);
  const urlMatch = propertyValue.match(/url\(['"]?(.*?)['"]?\)(?:\s*$|,)/);
  if (urlMatch) {
    // Computed values are CSS strings: quotes inside the URL come escaped as \" and must be unescaped.
    const url = urlMatch[1].replace(/\\(.)/g, '$1');
    if (isSvgFileUrl(url) || dataUrlPattern.test(url)) {
      return url;
    }
  }
  return null;
}


/**
 * Get all elements at a point, including those inside shadow DOMs.
 * Recursively traverses shadow roots to find all elements at the given coordinates.
 *
 * @param {number} x - X coordinate
 * @param {number} y - Y coordinate
 * @returns {Element[]} Array of all elements at the point, including shadow DOM elements
 */
function getAllElementsFromPoint(x, y) {
  const allElements = [];
  const visited = new WeakSet(); // Track visited shadow roots to avoid infinite loops

  function traverseShadowRoots(root) {
    if (!root || visited.has(root)) {
      return;
    }
    visited.add(root);
    const elements = root.elementsFromPoint(x, y);
    for (const element of elements) {
      allElements.push(element);
      // If element has a shadow root, recursively get elements from it
      if (element.shadowRoot) {
        traverseShadowRoots(element.shadowRoot);
      }
    }
  }

  // Start with document
  traverseShadowRoots(document);

  return allElements;
}


/**
 * Shows a toast notification to the user.
 *
 * @param {string} message - The message to display
 * @param {'success'|'error'} type - The type of notification
 */
function showNotification(message, type = 'error') {
  const toast = document.createElement('div');
  toast.textContent = message;
  toast.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    padding: 16px 24px;
    background: ${type === 'success' ? '#10b981' : '#ef4444'};
    color: white;
    border-radius: 8px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 14px;
    font-weight: 500;
    z-index: 2147483647;
    animation: copysvg-slide-in 0.3s ease-out;
    max-width: 320px;
    word-wrap: break-word;
  `;

  // Add animation keyframes
  if (!document.querySelector('#copysvg-toast-styles')) {
    const style = document.createElement('style');
    style.id = 'copysvg-toast-styles';
    style.textContent = `
      @keyframes copysvg-slide-in {
        from {
          transform: translateX(400px);
          opacity: 0;
        }
        to {
          transform: translateX(0);
          opacity: 1;
        }
      }
      @keyframes copysvg-slide-out {
        from {
          transform: translateX(0);
          opacity: 1;
        }
        to {
          transform: translateX(400px);
          opacity: 0;
        }
      }
    `;
    document.head.appendChild(style);
  }
  document.body?.appendChild(toast);

  // Auto-dismiss after 3 seconds
  setTimeout(() => {
    toast.addEventListener('animationend', () => toast.remove());
    toast.style.animation = 'copysvg-slide-out 0.3s ease-out forwards';
    // Backstop for pages that suppress animations, where animationend never fires.
    setTimeout(() => toast.remove(), 500);
  }, 3000);
}


/**
 * Gets size info (width, height, keepAspectRatio) from SVG string.
 *
 * @param {string} svgStr - The SVG string to parse
 * @returns {{width: number|null, height: number|null, keepAspectRatio: boolean}}
 *   Object containing width/height in pixels (null if not specified) and whether aspect ratio should be preserved
 */
function getSizeFromSvgString(svgStr) {
  let width = null;
  let height = null;
  let keepAspectRatio = true;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgStr, 'image/svg+xml');
    const svgElement = doc.documentElement;
    // Even if there's a parse error, try to extract what we can from the element
    // DOMParser often creates a partial DOM even with errors
    if (svgElement && svgElement.tagName.toUpperCase() === 'SVG') {
      const preserveAspectRatio = svgElement.getAttribute('preserveAspectRatio');
      keepAspectRatio = preserveAspectRatio !== 'none';

      const widthStr = svgElement.getAttribute('width') || '';
      const heightStr = svgElement.getAttribute('height') || '';

      // Handle percentage values by resolving against the viewBox dimensions
      if (widthStr.endsWith('%') || heightStr.endsWith('%')) {
        const viewBox = svgElement.getAttribute('viewBox');
        const viewBoxValues = viewBox ? viewBox.trim().split(/\s+/).map(parseFloat) : null;
        const hasValidViewBox = viewBoxValues && viewBoxValues.length === 4;

        if (widthStr.endsWith('%')) {
          const percentWidth = parseFloat(widthStr);
          width = hasValidViewBox && !isNaN(percentWidth) ? (percentWidth / 100) * viewBoxValues[2] : null;
        } else {
          width = parseFloat(widthStr);
        }

        if (heightStr.endsWith('%')) {
          const percentHeight = parseFloat(heightStr);
          height = hasValidViewBox && !isNaN(percentHeight) ? (percentHeight / 100) * viewBoxValues[3] : null;
        } else {
          height = parseFloat(heightStr);
        }
      } else {
        width = parseFloat(widthStr);
        height = parseFloat(heightStr);
      }
    }
  } catch (error) {
    // If DOMParser completely fails, we'll just return nulls
    console.warn('SVG parsing failed, returning nulls:', error);
  }

  return {
    width: isNaN(width) ? null : width,
    height: isNaN(height) ? null : height,
    keepAspectRatio: keepAspectRatio
  };
}


/**
 * Fetches an SVG from a URL: a same-origin URL directly, a cross-origin URL via the
 * service worker to bypass CORS restrictions. The latter requires optional host
 * permission, which is requested on first use.
 *
 * @param {string} url - The URL to fetch
 * @returns {Promise<string>} Promise that resolves to the SVG string
 * @throws {Error} Throws with message 'permissionDenied' if the user declines host permission
 */
async function fetchSvg(url) {
  if (isSameOriginUrl(url)) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    return response.text();
  }
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({
      name: 'fetchSvg',
      url: url
    }, (response) => {
      if (chrome.runtime.lastError || !response) {
        reject(new Error(chrome.runtime.lastError?.message || 'No response'));
      } else if (response.error) {
        reject(new Error(response.error));
      } else {
        resolve(response.svgStr || '');
      }
    });
  });
}


/**
 * Renders an SVG string to a canvas.
 *
 * @param {string} svgStr - The SVG string to render
 * @param {number} width - Canvas width in pixels
 * @param {number} height - Canvas height in pixels
 * @returns {Promise<OffscreenCanvas>} Promise that resolves to the canvas with rendered SVG
 */
async function svgToCanvas(svgStr, width, height) {
  const blob = new Blob([svgStr], {type: 'image/svg+xml;charset=utf-8'});
  const svgUrl = URL.createObjectURL(blob);
  const svgImage = new Image();
  svgImage.src = svgUrl;
  try {
    await svgImage.decode();
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d').drawImage(svgImage, 0, 0, width, height);
  return canvas;
}


/**
 * Cleans up the specified SVG string.
 * Replaces non-permitted HTML character entities (like &nbsp;) with numeric references.
 *
 * @param {string} svgStr - the SVG string
 * @returns {string} - the cleaned SVG string
 */
function cleanSvgStr(svgStr) {
  let tmpTextArea;
  // Replace named entities if they are not one of the five valid permitted for XML.
  // The entity's name is at least two characters long, where the first is alphabetic and the rest can be alpha-numeric.
  const entityRegex = /&([a-zA-Z][a-zA-Z0-9]+);/g;
  svgStr = svgStr.replace(entityRegex, (match, entityName) => {
    // Leave the five valid XML entities unchanged
    if (['amp', 'lt', 'gt', 'quot', 'apos'].includes(entityName)) {
      return match;
    }

    // Use temporary textarea for decoding the HTML entity
    tmpTextArea ??= document.createElement('textarea');
    tmpTextArea.innerHTML = match;
    const char = tmpTextArea.value;
    // If decoding worked, convert to a numeric reference
    if (char !== match && char.length > 0) {
      return `&#${char.codePointAt(0)};`;
    }

    // Fallback and warning for unmapped entities
    console.warn(`Removed unknown SVG entity: ${match}`);
    return ' ';
  });
  return svgStr;
}


/**
 * Writes SVG source to the clipboard as text and, where the browser can write it, as the SVG image format too,
 * listed first as the preferred format. Vector apps like Inkscape and Office take the drawing from the image
 * format, text editors the text. Falls back to text alone if the browser rejects the combined item.
 *
 * @param {string} svgStr - the cleaned SVG source
 */
async function writeSvgToClipboard(svgStr) {
  const textData = {'text/plain': new Blob([svgStr], {type: 'text/plain'})};
  if (ClipboardItem.supports?.(SVG_TYPE)) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({[SVG_TYPE]: new Blob([svgStr], {type: SVG_TYPE}), ...textData})
      ]);
      return;
    } catch (error) {
      console.warn('Writing the SVG image format failed, copying text only:', error);
    }
  }
  await navigator.clipboard.write([new ClipboardItem(textData)]);
}


/**
 * Copy the provided svg string to clipboard, either as SVG source (text and SVG image format) or as a rendered
 * PNG bitmap.
 *
 * @param {string} svgStr - SVG string to use for rendering
 * @param {number} width - Width of PNG image
 * @param {number} height - Height of PNG image
 * @param {string} [originalSvgStr] - Original SVG for the source clipboard formats. Falls back to svgStr if omitted.
 * @param {boolean} [asBitmap] - Copy as PNG bitmap instead of SVG source
 */
async function copySvgToClipboard(svgStr, width, height, originalSvgStr, asBitmap) {
  try {
    if (asBitmap) {
      // Render the vector at device resolution so the bitmap isn't downscaled on
      // hi-DPI displays. Reduce the factor so the canvas stays below a total pixel
      // budget (large canvases can fail or stall), but never render below 1x.
      const MAX_BITMAP_PIXELS = 16 * 1024 * 1024;
      let scale = Math.min(window.devicePixelRatio || 1, 4);
      scale = Math.max(1, Math.min(scale, Math.sqrt(MAX_BITMAP_PIXELS / (width * height))));
      // clean SVG string to get valid XML
      const canvas = await svgToCanvas(cleanSvgStr(svgStr), width * scale, height * scale);
      await navigator.clipboard.write([
        new ClipboardItem({'image/png': await canvas.convertToBlob()})
      ]);
    } else {
      // Use original SVG string for the source formats, or fall back to rendering version
      await writeSvgToClipboard(cleanSvgStr(originalSvgStr || svgStr));
    }
    showNotification(chrome.i18n.getMessage('notificationCopied'), 'success');
  } catch (error) {
    console.error('Copy failed:', error);
    showNotification(chrome.i18n.getMessage('notificationCopyFailed'), 'error');
  }
}


// Add listener for right pointer down events to determine whether a copyable svg is at mouse pointer position.
// Capture phase on window, so a page handler calling stopPropagation() cannot suppress it.
window.addEventListener('pointerdown', function handlePointerDown(event) {
  // Only real right-clicks: a page could otherwise dispatch synthetic events to
  // redirect the pending copy to an element and URL of its choosing.
  if (event.button === 2 && event.isTrusted) {
    // on right click try to find element or ancestor element that is an svg or svg image element.
    svgData = null;
    const elements = getAllElementsFromPoint(event.clientX, event.clientY);
    for (const element of elements) {
      const tagName = element.tagName.toUpperCase();
      // Handle both regular svg tags and namespaced tags (e.g., svg:svg)
      if (tagName === 'SVG' || tagName.endsWith(':SVG')) {
        svgData = {
          type: TYPE_SVG_ELEMENT,
          element: element
        };
        break;
      } else if (tagName === 'IMG') {
        const src = element.currentSrc;
        // Only accept image element if source is svg image or data URI with svg image
        if (isSvgFileUrl(src) || dataUrlPattern.test(src)) {
          svgData = {
            type: TYPE_IMG_ELEMENT,
            element: element,
            url: src
          };
          break;
        }
      } else if (tagName === 'EMBED') {
        const src = element.src;
        if (isSvgFileUrl(src) || dataUrlPattern.test(src)) {
          svgData = {
            type: TYPE_EMBED_ELEMENT,
            element: element,
            url: src
          };
          break;
        }
      } else if (tagName === 'OBJECT') {
        const data = element.data;
        if (isSvgFileUrl(data) || dataUrlPattern.test(data)) {
          svgData = {
            type: TYPE_EMBED_ELEMENT,
            element: element,
            url: data
          };
          break;
        }
      }
      // Check element's background-image, mask-image, -webkit-mask-image, and list-style-image
      const style = window.getComputedStyle(element);
      const url = getSvgUrlFromCssProperty(style, 'background-image')
        || getSvgUrlFromCssProperty(style, 'mask-image')
        || getSvgUrlFromCssProperty(style, '-webkit-mask-image')
        || getSvgUrlFromCssProperty(style, 'list-style-image');

      if (url) {
        svgData = {
          type: TYPE_CSS_BACKGROUND,
          element: element,
          url: url
        };
        break;
      }

      // Check ::before and ::after pseudo-elements for SVG background, mask, list and content properties
      for (const pseudoElement of ['::before', '::after']) {
        const pseudoStyle = window.getComputedStyle(element, pseudoElement);
        const pseudoUrl = getSvgUrlFromCssProperty(pseudoStyle, 'background-image')
          || getSvgUrlFromCssProperty(pseudoStyle, 'mask-image')
          || getSvgUrlFromCssProperty(pseudoStyle, '-webkit-mask-image')
          || getSvgUrlFromCssProperty(pseudoStyle, 'list-style-image')
          || getSvgUrlFromCssProperty(pseudoStyle, 'content');

        if (pseudoUrl) {
          svgData = {
            type: TYPE_CSS_BACKGROUND,
            element: element,
            url: pseudoUrl
          };
          break;
        }
      }
      // If we found an SVG in a pseudo-element, stop checking other elements
      if (svgData) {
        break;
      }
    }
    // Fallback: check descendants of elements at the click point for SVGs.
    // This catches SVGs inside containers with pointer-events: none,
    // which are invisible to elementsFromPoint().
    if (!svgData) {
      const checkedSvgs = new Set(); // elements list contains ancestors, avoid re-checking the same SVGs
      for (const element of elements) {
        for (const svg of element.querySelectorAll('svg')) {
          if (checkedSvgs.has(svg)) continue;
          checkedSvgs.add(svg);
          const bounds = svg.getBoundingClientRect();
          if (bounds.width > 0 && bounds.height > 0 &&
              event.clientX >= bounds.left && event.clientX <= bounds.right &&
              event.clientY >= bounds.top && event.clientY <= bounds.bottom) {
            // Skip SVGs that are not actually visible at the click point —
            // elementsFromPoint excludes them, but this container scan does not.
            const style = window.getComputedStyle(svg);
            if (style.visibility === 'hidden' || style.display === 'none' || parseFloat(style.opacity) === 0) {
              continue;
            }
            svgData = {
              type: TYPE_SVG_ELEMENT,
              element: svg
            };
            break;
          }
        }
        if (svgData) break;
      }
    }
    // Tell the service worker whether a copyable SVG was found, and if it
    // requires a cross-origin fetch, include the URL so the service worker
    // can request the necessary host permission while the user gesture from
    // the context menu click is still active.
    const needsFetchUrl = svgData?.url && !dataUrlPattern.test(svgData.url) && !isSameOriginUrl(svgData.url)
      ? svgData.url : undefined;
    chrome.runtime.sendMessage({
      name: 'setContextMenuEnabled',
      enabled: !!svgData,
      fetchUrl: needsFetchUrl
    });
  }
}, { capture: true, passive: true });


/**
 * Returns the SVG string for export: the original source with its sizing
 * attributes preserved where available (the render clone has pixel width/height
 * baked in), cleaned up to be valid standalone XML.
 *
 * @param {{svgStr: string, originalSvgStr: string|undefined}} svgStrData
 * @returns {string}
 */
function getSourceSvgStr(svgStrData) {
  return cleanSvgStr(svgStrData.originalSvgStr || svgStrData.svgStr);
}


/**
 * Copies the SVG in this frame, or relays the request to the main frame when the
 * clipboard API is probably restricted in an iframe.
 *
 * @param {{svgStr: string, width: number, height: number, originalSvgStr: string|undefined}} svgStrData
 * @param {boolean} asBitmap - Copy as PNG bitmap instead of SVG source
 */
function copyOrRelayToMainFrame(svgStrData, asBitmap) {
  const { svgStr, width, height, originalSvgStr } = svgStrData;
  if (self === top) {
    // Content script runs in top frame
    copySvgToClipboard(svgStr, width, height, originalSvgStr, asBitmap);
  } else {
    // Not on top frame, therefore using the clipboard API is probably restricted. Request service worker to
    // call copySvgToClipboard() on top frame
    chrome.runtime.sendMessage({
      name: 'requestMainFrameToCopySvg',
      svgStr: svgStr,
      width: width,
      height: height,
      originalSvgStr: originalSvgStr,
      asBitmap: asBitmap
    });
  }
}


// Actions for the context menu click messages sent by the service worker.
// Each receives the SVG data extracted for the element under the last right-click.
const menuActions = {
  copyMenuClicked: (svgStrData) => copyOrRelayToMainFrame(svgStrData, false),
  copyBitmapMenuClicked: (svgStrData) => copyOrRelayToMainFrame(svgStrData, true),
  openHyvectorMenuClicked: (svgStrData) => {
    chrome.runtime.sendMessage({
      name: 'openHyvector',
      svgStr: getSourceSvgStr(svgStrData)
    });
  },
  openMenuClicked: (svgStrData) => {
    const url = `data:image/svg+xml;utf8,${encodeURIComponent(getSourceSvgStr(svgStrData))}`;
    if (url.length > MAX_URL_LENGTH) {
      showNotification(chrome.i18n.getMessage('notificationOpenFailed'), 'error');
      return;
    }
    chrome.runtime.sendMessage({
      name: 'openRawSvg',
      url: url
    }, (response) => {
      if (chrome.runtime.lastError || !response?.success) {
        showNotification(chrome.i18n.getMessage('notificationOpenFailed'), 'error');
      }
    });
  }
};


// Handle messages from service worker.
chrome.runtime.onMessage.addListener(function(message) {
  const menuAction = menuActions[message.name];
  if (menuAction && svgData) {
    (async () => {
      const svgStrData = await getSvgStrData(svgData);
      if (!svgStrData) return;
      menuAction(svgStrData);
    })();
  } else if (message.name === 'copySvgToClipboard') {
    copySvgToClipboard(message.svgStr, message.width, message.height, message.originalSvgStr, message.asBitmap);
  }
});


/**
 * Extracts the SVG string and dimensions from the detected SVG element.
 * Shows a toast notification and returns undefined on failure.
 *
 * @param {SvgData} svgData - The detected SVG element data
 * @returns {Promise<{svgStr: string, width: number, height: number, originalSvgStr: string|undefined}|undefined>}
 */
async function getSvgStrData(svgData) {
  let width;
  let height;
  let svgStr;
  let originalSvgStr; // For preserving original SVG attributes

  if (svgData.type === TYPE_SVG_ELEMENT) {
    // XMLSerializer, unlike outerHTML, declares the SVG namespace and the prefixes of
    // attributes like xlink:href, so the result is well-formed standalone XML.
    const serializer = new XMLSerializer();
    const clone = svgData.element.cloneNode(true);
    // Capture original SVG before modifying dimensions
    originalSvgStr = serializer.serializeToString(clone);

    // Set fixed dimensions for reliable PNG rendering
    const bounds = svgData.element.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    clone.setAttribute('width', width);
    clone.setAttribute('height', height);
    svgStr = serializer.serializeToString(clone);
  } else if (svgData.type === TYPE_IMG_ELEMENT
      || svgData.type === TYPE_CSS_BACKGROUND
      || svgData.type === TYPE_EMBED_ELEMENT) {
    // Element is image or CSS background - fetch the SVG string
    const url = svgData.url;
    if (dataUrlPattern.test(url)) {
      // Decode data URI
      try {
        const commaIndex = url.indexOf(',');
        const header = url.substring(0, commaIndex);
        const data = url.substring(commaIndex + 1);
        const isBase64 = /;base64/.test(header);
        // atob() yields one char per byte; decode the bytes as UTF-8 so non-ASCII text survives.
        svgStr = isBase64
          ? new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))
          : decodeURIComponent(data);
      } catch (error) {
        console.error('Failed to decode data URI:', error);
        showNotification(chrome.i18n.getMessage('notificationDecodeFailed'), 'error');
        return;
      }
    } else {
      try {
        svgStr = await fetchSvg(url);
      } catch (error) {
        console.error('Failed to fetch SVG:', error);
        if (error.message === 'permissionDenied') {
          showNotification(chrome.i18n.getMessage('notificationPermissionDenied'), 'error');
        } else {
          showNotification(chrome.i18n.getMessage('notificationFetchFailed'), 'error');
        }
        return;
      }
    }

    // Calculate dimensions based on rendered element size
    const bounds = svgData.element.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;

    // For CSS backgrounds without explicit dimensions, use SVG spec defaults
    if (svgData.type === TYPE_CSS_BACKGROUND && width === 0 && height === 0) {
      width = 300;  // SVG spec default
      height = 150;
    }

    // Adjust dimensions based on SVG's intrinsic size.
    // IMG/embed elements: the browser scales the SVG to fill the element, so keep the rendered
    // element size as the target and only correct the aspect ratio within those bounds.
    // CSS backgrounds: background-size defaults to 'auto', so the SVG renders at its natural
    // size — replace the element dimensions with the SVG's intrinsic dimensions if available.
    const svgSize = getSizeFromSvgString(svgStr);
    if (svgData.type === TYPE_IMG_ELEMENT || svgData.type === TYPE_EMBED_ELEMENT) {
      // For IMG and embed/object elements, respect aspect ratio if specified
      if (svgSize.keepAspectRatio && svgSize.width != null && svgSize.height != null) {
        if (width / svgSize.width > height / svgSize.height) {
          width = height * svgSize.width / svgSize.height;
        } else {
          height = width * svgSize.height / svgSize.width;
        }
      }
    } else {
      // For CSS backgrounds, use SVG's intrinsic dimensions if available
      width = svgSize.width == null ? width : svgSize.width;
      height = svgSize.height == null ? height : svgSize.height;
    }
  } else {
    console.warn('Unknown SVG type:', svgData.type);
    return;
  }
  return {
    svgStr,
    width,
    height,
    originalSvgStr
  }
}