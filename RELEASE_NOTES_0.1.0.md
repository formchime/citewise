# Citewise 0.1.0

The first release of Citewise, an offline citation and bibliography plugin for Obsidian desktop.

## Highlights

- Insert citations with `[@` autocomplete that handles accents and Chinese text, and flags records missing an author, year, or title.
- See a live formatted bibliography in the sidebar or inside a note with a `citewise` block.
- Read formatted citations in reading view, including narrative citations such as `@burns2022`.
- Load BibTeX or CSL JSON files, or a local Zotero library without running Zotero (Pro).
- Format in APA 7 for free, and in MLA 9, Chicago 18th author-date, Chicago 18th notes, IEEE, or your own CSL style with Pro.
- Check a note, folder, or vault for missing citations, duplicate citekeys, duplicate DOIs, incomplete records, and uncited records (Pro).
- Create literature notes from a customizable template (Pro).
- Export a deduplicated bibliography to Markdown, CSL JSON, or DOCX (Pro).

## About DOCX export

DOCX export produces an editable, formatted bibliography as ordinary Word text. It does not include live Zotero Word fields or any other reference-manager fields.

## Performance

Citation styles are loaded once and reused, and the sidebar waits for a pause in typing before it refreshes.

## Free and Pro

The free edition covers one BibTeX or CSL JSON library with APA 7. Citewise Pro is a one-time US$19 upgrade: https://formchime.com/citewise/

## Requirements

Obsidian desktop 1.5.7 or later. Mobile is not supported.

## Installation

Place `main.js`, `manifest.json`, and `styles.css` in `<your vault>/.obsidian/plugins/citewise/` and enable Citewise under **Settings → Community plugins**.

Made by FormChime. Questions and bug reports: [support@formchime.com](mailto:support@formchime.com).
