import { ItemView, MarkdownView, Notice, TFile, TFolder, WorkspaceLeaf, setIcon } from 'obsidian';
import { bibliographyMarkdown, safeName } from '../core/exporter';
import { HealthReport, Occurrence, healthMarkdown } from '../core/health';
import type { Entry } from '../core/model';
import type CitewisePlugin from '../main';
import { button, clickable, entryLine, iconButton, segsInto } from './dom';
import { ComposerModal, ConflictModal } from './modals';
import { renderBibliography } from './render';

export const VIEW_TYPE = 'citewise-panel';
type Tab = 'bibliography' | 'library' | 'health';

export class CitePanel extends ItemView {
	tab: Tab = 'bibliography';
	private file: TFile | null = null;
	private query = '';
	private healthScope: string = '';
	private report: HealthReport | null = null;
	private reportScope = '';
	private timer = 0;
	private off: (() => void) | null = null;
	private body!: HTMLElement;
	private tabs!: HTMLElement;
	private drawSeq = 0;
	private shown = '';
	private editDelay = 400;

	constructor(leaf: WorkspaceLeaf, private plugin: CitewisePlugin) { super(leaf); }
	getViewType(): string { return VIEW_TYPE; }
	getDisplayText(): string { return 'Citewise'; }
	getIcon(): string { return 'book-open-check'; }

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass('cw-panel');
		this.tabs = root.createDiv({ cls: 'cw-tabs', attr: { role: 'tablist' } });
		this.body = root.createDiv({ cls: 'cw-body' });
		this.off = this.plugin.onChange(() => { if (this.tab === 'health' && this.report) void this.runHealth(); else this.schedule(0); });
		this.registerEvent(this.app.workspace.on('file-open', (f) => { if (f?.extension === 'md') { this.file = f; if (this.tab === 'bibliography') this.schedule(0); } }));
		this.registerEvent(this.app.workspace.on('editor-change', (_e, info) => { if (this.tab === 'bibliography' && info.file?.path === this.file?.path) this.scheduleEdit(); }));
		this.registerEvent(this.app.vault.on('modify', (f) => { if (this.tab === 'bibliography' && f.path === this.file?.path) this.scheduleEdit(); }));
		const f = this.app.workspace.getActiveFile();
		if (f?.extension === 'md') this.file = f;
		await this.draw();
	}
	async onClose(): Promise<void> { this.off?.(); window.clearTimeout(this.timer); }

	show(tab: Tab, folder?: string): void {
		this.tab = tab;
		const f = this.app.workspace.getActiveFile();
		if (f?.extension === 'md') this.file = f;
		if (tab === 'health' && folder !== undefined) { this.healthScope = folder; void this.runHealth(); }
		this.schedule(0);
	}
	private schedule(ms: number): void { window.clearTimeout(this.timer); this.timer = window.setTimeout(() => void this.draw(), ms); }

	/** Waits for a pause in typing before refreshing, and skips the redraw when the note is unchanged. */
	private scheduleEdit(): void {
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.refreshAfterEdit(), this.editDelay);
	}
	private async refreshAfterEdit(): Promise<void> {
		const f = this.file;
		if (this.tab !== 'bibliography' || !f) return;
		const text = await this.plugin.noteText(f);
		if (this.tab !== 'bibliography' || f !== this.file) return;
		if (this.signature(f, text) === this.shown) return;
		const t0 = performance.now();
		await this.draw();
		// Long notes cost more to format, so give typing a little more room before the next refresh.
		this.editDelay = Math.round(Math.min(900, Math.max(400, (performance.now() - t0) * 4)));
	}
	private signature(f: TFile, text: string): string { return this.plugin.revision + '\u0000' + f.path + '\u0000' + text; }

	async draw(): Promise<void> {
		if (!this.body) return;
		const seq = ++this.drawSeq;
		this.shown = '';
		this.tabs.empty();
		for (const [id, label, icon] of [['bibliography', 'Bibliography', 'list'], ['library', 'Library', 'library'], ['health', 'Checks', 'stethoscope']] as [Tab, string, string][]) {
			const b = this.tabs.createEl('button', { cls: 'cw-tab' + (this.tab === id ? ' is-active' : ''), attr: { role: 'tab', 'aria-selected': String(this.tab === id) } });
			setIcon(b.createSpan({ cls: 'cw-tab-icon' }), icon);
			b.createSpan({ text: label });
			b.addEventListener('click', () => this.show(id));
		}
		const next = createDiv();
		try {
			if (this.plugin.loading && !this.plugin.library.size) next.createDiv({ cls: 'cw-empty', text: 'Loading library…' });
			else {
				if (this.plugin.loadError) next.createDiv({ cls: 'cw-alert is-error', text: this.plugin.loadError });
				if (!this.plugin.library.size) this.drawSetup(next);
				else if (this.tab === 'bibliography') await this.drawBib(next);
				else if (this.tab === 'library') this.drawLibrary(next);
				else this.drawHealth(next);
			}
		} catch (err) {
			next.createDiv({ cls: 'cw-alert is-error', text: String((err as Error).message ?? err) });
		}
		if (seq !== this.drawSeq) return;
		const top = this.body.scrollTop;
		this.body.empty();
		this.body.append(...Array.from(next.childNodes));
		this.body.scrollTop = top;
	}

	private drawSetup(el: HTMLElement): void {
		const s = el.createDiv({ cls: 'cw-setup' });
		s.createDiv({ cls: 'cw-bib-heading', text: 'Connect a library' });
		s.createEl('p', { text: 'Point Citewise at a BibTeX or CSL JSON file. Everything is read on this computer.' });
		button(s, 'Add library file', () => this.plugin.promptSource(), true);
	}

	private styleSelect(parent: HTMLElement): void {
		const p = this.plugin;
		const sel = parent.createEl('select', { cls: 'dropdown cw-style', attr: { 'aria-label': 'Citation style' } });
		for (const s of p.styles()) sel.createEl('option', { value: s.id, text: s.short + (s.pro && !p.isPro() ? ' (Pro)' : '') });
		sel.value = p.styleFor().id;
		sel.addEventListener('change', () => {
			const s = p.styles().find((x) => x.id === sel.value)!;
			if (s.pro && !p.requirePro(s.label)) { sel.value = p.styleFor().id; return; }
			p.settings.style = s.id;
			void p.saveSettings();
		});
	}

	private async drawBib(el: HTMLElement): Promise<void> {
		const p = this.plugin;
		const bar = el.createDiv({ cls: 'cw-toolbar' });
		this.styleSelect(bar);
		const f = this.file && this.app.vault.getAbstractFileByPath(this.file.path) instanceof TFile ? this.file : null;
		if (!f) { el.createDiv({ cls: 'cw-empty', text: 'Open a note to see its bibliography.' }); return; }
		iconButton(bar, 'copy', 'Copy as Markdown', () => {
			if (!p.requirePro('Copying the bibliography')) return;
			void p.guard(async () => { await navigator.clipboard.writeText(bibliographyMarkdown(p.compileText(await p.noteText(f)))); new Notice('Bibliography copied.'); });
		});
		iconButton(bar, 'download', 'Export', () => p.openExport({}));
		const text = await p.noteText(f);
		const sig = this.signature(f, text);
		const c = p.compileText(text);
		this.shown = sig;
		const cites = c.clusters.reduce((n, x) => n + x.cluster.items.length, 0);
		el.createDiv({ cls: 'cw-summary', text: f.basename + ' · ' + cites + ' citation' + (cites === 1 ? '' : 's') + ' · ' + c.bibliography.length + ' reference' + (c.bibliography.length === 1 ? '' : 's') + ' · ' + c.style.short });
		const jump = (from: number, to: number, line: number) => void p.guard(() => p.jumpTo({ path: f.path, from, to, line }));
		renderBibliography(p, el, c, { notes: true, onJump: jump });
		if (!c.isNote && c.clusters.length) {
			const d = el.createEl('details', { cls: 'cw-intext' });
			d.createEl('summary', { text: 'In-text citations (' + c.clusters.length + ')' });
			for (const x of c.clusters) {
				const r = d.createDiv({ cls: 'cw-intext-row' });
				r.createSpan({ cls: 'cw-lineno', text: String(x.cluster.line + 1) });
				segsInto(r.createSpan(), x.segs);
				clickable(r, () => jump(x.cluster.from, x.cluster.to, x.cluster.line));
			}
		}
		if (!p.isPro()) {
			const up = el.createDiv({ cls: 'cw-upsell' });
			up.createSpan({ text: 'Free preview in APA 7. ' });
			const a = up.createEl('a', { text: 'See what Pro adds', href: '#' });
			a.addEventListener('click', (ev) => { ev.preventDefault(); p.requirePro('More styles, checks, and export'); });
		}
	}

	private editor() {
		const v = this.app.workspace.getMostRecentLeaf()?.view;
		if (v instanceof MarkdownView && v.getMode() === 'source') return v.editor;
		return this.app.workspace.activeEditor?.editor ?? null;
	}

	private drawLibrary(el: HTMLElement): void {
		const p = this.plugin;
		const bar = el.createDiv({ cls: 'cw-toolbar' });
		const input = bar.createEl('input', { type: 'search', cls: 'cw-input', placeholder: 'Search ' + p.library.size + ' references', value: this.query });
		iconButton(bar, 'refresh-cw', 'Reload library', () => void p.reloadLibrary(true));
		const list = el.createDiv({ cls: 'cw-lib-list' });
		const fill = () => {
			list.empty();
			const res = p.library.search(this.query, 200);
			if (!res.length) list.createDiv({ cls: 'cw-empty', text: 'No matching references.' });
			for (const e of res) {
				const r = list.createDiv({ cls: 'cw-lib-row' });
				entryLine(r.createDiv({ cls: 'cw-lib-main' }), e, p.library.candidates(e.key).length > 1);
				iconButton(r, 'plus', 'Insert citation', () => this.insert(e));
				clickable(r, () => p.openEntry(e));
			}
			if (res.length === 200) list.createDiv({ cls: 'cw-hint', text: 'Showing the first 200. Refine the search to see more.' });
		};
		input.addEventListener('input', () => { this.query = input.value; fill(); });
		fill();
		const warn = p.library.problems.filter((x) => !x.fatal);
		if (warn.length) {
			const d = el.createEl('details', { cls: 'cw-intext' });
			d.createEl('summary', { text: warn.length + ' library warning' + (warn.length === 1 ? '' : 's') });
			for (const w of warn.slice(0, 50)) d.createDiv({ cls: 'cw-hint', text: w.source + (w.line ? ':' + w.line : '') + ' — ' + w.message });
		}
	}

	private insert(e: Entry): void {
		const ed = this.editor();
		if (!ed) { new Notice('Open a note in editing view first.'); return; }
		if (this.plugin.isPro()) new ComposerModal(this.plugin, ed, e).open();
		else void this.plugin.choose(e, () => ed.replaceSelection('[@' + e.key + ']'));
	}

	async runHealth(): Promise<HealthReport | null> {
		const p = this.plugin;
		if (!p.isPro()) return null;
		const scope = this.healthScope;
		const r = await p.guard(async () => {
			if (!scope) { if (!this.file) throw new Error('Open a note or choose a folder.'); return p.health({ file: this.file }); }
			return p.health({ folder: scope });
		});
		if (!r) return null;
		this.report = r;
		this.reportScope = !scope ? this.file!.path : scope === '/' ? 'Whole vault' : scope;
		await this.draw();
		return r;
	}

	private drawHealth(el: HTMLElement): void {
		const p = this.plugin;
		if (!p.isPro()) {
			const s = el.createDiv({ cls: 'cw-setup' });
			s.createDiv({ cls: 'cw-bib-heading', text: 'Citation checks' });
			s.createEl('p', { text: 'Find citations with no matching record, records you never cite, and duplicate citekeys or DOIs across a note or a whole folder.' });
			button(s, 'Unlock with Pro', () => p.requirePro('Citation checks'), true);
			return;
		}
		const bar = el.createDiv({ cls: 'cw-toolbar' });
		const sel = bar.createEl('select', { cls: 'dropdown cw-style', attr: { 'aria-label': 'Scope' } });
		sel.createEl('option', { value: '', text: 'Current note' });
		for (const f of this.app.vault.getAllLoadedFiles().filter((x): x is TFolder => x instanceof TFolder).map((x) => x.path).sort()) sel.createEl('option', { value: f, text: f === '/' ? 'Whole vault' : f });
		sel.value = this.healthScope;
		sel.addEventListener('change', () => { this.healthScope = sel.value; void this.runHealth(); });
		iconButton(bar, 'refresh-cw', 'Run checks', () => void this.runHealth());
		const r = this.report;
		if (!r) { button(el.createDiv({ cls: 'cw-actions' }), 'Run checks', () => void this.runHealth(), true); return; }
		iconButton(bar, 'file-down', 'Save report', () => void p.guard(async () => { const f = await p.writeNew(p.settings.exportFolder, safeName('Citation health ' + this.reportScope) + '.md', healthMarkdown(r, this.reportScope)); await this.app.workspace.getLeaf('tab').openFile(f); }));
		el.createDiv({ cls: 'cw-summary', text: this.reportScope + ' · ' + r.notes + ' note' + (r.notes === 1 ? '' : 's') + ' · ' + r.citations + ' citations' });
		const issues = r.missing.length + r.conflicts.filter((c) => !c.chosen).length + r.duplicateDois.length + r.incomplete.length;
		el.createDiv({ cls: 'cw-alert ' + (issues ? 'is-warn' : 'is-ok'), text: issues ? issues + ' issue' + (issues === 1 ? '' : 's') + ' to review' : 'No citation problems found.' });
		const index = el.createDiv({ cls: 'cw-index' });

		const occ = (parent: HTMLElement, o: Occurrence) => {
			const row = parent.createDiv({ cls: 'cw-occ' });
			row.createSpan({ cls: 'cw-lineno', text: o.path.replace(/\.md$/, '') + ':' + (o.line + 1) });
			row.createSpan({ cls: 'cw-ctx', text: o.context });
			clickable(row, () => void p.guard(() => p.jumpTo(o)));
		};
		const ent = (parent: HTMLElement, e: Entry) => { const row = parent.createDiv({ cls: 'cw-lib-row' }); entryLine(row, e); clickable(row, () => p.openEntry(e)); return row; };
		const section = (title: string, n: number, kind: string, open: boolean, fill: (b: HTMLElement) => void) => {
			const d = el.createEl('details', { cls: 'cw-section is-' + kind });
			d.open = open && n > 0;
			const s = d.createEl('summary');
			s.createSpan({ text: title });
			s.createSpan({ cls: 'cw-count', text: String(n) });
			if (n) {
				const chip = index.createEl('button', { cls: 'cw-index-item is-' + kind, text: title + ' ' + n });
				chip.addEventListener('click', () => { d.open = true; d.scrollIntoView({ block: 'start', behavior: 'smooth' }); });
			}
			const b = d.createDiv({ cls: 'cw-section-body' });
			if (n) fill(b); else b.createDiv({ cls: 'cw-hint', text: 'None.' });
		};
		section('Missing citations', r.missing.length, 'error', true, (b) => {
			for (const m of r.missing) {
				const g = b.createDiv({ cls: 'cw-issue', attr: { 'data-kind': 'missing' } });
				g.createDiv({ cls: 'cw-key', text: '@' + m.key });
				if (m.suggestions.length) g.createDiv({ cls: 'cw-hint', text: 'Did you mean ' + m.suggestions.map((s) => '@' + s.key).join(', ') + '?' });
				m.occurrences.forEach((o) => occ(g, o));
			}
		});
		section('Duplicate citekeys', r.conflicts.length, 'error', true, (b) => {
			for (const c of r.conflicts) {
				const g = b.createDiv({ cls: 'cw-issue', attr: { 'data-kind': 'conflict' } });
				const h = g.createDiv({ cls: 'cw-issue-head' });
				h.createSpan({ cls: 'cw-key', text: '@' + c.key });
				button(h, c.chosen ? 'Change' : 'Resolve', () => new ConflictModal(p, c.key, c.candidates).open());
				c.candidates.forEach((e) => { const row = ent(g, e); row.createDiv({ cls: 'cw-hint', text: e.source.label + (e.line ? ':' + e.line : '') + (c.chosen?.uid === e.uid ? ' · in use' : '') }); });
				c.occurrences.forEach((o) => occ(g, o));
			}
		});
		section('Duplicate DOIs', r.duplicateDois.length, 'warn', true, (b) => {
			for (const d of r.duplicateDois) { const g = b.createDiv({ cls: 'cw-issue', attr: { 'data-kind': 'doi' } }); g.createDiv({ cls: 'cw-key', text: d.doi }); d.entries.forEach((e) => ent(g, e)); }
		});
		section('Incomplete records', r.incomplete.length, 'warn', true, (b) => {
			for (const i of r.incomplete) { const g = b.createDiv({ cls: 'cw-issue', attr: { 'data-kind': 'incomplete' } }); ent(g, i.entry); i.occurrences.slice(0, 3).forEach((o) => occ(g, o)); }
		});
		section('Uncited records', r.orphans.length, 'info', r.orphans.length <= 20, (b) => {
			for (const e of r.orphans.slice(0, 300)) ent(b, e).dataset.kind = 'orphan';
			if (r.orphans.length > 300) b.createDiv({ cls: 'cw-hint', text: 'Showing 300 of ' + r.orphans.length + '. Save the report for the full list.' });
		});
	}
}
