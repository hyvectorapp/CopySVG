# CopySVG

A Chrome browser extension that copies any SVG on a web page to the clipboard, opens it in a new tab, or hands it
to the [Hyvector](https://hyvector.com) web editor, all from the right-click context menu. 📋

## Features

Detects SVGs in all of the following forms:

- Inline `<svg>` elements (including namespaced variants like `svg:svg`)
- `<img>`, `<object>`, and `<embed>` elements with SVG sources (file URLs and data URIs), including `<picture>`/`<source>`
- CSS `background-image` and `background` properties
- CSS `mask-image` and `-webkit-mask-image` properties
- CSS `list-style-image` property
- CSS `content` property with SVG URLs (on `::before`/`::after` pseudo-elements)
- All of the above inside shadow DOM

The **SVG image** context menu offers:

- **Copy** — the SVG source, as text and (in Chrome 124+) as the `image/svg+xml` clipboard format. Code editors
  paste the markup; vector apps such as Inkscape and Office paste a drawing.
- **Copy as Bitmap** — a PNG rendered at the SVG's displayed size, scaled for high-density screens, for image
  editors, chat apps and documents.
- **Open in new tab** — shows the SVG on its own.
- **Open in Hyvector** — opens the SVG in the Hyvector editor.

SVG files from other sites are fetched after you grant that site's host permission, which Chrome asks for on
first use.

## Installation 🔧

No build step is required.

1. Clone or download this repository.
2. Open Chrome and navigate to `chrome://extensions/`.
3. Enable **Developer mode** (toggle in the top right).
4. Click **Load unpacked** and select the `src/` directory.

The extension adds no toolbar button; it lives in the context menu.

## Usage

Right-click on any SVG on a web page. If CopySVG detects an SVG at the cursor position, the **SVG image** entry in
the context menu is enabled. Pick one of its items.

A brief notification confirms whether a copy succeeded.

## Known Limitations ⚠️

- SVGs that reference IDs outside their own document (e.g. via `<use xlink:href="#external">`) may not copy
  correctly, as the referenced elements are not included in the copied output.
- The `image/svg+xml` clipboard format is written only where the browser supports it (Chrome and Edge 124+);
  elsewhere Copy writes the text alone.
- By default, Chrome does not let extensions access local files (`file://` URLs), so the **SVG image** entry stays
  disabled on pages and SVG files opened from your computer. To allow it, open `chrome://extensions`, click
  **Details** on CopySVG and turn on **Allow access to file URLs**.

## Privacy

CopySVG has no analytics, and the SVGs you handle with it are not uploaded to our servers. See the [privacy policy](https://incors.com/privacy.html#copysvg).

## License

MIT — see [LICENSE](LICENSE).
