# Chrome Web Store: Privacy tab

## Single purpose description

CopySVG lets the user copy or open an SVG graphic found on a web page. The user right-clicks an SVG and chooses to copy it to the clipboard as SVG source or as a PNG, open it in a new tab, or open it in the Hyvector vector editor.

## contextMenus justification

Adds the "SVG image" item to the right-click menu, with the sub-items Copy, Copy as Bitmap, Open in new tab and Open in Hyvector. This menu is the only way to start any of the extension's actions. The item is enabled only when there is an SVG under the pointer.

## storage justification

Uses chrome.storage.session only, because the service worker can be shut down while the user is still acting. It holds the URL of the last right-clicked SVG if that SVG needs a cross-origin fetch, and an SVG waiting to be picked up by the Hyvector tab opened for it. That SVG is removed once it is picked up or when the tab closes. Nothing is written to local or sync storage.

## Host permission justification

SVGs can appear on any website and in any frame, so the content script has to be present before the user right-clicks. Its only page listener is pointerdown, and it ignores anything but a real right-click. It then checks the elements under the pointer for an SVG, so the menu item is enabled only when there is one. It reads the SVG's source only after the user picks a menu item. activeTab would not work: it is granted only after the menu item is clicked, and the click event does not identify the element that was right-clicked.

Optional <all_urls>: some SVGs are files on another origin, which the content script can't read because of CORS. When the user picks a menu item for such an SVG, the extension requests access to that one origin, and the service worker fetches that file. The origin is not known in advance, so it can't be listed.

hyvector.com: a second content script passes the SVG to the Hyvector editor after the user picks Open in Hyvector.

## Remote code

No, I am not using remote code.

## Data usage

Data types to tick: Website content. Leave the others unticked.

Certifications: tick all of them.

## Privacy policy URL

https://incors.com/privacy.html#copysvg
