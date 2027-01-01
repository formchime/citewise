import { App, Editor, Modal, Notice, Setting, SuggestModal, TFile, TFolder } from 'obsidian';
import { formatCite } from '../core/citations';
import { CslName, Entry, nameText, shortAuthors, stripMarkup, yearOf } from '../core/model';
import { BuyGate } from '../license/buyGate';
import { CHECKOUT_READY, CHECKOUT_URL, CITEWISE_SITE_URL } from '../license/checkout';
import { obsidianHttpGetJson } from '../license/obsidianHttp';
import { readText, readableFsError } from '../sources';
import type CitewisePlugin from '../main';
import type { ExportFormat } from '../main';
import { button, clickable, entryLine, flags, iconButton, segsInto } from './dom';

export class UpgradeModal extends Modal {
	private gate = new BuyGate(obsidianHttpGetJson);
	constructor(app: App, private feature: string) { super(app); }
	onOpen(): void {
		this.titleEl.setText('Citewise Pro');
		const c = this.contentEl;
		c.createEl('p', { text: this.feature + ' is included in Citewise Pro, a one-time US$19 purchase.' });
		const ul = c.createEl('ul', { cls: 'cw-upgrade-list' });
		for (const t of ['MLA 9, Chicago author-date and notes, IEEE, and your own CSL styles', 'Read a local Zotero library without running Zotero', 'Citation groups and page locators', 'Checks for missing, uncited, and duplicate references', 'Literature note templates', 'Folder exports to Markdown, CSL JSON, and DOCX']) ul.createEl('li', { text: t });
		const row = c.createDiv({ cls: 'cw-actions' });
		if (CHECKOUT_READY) {
			void this.gate.ensure(() => { if (this.gate.visible()) row.prepend(createEl('a', { cls: 'mod-cta cw-link-btn', text: 'Buy Citewise Pro — US$19', href: CHECKOUT_URL })); });
			row.createEl('a', { text: 'Learn more', href: CITEWISE_SITE_URL });
		} else row.createSpan({ cls: 'cw-hint', text: 'Citewise Pro checkout is opening soon.' });
		button(row, 'Enter license key', () => {
			this.close();
			const s = (this.app as unknown as { setting: { open(): void; openTabById(id: string): void } }).setting;
			s.open(); s.openTabById('citewise');
		});
	}
	onClose(): void { this.contentEl.empty(); }
}

export class PromptModal extends Modal {
	constructor(app: App, private title: string, private desc: string, private value: string, private done: (v: string) => void) { super(app); }
	onOpen(): void {
		this.titleEl.setText(this.title);
		this.contentEl.createEl('p', { cls: 'setting-item-description', text: this.desc });
		const input = this.contentEl.createEl('input', { type: 'text', cls: 'cw-input', value: this.value });
		const go = () => { const v = input.value; this.close(); this.done(v); };
		input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
		button(this.contentEl.createDiv({ cls: 'cw-actions' }), 'Add', go, true);
		window.setTimeout(() => input.focus(), 0);
	}
	onClose(): void { this.contentEl.empty(); }
}

export class PickEntryModal extends SuggestModal<Entry> {
	constructor(private plugin: CitewisePlugin, placeholder: string, private done: (e: Entry) => void) {
		super(plugin.app);
		this.setPlaceholder(placeholder);
		this.limit = 60;
		this.emptyStateText = plugin.library.size ? 'No matching references.' : 'No library loaded.';
		this.modalEl.addClass('cw-picker');
	}
	getSuggestions(q: string): Entry[] { return this.plugin.library.search(q, 60); }
	renderSuggestion(e: Entry, el: HTMLElement): void { entryLine(el, e, this.plugin.library.candidates(e.key).length > 1); }
	onChooseSuggestion(e: Entry): void { this.done(e); }
}

export class ConflictModal extends Modal {
	constructor(private plugin: CitewisePlugin, private key: string, private cands: Entry[], private done?: (e: Entry) => void) { super(plugin.app); }
	onOpen(): void {
		this.titleEl.setText('@' + this.key + ' matches ' + this.cands.length + ' records');
		const c = this.contentEl;
		c.createEl('p', { text: 'Choose which record this citekey refers to. Citewise remembers your choice and does not change your library files.' });
		const current = this.plugin.settings.choices[this.key];
		for (const e of this.cands) {
			const row = c.createDiv({ cls: 'cw-candidate' + (e.uid === current ? ' is-current' : '') });
			entryLine(row.createDiv(), e);
			row.createDiv({ cls: 'cw-hint', text: (e.source.vaultPath ?? e.source.absPath) + (e.line ? ', line ' + e.line : '') + (e.zotero ? ', item ' + e.zotero.itemKey : '') + (e.csl.DOI ? ' · DOI ' + e.csl.DOI : '') });
			clickable(row, () => void this.plugin.guard(async () => { await this.plugin.resolveConflict(this.key, e.uid); this.close(); this.done?.(e); }));
		}
		if (current) button(c.createDiv({ cls: 'cw-actions' }), 'Clear choice', () => void this.plugin.guard(async () => { await this.plugin.resolveConflict(this.key, null); this.close(); }));
	}
	onClose(): void { this.contentEl.empty(); }
}

const LABELS: [string, string][] = [['page', 'Page'], ['chapter', 'Chapter'], ['section', 'Section'], ['paragraph', 'Paragraph'], ['figure', 'Figure'], ['table', 'Table'], ['volume', 'Volume'], ['line', 'Line'], ['note', 'Note']];

export class ComposerModal extends Modal {
	private items: { e: Entry; locator: string; label: string }[] = [];
	private listEl!: HTMLElement;
	private resultsEl!: HTMLElement;
	private previewEl!: HTMLElement;
	private input!: HTMLInputElement;
	private results: Entry[] = [];
	private idx = 0;

	constructor(private plugin: CitewisePlugin, private editor: Editor, initial?: Entry) { super(plugin.app); if (initial) this.items.push({ e: initial, locator: '', label: 'page' }); }

	onOpen(): void {
		this.modalEl.addClass('cw-composer');
		this.titleEl.setText('Insert citation');
		const c = this.contentEl;
		this.listEl = c.createDiv({ cls: 'cw-composer-list' });
		this.input = c.createEl('input', { type: 'search', cls: 'cw-input', placeholder: 'Search by author, title, year, or citekey' });
		this.resultsEl = c.createDiv({ cls: 'cw-composer-results' });
		this.previewEl = c.createDiv({ cls: 'cw-composer-preview' });
		const actions = c.createDiv({ cls: 'cw-actions' });
		actions.createSpan({ cls: 'cw-hint', text: 'Enter adds · Ctrl/⌘+Enter inserts' });
		button(actions, 'Insert', () => this.insert(), true);
		this.input.addEventListener('input', () => { this.idx = 0; this.drawResults(); });
		this.input.addEventListener('keydown', (ev) => {
			if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); this.idx = Math.max(0, Math.min(this.results.length - 1, this.idx + (ev.key === 'ArrowDown' ? 1 : -1))); this.drawResults(); }
			else if (ev.key === 'Enter' && !ev.ctrlKey && !ev.metaKey) { ev.preventDefault(); const e = this.results[this.idx]; if (e && (this.input.value || !this.items.length)) this.add(e); else this.insert(); }
		});
		this.scope.register(['Mod'], 'Enter', (ev) => { ev.preventDefault(); this.insert(); return false; });
		this.drawList(); this.drawResults();
		window.setTimeout(() => this.input.focus(), 0);
	}
	onClose(): void { this.contentEl.empty(); }

	private add(e: Entry): void {
		void this.plugin.choose(e, () => {
			const r = this.plugin.library.resolve(e.key);
			const pick = r.status === 'ok' ? r.entry : e;
			if (!this.items.some((i) => i.e.key === pick.key)) this.items.push({ e: pick, locator: '', label: 'page' });
			this.input.value = ''; this.idx = 0;
			this.drawList(); this.drawResults(); this.input.focus();
		});
	}
	private drawResults(): void {
		this.results = this.plugin.library.search(this.input.value, 30).filter((e) => !this.items.some((i) => i.e.key === e.key));
		this.resultsEl.empty();
		if (!this.results.length) this.resultsEl.createDiv({ cls: 'cw-empty', text: 'No matching references.' });
		this.results.forEach((e, i) => {
			const r = this.resultsEl.createDiv({ cls: 'cw-result' + (i === this.idx ? ' is-selected' : '') });
			entryLine(r, e, this.plugin.library.candidates(e.key).length > 1);
			r.addEventListener('click', () => this.add(e));
			if (i === this.idx) r.scrollIntoView({ block: 'nearest' });
		});
	}
	private drawList(): void {
		this.listEl.empty();
		this.items.forEach((it, i) => {
			const r = this.listEl.createDiv({ cls: 'cw-chip-row' });
			const t = r.createDiv({ cls: 'cw-chip-main' });
			t.createSpan({ cls: 'cw-key', text: '@' + it.e.key });
			t.createSpan({ cls: 'cw-meta', text: ' ' + (stripMarkup(it.e.csl.title) || '(no title)') });
			const sel = r.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Locator type' } });
			for (const [v, l] of LABELS) sel.createEl('option', { value: v, text: l });
			sel.value = it.label;
			sel.addEventListener('change', () => { it.label = sel.value; this.drawPreview(); });
			const loc = r.createEl('input', { type: 'text', cls: 'cw-loc', placeholder: 'e.g. 12–14', value: it.locator, attr: { 'aria-label': 'Locator' } });
			loc.addEventListener('input', () => { it.locator = loc.value.replace(/[;\]]/g, ''); this.drawPreview(); });
			loc.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); this.insert(); } });
			iconButton(r, 'x', 'Remove', () => { this.items.splice(i, 1); this.drawList(); this.drawResults(); });
		});
		this.drawPreview();
	}
	private text(): string { return formatCite(this.items.map((i) => ({ key: i.e.key, locator: i.locator, label: i.label }))); }
	private drawPreview(): void {
		this.previewEl.empty();
		if (!this.items.length) { this.previewEl.createSpan({ cls: 'cw-hint', text: 'Pick one or more references.' }); return; }
		const t = this.text();
		this.previewEl.createEl('code', { text: t });
		try {
			const c = this.plugin.compileCached(this.plugin.citations(t), this.plugin.styleFor(this.editor.getValue()));
			const out = this.previewEl.createDiv({ cls: 'cw-preview-out' });
			out.createSpan({ cls: 'cw-hint', text: c.style.short + '  ' });
			segsInto(out, c.clusters[0]?.segs ?? []);
		} catch (err) { this.previewEl.createDiv({ cls: 'cw-alert is-error', text: String((err as Error).message) }); }
	}
	private insert(): void {
		if (!this.items.length) { new Notice('Pick a reference first.'); return; }
		const t = this.text();
		this.close();
		this.editor.replaceSelection(t);
		this.editor.focus();
	}
}

export class EntryModal extends Modal {
	constructor(private plugin: CitewisePlugin, private e: Entry) { super(plugin.app); }
	onOpen(): void {
		const e = this.e, c = e.csl, el = this.contentEl;
		this.modalEl.addClass('cw-entry-modal');
		this.titleEl.setText(stripMarkup(c.title) || '(no title)');
		const head = el.createDiv({ cls: 'cw-entry-head' });
		head.createSpan({ cls: 'cw-key', text: '@' + e.key });
		head.createSpan({ cls: 'cw-meta', text: [shortAuthors(c), yearOf(c), c.type].filter(Boolean).join(' · ') });
		flags(head, e.missing);
		const cands = this.plugin.library.candidates(e.key);
		if (cands.length > 1) {
			const a = el.createDiv({ cls: 'cw-alert is-error', text: cands.length + ' records share this citekey. Review them.' });
			clickable(a, () => { this.close(); new ConflictModal(this.plugin, e.key, cands).open(); });
		}
		const dl = el.createEl('dl', { cls: 'cw-fields' });
		const row = (k: string, v: unknown) => { const s = stripMarkup(v); if (!s) return; dl.createEl('dt', { text: k }); dl.createEl('dd', { text: s }); };
		for (const [k, l] of [['author', 'Authors'], ['editor', 'Editors'], ['translator', 'Translators']]) if (Array.isArray(c[k])) row(l, (c[k] as CslName[]).map(nameText).join('; '));
		row('Published in', c['container-title']); row('Volume', c.volume); row('Issue', c.issue); row('Pages', c.page);
		row('Publisher', [c.publisher, c['publisher-place']].filter(Boolean).join(', ')); row('DOI', c.DOI); row('URL', c.URL);
		row('Tags', e.tags.join(', ')); row('Collections', e.collections.join(', '));
		row('Source', (e.source.vaultPath ?? e.source.absPath) + (e.line ? ':' + e.line : '') + (e.zotero ? ' · ' + e.zotero.itemKey + (e.zotero.keyOrigin === 'generated' ? ' (generated citekey)' : '') : ''));
		if (c.abstract) { el.createDiv({ cls: 'cw-bib-heading', text: 'Abstract' }); el.createEl('p', { cls: 'cw-abstract', text: stripMarkup(c.abstract) }); }
		if (e.raw) { const d = el.createEl('details', { cls: 'cw-raw' }); d.createEl('summary', { text: 'Source record' }); d.createEl('pre', { text: e.raw }); }
		const actions = el.createDiv({ cls: 'cw-actions' });
		const ed = this.app.workspace.activeEditor?.editor ?? editorFor(this.plugin);
		if (ed) button(actions, 'Insert citation', () => { this.close(); void this.plugin.choose(e, () => ed.replaceSelection(formatCite([{ key: e.key }]))); }, true);
		button(actions, 'Literature note', () => { this.close(); if (this.plugin.requirePro('Literature notes')) void this.plugin.guard(() => this.plugin.createLiteratureNote(e)); });
		if (e.source.kind !== 'zotero') button(actions, 'Show in source', () => {
			this.close();
			new SourceModal(this.plugin, e).open();
		});
		if (e.zotero) {
			const z = e.zotero;
			button(actions, 'Open in Zotero', () => window.open('zotero://select/' + (z.groupId ? 'groups/' + z.groupId : 'library') + '/items/' + z.itemKey));
		}
		if (c.DOI) button(actions, 'Open DOI', () => window.open('https://doi.org/' + String(c.DOI).replace(/^https?:\/\/(dx\.)?doi\.org\//, '')));
	}
	onClose(): void { this.contentEl.empty(); }
}

function editorFor(plugin: CitewisePlugin): Editor | null {
	for (const l of plugin.app.workspace.getLeavesOfType('markdown')) {
		const v = l.view as unknown as { editor?: Editor; getMode?: () => string };
		if (v.editor && v.getMode?.() === 'source') return v.editor;
	}
	return null;
}

/** Read-only view of a BibTeX or CSL JSON file, scrolled to one record. */
export class SourceModal extends Modal {
	constructor(private plugin: CitewisePlugin, private e: Entry) { super(plugin.app); }
	async onOpen(): Promise<void> {
		const e = this.e, el = this.contentEl;
		this.modalEl.addClass('cw-source-modal');
		this.titleEl.setText((e.source.vaultPath ?? e.source.absPath) + (e.line ? ':' + e.line : ''));
		let text: string;
		try { text = await readText(e.source.absPath); } catch (err) { el.createDiv({ cls: 'cw-alert is-error', text: readableFsError(err, e.source.absPath) }); return; }
		const lines = text.split(/\r?\n/);
		const start = Math.max(1, e.line ?? 1);
		const span = e.source.kind === 'bibtex' && e.raw ? e.raw.replace(/\s+$/, '').split(/\r?\n/).length : cslSpan(lines, start);
		const from = Math.max(1, start - 60), to = Math.min(lines.length, start + span + 60);
		el.createDiv({ cls: 'cw-hint', text: 'Read-only view. Citewise does not change your library files.' });
		const box = el.createDiv({ cls: 'cw-source' });
		let first: HTMLElement | null = null;
		for (let i = from; i <= to; i++) {
			const hit = !!e.line && i >= start && i < start + span;
			const row = box.createDiv({ cls: 'cw-source-line' + (hit ? ' is-hit' : '') });
			row.createSpan({ cls: 'cw-source-no', text: String(i) });
			row.createSpan({ text: lines[i - 1] || ' ' });
			if (hit && !first) first = row;
		}
		if (first) box.scrollTop = Math.max(0, first.offsetTop - 48);
		const actions = el.createDiv({ cls: 'cw-actions' });
		button(actions, 'Copy path', () => void navigator.clipboard.writeText(e.source.absPath).then(() => new Notice('Path copied.')));
		button(actions, 'Back to record', () => { this.close(); this.plugin.openEntry(e); });
	}
	onClose(): void { this.contentEl.empty(); }
}

function cslSpan(lines: string[], start: number): number {
	let depth = 1;
	for (let i = start - 1; i < lines.length && i < start + 400; i++) {
		const s = lines[i].replace(/"(?:[^"\\]|\\.)*"/g, '');
		for (const ch of s) { if (ch === '{') depth++; else if (ch === '}' && --depth === 0) return i - start + 2; }
	}
	return 1;
}

export class ExportModal extends Modal {
	private mode: 'note' | 'folder';
	private folder: string;
	private formats = new Set<ExportFormat>(['md', 'docx']);
	private style: string;
	constructor(private plugin: CitewisePlugin, folder?: string) {
		super(plugin.app);
		const f = plugin.app.workspace.getActiveFile();
		this.mode = folder !== undefined || !f ? 'folder' : 'note';
		this.folder = folder ?? f?.parent?.path ?? '/';
		this.style = plugin.styleFor().id;
	}
	onOpen(): void {
		this.titleEl.setText('Export bibliography');
		const c = this.contentEl;
		const file = this.app.workspace.getActiveFile();
		new Setting(c).setName('Scope').addDropdown((d) => {
			if (file?.extension === 'md') d.addOption('note', 'Current note: ' + file.basename);
			d.addOption('folder', 'Folder');
			d.setValue(this.mode).onChange((v) => { this.mode = v as 'note' | 'folder'; folderRow.settingEl.toggle(this.mode === 'folder'); });
		});
		const folderRow = new Setting(c).setName('Folder').setDesc('Includes subfolders. Repeated references are listed once.').addDropdown((d) => {
			const all = this.app.vault.getAllLoadedFiles().filter((x): x is TFolder => x instanceof TFolder).map((x) => x.path).sort();
			for (const p of all) d.addOption(p, p === '/' ? 'Whole vault' : p);
			d.setValue(this.folder).onChange((v) => (this.folder = v));
		});
		folderRow.settingEl.toggle(this.mode === 'folder');
		new Setting(c).setName('Style').addDropdown((d) => { for (const s of this.plugin.styles()) d.addOption(s.id, s.label); d.setValue(this.style).onChange((v) => (this.style = v)); });
		for (const [f, n, desc] of [['md', 'Markdown', 'Formatted list for notes.'], ['json', 'CSL JSON', 'Machine-readable records.'], ['docx', 'Word (.docx)', 'Editable formatted bibliography, built locally.']] as [ExportFormat, string, string][]) {
			new Setting(c).setName(n).setDesc(desc).addToggle((t) => t.setValue(this.formats.has(f)).onChange((v) => { if (v) this.formats.add(f); else this.formats.delete(f); }));
		}
		c.createDiv({ cls: 'cw-hint', text: 'Files are saved to ' + (this.plugin.settings.exportFolder || 'the vault root') + '. Your notes are not modified.' });
		const out = c.createDiv({ cls: 'cw-export-out' });
		const btn = button(c.createDiv({ cls: 'cw-actions' }), 'Export', () => { void (async () => {
			btn.disabled = true; out.empty();
			try {
				const r = await this.plugin.exportBibliography(this.mode === 'note' && file ? { file } : { folder: this.folder }, [...this.formats], this.style);
				out.createDiv({ cls: 'cw-alert is-ok', text: 'Exported ' + r.entries + ' references.' });
				for (const p of r.paths) { const a = out.createDiv({ cls: 'cw-file', text: p }); clickable(a, () => {
					const f = this.app.vault.getAbstractFileByPath(p);
					if (!(f instanceof TFile)) return;
					this.close();
					if (f.extension === 'md') void this.app.workspace.getLeaf('tab').openFile(f);
					else {
						const opener = (this.app as unknown as { openWithDefaultApp?: (p: string) => unknown }).openWithDefaultApp;
						if (opener) void opener.call(this.app, f.path);
						else new Notice('Saved to ' + f.path);
					}
				}); }
				if (r.merged.length) out.createDiv({ cls: 'cw-hint', text: 'Merged duplicate DOIs: ' + r.merged.map((m) => '@' + m.dropped + ' → @' + m.kept).join(', ') });
				if (r.unresolved.length) out.createDiv({ cls: 'cw-alert is-error', text: 'Skipped unresolved: ' + r.unresolved.map((k) => '@' + k).join(', ') });
			} catch (err) { out.createDiv({ cls: 'cw-alert is-error', text: String((err as Error).message ?? err) }); }
			btn.disabled = false;
		})(); }, true);
	}
	onClose(): void { this.contentEl.empty(); }
}
