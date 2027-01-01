# Citewise

**Academic citations and bibliographies for Obsidian, compiled on your own computer.**

Citewise reads your BibTeX, CSL JSON, or local Zotero library, helps you insert `[@citekey]` citations as you write, and shows a live formatted bibliography beside your note. It does not need Pandoc, Better BibTeX, or a running Zotero app.

- **Author:** [FormChime](https://formchime.com)
- **Support:** [support@formchime.com](mailto:support@formchime.com)
- **Requires:** Obsidian desktop 1.5.7 or later

![Citewise bibliography panel beside an Obsidian note](docs/citewise-bibliography.png)

## Getting started

1. Install Citewise and enable it under **Settings → Community plugins**.
2. Open **Settings → Citewise** and add a library file. You can use a path inside your vault or an absolute path on your computer. You can also right-click a `.bib` file in the file explorer and choose **Citewise: Use as library**.
3. In a note, type `[@` and start typing an author, title, year, or citekey. Press Enter to insert the citation.
4. Click the Citewise icon in the left ribbon to open the bibliography panel.

Citewise notices when a library file changes on disk and reloads it.

## What you get

![Citekey autocomplete with a missing-year badge](docs/citewise-autocomplete.png)

- **Citekey autocomplete.** Search ignores accents and works with Chinese and other non-Latin text. Records that lack an author, year, or title carry a badge, so you see gaps before you cite them.
- **Live bibliography panel.** The panel updates after you pause typing and lists the references cited in the open note. Click an in-text citation in the panel to jump to it in the note.
- **Live bibliography block.** Add a `citewise` code block to show the bibliography inside the note itself.
- **Formatted reading view.** Reading view shows `(Kahneman, 2011)` instead of `[@kahneman2011]`. Click a citation to see its record.
- **Library browser.** Search your references and insert one from the panel.
- **Duplicate citekey handling.** When two records share a citekey, Citewise asks which one to use instead of guessing.

## Free and Citewise Pro

| Feature | Free | Citewise Pro (US$19 once) |
| --- | :---: | :---: |
| Library sources | One BibTeX or CSL JSON file | Several files at once, plus a local Zotero library |
| Citekey autocomplete and missing-field badges | Yes | Yes |
| Live bibliography panel, bibliography block, reading view | Yes | Yes |
| Citation styles | APA 7th edition | APA 7, MLA 9, Chicago 18th author-date, Chicago 18th notes and bibliography, IEEE, and your own `.csl` styles |
| Citation groups with page locators | Typed by hand | Composer with a live preview, and autocomplete after `; @` |
| Citation checks for a note, a folder, or the whole vault | — | Yes |
| Literature notes from a template | — | Yes |
| Copy or insert the bibliography as Markdown text | — | Yes |
| Export to Markdown, CSL JSON, and DOCX | — | Yes |

Citewise Pro is a one-time purchase with no subscription. A license key activates up to 5 devices and keeps working for up to 7 days offline. The FormChime 6-Plugin Obsidian Bundle (US$39) does not include Citewise Pro. Paid checkout is not available in Japan.

- **Get Citewise Pro:** [formchime.com/citewise](https://formchime.com/citewise/)
- **Terms and privacy:** [Terms](https://formchime.com/citewise/terms/) · [Privacy](https://formchime.com/citewise/privacy/)

## Citation syntax

```markdown
A single work [@kahneman2011].
A group with a page [@kahneman2011; @clemen2001, p. 3].
A narrative citation: @burns2022 argues that…
A narrative citation with a page: @mccaffery2007 [p. 620]
```

Citations inside code, and email addresses, are ignored. Locators such as `p.`, `pp.`, `chap.`, `sec.`, `fig.`, and `vol.` are recognized.

### Note properties

```yaml
---
citewise-style: chicago-author-date
nocite: "@wang2021, @muller2018"
---
```

- `citewise-style` (or `csl`) picks a style for one note (Pro). Built-in values: `apa`, `mla`, `chicago-author-date`, `chicago-notes`, `ieee`.
- `nocite` adds references to the bibliography without citing them in the text. `nocite: "@*"` includes the whole library.

### Bibliography block

````markdown
```citewise
style: ieee
```
````

The `style` line is optional and needs Pro.

## Zotero (Pro)

Point Citewise at your `zotero.sqlite` file. Citewise opens your Zotero database **read-only**: it reads a private copy in memory, including changes still waiting in the database's write-ahead log, and never writes to, moves, or modifies your Zotero data. Citekeys come from Zotero's citation key field or a `Citation Key:` line in the Extra field. When neither exists, Citewise generates one.

## Citation checks (Pro)

![Citation checks listing a missing citation, a duplicate DOI, and uncited records](docs/citewise-health-check.png)

Run **Citewise: Check citations for problems**, or right-click a folder. The report lists:

- citations whose citekey is not in the library, with suggested corrections
- duplicate citekeys, with a choice of which record to use
- records that share a DOI
- cited records missing an author, year, or title
- library records that are never cited

Click an occurrence to jump to that spot in the note. You can save the report as a Markdown file.

## Literature notes (Pro)

**Citewise: Create literature note** makes a note for a reference from your template. Templates use `{{field}}`, `{{field|list}}`, `{{field|yaml}}`, `{{field|bullets}}`, and `{{#field}}…{{/field}}`. Available fields: citekey, title, authors, year, type, container, publisher, doi, url, tags, collections, abstract, citation, reference, notes, attachments, source. Citewise never overwrites an existing note.

## Export (Pro)

Export the bibliography of one note, a folder, or the whole vault. References cited in several notes appear once, and records that share a DOI are merged. Exports go to a separate folder and never change your source notes.

- **Markdown:** a formatted bibliography you can paste anywhere.
- **CSL JSON:** the cited records as data, for other reference tools.
- **DOCX:** an editable, formatted bibliography in Word format, with italics, hanging indents, and numbering preserved. For a single note in a notes style, the numbered notes are included too.

The DOCX file contains ordinary formatted text. It does not contain live Zotero or other reference-manager fields, so changing a citation later means exporting again.

## Privacy and network use

Your library and notes stay on your computer. Citing, formatting, checking, and exporting make no network requests. Network requests happen only for Citewise Pro licensing: validating or deactivating a license key with Polar, and checking whether checkout is available in your region when you open the Citewise settings or the Pro upgrade dialog, before a purchase link is shown.

## Manual installation

Download `main.js`, `manifest.json`, and `styles.css` from the latest release into `<your vault>/.obsidian/plugins/citewise/`, then enable Citewise in **Settings → Community plugins**.

## Development

```bash
npm install
npm test
npm run build
```

## License

Citewise is released under the MIT License. The bundled third-party software and CSL styles keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Zotero is a trademark of the Corporation for Digital Scholarship. Citewise is an independent plugin and is not affiliated with or endorsed by Zotero.
