# Citewise 0.1.1

Maintenance release for the Obsidian community directory review.

- Requires Obsidian 1.7.2 or later (still desktop-only), because the sidebar panel uses revealLeaf, which became asynchronous in 1.7.2.
- Replaced control-character regular expressions, removed unnecessary type assertions and escapes, and marked intentionally unawaited promises.
- Uses window.setTimeout, activeDocument, and createFragment() for pop-out window compatibility.
- The panel padding and the citation suggestion popup no longer rely on !important or the CSS :has() selector.
- The README now states explicitly that Citewise opens the Zotero database read-only.
- Release assets are only main.js, manifest.json, and styles.css.
