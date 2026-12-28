import { Editor, FileSystemAdapter, MarkdownView, Notice, Platform, Plugin, TFile, TFolder, WorkspaceLeaf, normalizePath } from 'obsidian';
import { Cluster, findCitations, formatCite, frontmatter, nociteKeys, noteStyle } from './core/citations';
import { buildDocx } from './core/docx';
import { CompileCache, Compiled, clearEngineCache, compile, toMarkdown, validateStyle } from './core/engine';
import { bibliographyMarkdown, cslJsonExport, freePath, safeName } from './core/exporter';
import { HealthReport, NoteText, Occurrence, healthCheck, mergeNotes } from './core/health';
import { Library } from './core/library';
import { Entry, SourceKind, SourceProblem, SourceSpec } from './core/model';
import { CiteSettings, activeSources, mergeSettings } from './core/settings';
import { BUILTIN_STYLES, StyleDef, builtinStyle, customStyle } from './core/styles';
import { renderTemplate } from './core/template';
import { DEFAULT_LICENSE_CONFIG, LicenseManager } from './license/licenseManager';
import { obsidianHttpPost } from './license/obsidianHttp';
import { kindOf, loadSource, readText, readableFsError, resolveSource, signature } from './sources';
import { CiteSuggest } from './ui/suggest';
import { CitePanel, VIEW_TYPE } from './ui/panel';
import { CiteSettingsTab } from './ui/settingsTab';
import { BibBlock, renderReadingCitations } from './ui/render';
import { ComposerModal, ConflictModal, EntryModal, ExportModal, PickEntryModal, PromptModal, UpgradeModal } from './ui/modals';

export type ExportFormat = 'md' | 'json' | 'docx';
export interface ExportResult { paths: string[]; entries: number; merged: { kept: string; dropped: string; doi: string }[]; unresolved: string[] }

export const errText = (e: unknown): string => String((e as Error)?.message ?? e);

export default class CitewisePlugin extends Plugin {
	settings!: CiteSettings;
	license!: LicenseManager;
	library = new Library([]);
	loading = false;
	loadError = '';
	customStyles: StyleDef[] = [];
	styleErrors: string[] = [];
	private listeners = new Set<() => void>();
	private cache = new CompileCache();
	/** Bumped whenever library, settings, or license state changes. */
	revision = 0;
	private sigs = new Map<string, string>();
	private loadSeq = 0;
	private statusEl: HTMLElement | null = null;

	async onload(): Promise<void> {
		try {
			await this.start();
		} catch (err) {
			console.error('[Citewise] startup failed', err);
			new Notice('Citewise could not start: ' + errText(err), 0);
			throw err;
		}
	}

	private async start(): Promise<void> {
		if (!Platform.isDesktopApp) throw new Error('Citewise runs on Obsidian desktop only, because it reads local library files.');
		let saved: unknown = null;
		try { saved = await this.loadData(); } catch (err) { new Notice('Citewise settings could not be read, so defaults are used: ' + errText(err), 10000); }
		this.settings = mergeSettings(saved);
		this.license = new LicenseManager(
			this.settings.license, DEFAULT_LICENSE_CONFIG, obsidianHttpPost, () => Date.now(),
			async (next) => { this.settings.license = next; await this.saveData(this.settings); },
			() => performance.now(),
			(ms) => new Promise((r) => window.setTimeout(r, ms)),
		);
		const wasPro = this.isPro();
		void this.license.onLoad().then(() => { if (this.isPro() !== wasPro) void this.reloadLibrary(); }).catch(() => undefined);
		this.registerInterval(window.setInterval(() => void this.license.touch(), 15 * 60 * 1000));

		this.registerView(VIEW_TYPE, (leaf) => new CitePanel(leaf, this));
		this.addRibbonIcon('book-open-check', 'Citewise', () => void this.openPanel());
		this.statusEl = this.addStatusBarItem();
		this.statusEl.addClass('mod-clickable', 'cw-status');
		this.registerDomEvent(this.statusEl, 'click', () => void this.openPanel());

		this.registerEditorSuggest(new CiteSuggest(this));
		this.registerMarkdownCodeBlockProcessor('citewise', (src, el, ctx) => { ctx.addChild(new BibBlock(el, this, ctx.sourcePath, src)); });
		this.registerMarkdownPostProcessor((el, ctx) => renderReadingCitations(this, el, ctx));
		this.addSettingTab(new CiteSettingsTab(this.app, this));
		this.registerCommands();

		this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
			if (file instanceof TFolder) {
				menu.addItem((i) => i.setTitle('Citewise: Export folder bibliography').setIcon('book-copy').onClick(() => this.openExport({ folder: file.path })));
				menu.addItem((i) => i.setTitle('Citewise: Check citations in folder').setIcon('stethoscope').onClick(() => void this.openPanel('health', file.path)));
			} else if (file instanceof TFile && kindOf(file.path)) {
				menu.addItem((i) => i.setTitle('Citewise: Use as library').setIcon('library').onClick(() => void this.guard(() => this.addSource(file.path))));
			}
		}));
		this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor) => {
			menu.addItem((i) => i.setTitle('Citewise: Insert citation').setIcon('quote').onClick(() => this.insertCitation(editor)));
		}));

		this.registerInterval(window.setInterval(() => void this.checkChanged(), 4000));
		this.app.workspace.onLayoutReady(() => void this.reloadLibrary());
	}

	onunload(): void { this.listeners.clear(); this.cache.clear(); clearEngineCache(); }

	isPro(): boolean { return this.license.isPro(); }
	onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
	emit(): void { this.revision++; this.cache.clear(); this.updateStatus(); for (const fn of [...this.listeners]) { try { fn(); } catch (e) { console.error('[Citewise]', e); } } }

	async saveSettings(): Promise<void> { await this.saveData(this.settings); this.emit(); }

	async guard<T>(fn: () => Promise<T> | T): Promise<T | undefined> {
		try { return await fn(); } catch (err) { console.warn('[Citewise]', errText(err)); new Notice('Citewise: ' + errText(err), 8000); return undefined; }
	}

	requirePro(feature: string): boolean {
		if (this.isPro()) return true;
		new UpgradeModal(this.app, feature).open();
		return false;
	}

	vaultRoot(): string {
		const a = this.app.vault.adapter;
		if (a instanceof FileSystemAdapter) return a.getBasePath();
		throw new Error('This vault is not on the local file system.');
	}

	private registerCommands(): void {
		this.addCommand({ id: 'open-panel', name: 'Open bibliography panel', callback: () => void this.openPanel('bibliography') });
		this.addCommand({ id: 'open-library', name: 'Browse library', callback: () => void this.openPanel('library') });
		this.addCommand({ id: 'insert-citation', name: 'Insert citation', editorCallback: (ed) => this.insertCitation(ed) });
		this.addCommand({ id: 'compose-citation', name: 'Insert citation group with page numbers (Pro)', editorCallback: (ed) => { if (this.requirePro('Citation groups and page locators')) new ComposerModal(this, ed).open(); } });
		this.addCommand({ id: 'insert-bibliography-block', name: 'Insert live bibliography block', editorCallback: (ed) => ed.replaceSelection('\n```citewise\n```\n') });
		this.addCommand({ id: 'insert-bibliography-text', name: 'Insert bibliography as text (Pro)', editorCallback: (ed) => {
			if (!this.requirePro('Writing the bibliography into a note')) return;
			void this.guard(() => { const c = this.compileText(ed.getValue()); if (!c.bibliography.length) throw new Error('This note has no citations to list.'); ed.replaceSelection(bibliographyMarkdown(c)); });
		} });
		this.addCommand({ id: 'copy-bibliography', name: 'Copy bibliography as Markdown (Pro)', callback: () => {
			if (!this.requirePro('Copying the bibliography')) return;
			void this.guard(async () => { const f = this.activeNote(); const c = this.compileText(await this.noteText(f)); await navigator.clipboard.writeText(bibliographyMarkdown(c)); new Notice('Bibliography copied.'); });
		} });
		this.addCommand({ id: 'health-check', name: 'Check citations for problems (Pro)', callback: () => void this.openPanel('health').then((v) => v?.runHealth()) });
		this.addCommand({ id: 'literature-note', name: 'Create literature note (Pro)', callback: () => {
			if (!this.requirePro('Literature notes')) return;
			new PickEntryModal(this, 'Create a literature note for…', (e) => void this.guard(() => this.createLiteratureNote(e))).open();
		} });
		this.addCommand({ id: 'export', name: 'Export bibliography (Pro)', callback: () => this.openExport({}) });
		this.addCommand({ id: 'reload', name: 'Reload library', callback: () => void this.reloadLibrary(true) });
		this.addCommand({ id: 'add-source', name: 'Add library file', callback: () => this.promptSource() });
	}

	promptSource(): void {
		new PromptModal(this.app, 'Add library file', 'Path to a .bib, CSL JSON, or zotero.sqlite file. Vault-relative or absolute.', '', (v) => void this.guard(() => this.addSource(v))).open();
	}

	async addSource(raw: string, kind?: SourceKind): Promise<void> {
		const p = raw.trim().replace(/^["']|["']$/g, '');
		if (!p) throw new Error('Enter a file path.');
		const k = kind ?? kindOf(p);
		if (!k) throw new Error('Unsupported file type. Use .bib, .json (CSL JSON), or zotero.sqlite.');
		if (k === 'zotero' && !this.isPro()) { this.requirePro('Reading a Zotero library'); return; }
		const spec: SourceSpec = { path: p, kind: k };
		const info = resolveSource(spec, this.vaultRoot());
		const parsed = await loadSource(info, this.settings.zoteroLibrary);
		const fatal = parsed.problems.find((x) => x.fatal);
		if (fatal) throw new Error(fatal.message);
		if (this.isPro()) {
			if (!this.settings.sources.some((s) => resolveSource(s, this.vaultRoot()).absPath === info.absPath)) this.settings.sources.push(spec);
		} else {
			this.settings.sources = [spec, ...this.settings.sources.filter((s) => s.kind === 'zotero')];
		}
		await this.saveData(this.settings);
		await this.reloadLibrary(true);
	}

	async removeSource(i: number): Promise<void> {
		this.settings.sources.splice(i, 1);
		await this.saveData(this.settings);
		await this.reloadLibrary();
	}

	async reloadLibrary(announce = false): Promise<void> {
		const seq = ++this.loadSeq;
		this.loading = true; this.loadError = ''; this.emit();
		try {
			const specs = activeSources(this.settings, this.isPro());
			const entries: Entry[] = []; const problems: SourceProblem[] = [];
			const sigs = new Map<string, string>();
			for (const s of specs) {
				const info = resolveSource(s, this.vaultRoot());
				sigs.set(info.absPath, await signature(info.absPath));
				const r = await loadSource(info, this.settings.zoteroLibrary);
				entries.push(...r.entries); problems.push(...r.problems);
			}
			const styles: StyleDef[] = []; const styleErrors: string[] = [];
			if (this.isPro()) for (const p of this.settings.customStyles) {
				try { styles.push(await this.readStyle(p)); } catch (e) { styleErrors.push(p + ': ' + errText(e)); }
			}
			if (seq !== this.loadSeq) return;
			this.library = new Library(entries, problems, this.settings.choices);
			this.sigs = sigs; this.customStyles = styles; this.styleErrors = styleErrors;
			const fatal = problems.filter((p) => p.fatal);
			this.loadError = fatal.map((p) => p.message).join('\n');
			if (fatal.length) new Notice('Citewise: ' + this.loadError, 8000);
			else if (announce) new Notice('Citewise loaded ' + entries.length + ' references' + (problems.length ? ' with ' + problems.length + ' warnings.' : '.'));
		} catch (err) {
			if (seq !== this.loadSeq) return;
			this.loadError = errText(err);
			new Notice('Citewise could not load the library: ' + this.loadError, 8000);
		} finally {
			if (seq === this.loadSeq) { this.loading = false; this.emit(); }
		}
	}

	private async checkChanged(): Promise<void> {
		if (this.loading) return;
		for (const [p, s] of this.sigs) if ((await signature(p)) !== s) { await this.reloadLibrary(); return; }
	}

	private updateStatus(): void {
		if (!this.statusEl) return;
		const n = this.library.size;
		this.statusEl.setText(this.loading ? 'Citewise: loading…' : this.loadError ? 'Citewise: library error' : n ? 'Citewise: ' + n + ' refs' : 'Citewise: no library');
		this.statusEl.setAttr('aria-label', this.loadError || 'Open Citewise');
	}

	async readStyle(p: string): Promise<StyleDef> {
		const info = resolveSource({ path: p, kind: 'bibtex' }, this.vaultRoot());
		let xml: string;
		try { xml = await readText(info.absPath); } catch (e) { throw new Error(readableFsError(e, info.absPath)); }
		const s = customStyle(p, xml);
		validateStyle(s);
		return s;
	}

	async addCustomStyle(p: string): Promise<void> {
		if (!this.requirePro('Custom CSL styles')) return;
		const path = p.trim();
		if (!path) throw new Error('Enter the path to a .csl file.');
		const s = await this.readStyle(path);
		if (!this.settings.customStyles.includes(path)) this.settings.customStyles.push(path);
		this.customStyles = [...this.customStyles.filter((x) => x.id !== s.id), s];
		this.settings.style = s.id;
		await this.saveSettings();
	}

	styles(): StyleDef[] { return [...BUILTIN_STYLES, ...this.customStyles]; }

	styleFor(text?: string, override?: string): StyleDef {
		if (!this.isPro()) return BUILTIN_STYLES[0];
		const want = override || (text ? noteStyle(text) : undefined) || this.settings.style;
		return this.styles().find((s) => s.id === want || s.id === 'custom:' + want) ?? builtinStyle(want) ?? this.styles().find((s) => s.id === this.settings.style) ?? BUILTIN_STYLES[0];
	}

	citations(text: string): Cluster[] {
		return findCitations(text, { narrative: this.settings.narrative, known: (k) => this.library.candidates(k).length > 0 });
	}

	compileText(text: string, override?: string): Compiled {
		return this.cache.get(this.library, this.citations(text), this.styleFor(text, override), nociteKeys(text));
	}

	compileCached(clusters: Cluster[], style: StyleDef): Compiled { return this.cache.get(this.library, clusters, style); }

	activeNote(): TFile {
		const f = this.app.workspace.getActiveFile();
		if (!f || f.extension !== 'md') throw new Error('Open a Markdown note first.');
		return f;
	}

	async noteText(f: TFile): Promise<string> {
		for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
			const v = leaf.view;
			if (v instanceof MarkdownView && v.file?.path === f.path && v.getMode() === 'source') return v.editor.getValue();
		}
		return this.app.vault.cachedRead(f);
	}

	insertCitation(editor: Editor): void {
		if (!this.library.size) { new Notice(this.loadError || 'Add a library file in Citewise settings first.'); return; }
		if (this.isPro()) { new ComposerModal(this, editor).open(); return; }
		new PickEntryModal(this, 'Insert a citation…', (e) => void this.choose(e, () => editor.replaceSelection(formatCite([{ key: e.key }])))).open();
	}

	/** Runs fn after the entry's citekey is unambiguous. */
	async choose(e: Entry, fn: () => void): Promise<void> {
		const r = this.library.resolve(e.key);
		if (r.status === 'ok' && r.entry.uid === e.uid) { fn(); return; }
		new ConflictModal(this, e.key, this.library.candidates(e.key), () => fn()).open();
	}

	async resolveConflict(key: string, uid: string | null): Promise<void> {
		if (uid) this.settings.choices[key] = uid; else delete this.settings.choices[key];
		this.library.choices = this.settings.choices;
		await this.saveSettings();
	}

	async openPanel(tab?: 'bibliography' | 'library' | 'health', folder?: string): Promise<CitePanel | null> {
		const ws = this.app.workspace;
		let leaf: WorkspaceLeaf | null = ws.getLeavesOfType(VIEW_TYPE)[0] ?? null;
		if (!leaf) { leaf = ws.getRightLeaf(false); if (!leaf) return null; await leaf.setViewState({ type: VIEW_TYPE, active: true }); }
		await ws.revealLeaf(leaf);
		const v = leaf.view;
		if (!(v instanceof CitePanel)) return null;
		if (tab) v.show(tab, folder);
		return v;
	}

	async jumpTo(o: Pick<Occurrence, 'path' | 'line' | 'from' | 'to'>): Promise<void> {
		const f = this.app.vault.getAbstractFileByPath(o.path);
		if (!(f instanceof TFile)) throw new Error('Note not found: ' + o.path);
		const leaf = this.app.workspace.getLeavesOfType('markdown').find((l) => (l.view as MarkdownView).file?.path === f.path) ?? this.app.workspace.getLeaf(false);
		await leaf.openFile(f, { active: true, state: { mode: 'source' } });
		const v = leaf.view;
		if (v instanceof MarkdownView) {
			const ed = v.editor;
			const a = ed.offsetToPos(o.from), b = ed.offsetToPos(o.to);
			ed.setSelection(a, b);
			ed.scrollIntoView({ from: a, to: b }, true);
			ed.focus();
		}
	}

	openEntry(e: Entry): void { new EntryModal(this, e).open(); }

	async notesIn(folder: string): Promise<NoteText[]> {
		const root = folder === '/' || folder === '' ? '' : normalizePath(folder) + '/';
		const exp = this.settings.exportFolder ? normalizePath(this.settings.exportFolder) + '/' : '';
		const files = this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(root) && !(exp && f.path.startsWith(exp) && !root.startsWith(exp))).sort((a, b) => a.path.localeCompare(b.path));
		return Promise.all(files.map(async (f) => ({ path: f.path, text: await this.noteText(f) })));
	}

	async health(scope: { file?: TFile; folder?: string }): Promise<HealthReport> {
		if (!this.isPro()) throw new Error('Citation checks are part of Citewise Pro.');
		const notes = scope.file ? [{ path: scope.file.path, text: await this.noteText(scope.file) }] : await this.notesIn(scope.folder ?? '/');
		return healthCheck(this.library, notes, this.settings.narrative);
	}

	private async ensureFolder(folder: string): Promise<void> {
		if (!folder || folder === '/') return;
		let cur = '';
		for (const part of normalizePath(folder).split('/')) {
			cur = cur ? cur + '/' + part : part;
			if (!this.app.vault.getAbstractFileByPath(cur)) await this.app.vault.createFolder(cur);
		}
	}
	private exists = (p: string) => !!this.app.vault.getAbstractFileByPath(p);

	async writeNew(folder: string, name: string, data: string | Uint8Array): Promise<TFile> {
		const dir = folder && folder !== '/' ? normalizePath(folder) : '';
		await this.ensureFolder(dir);
		const path = freePath(dir ? dir + '/' + name : name, this.exists);
		if (typeof data === 'string') return this.app.vault.create(path, data);
		return this.app.vault.createBinary(path, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
	}

	findLiteratureNote(key: string): TFile | undefined {
		return this.app.vault.getMarkdownFiles().find((f) => {
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
			return fm && String(fm.citekey ?? '') === key;
		});
	}

	async createLiteratureNote(e: Entry): Promise<{ file: TFile; created: boolean }> {
		if (!this.isPro()) throw new Error('Literature notes are part of Citewise Pro.');
		const existing = this.findLiteratureNote(e.key);
		if (existing) {
			new Notice('A literature note for @' + e.key + ' already exists. Opened it without changes.');
			await this.app.workspace.getLeaf(false).openFile(existing);
			return { file: existing, created: false };
		}
		let tpl = this.settings.template;
		if (this.settings.templatePath) {
			const t = this.app.vault.getAbstractFileByPath(normalizePath(this.settings.templatePath));
			if (!(t instanceof TFile)) throw new Error('Template file not found: ' + this.settings.templatePath);
			tpl = await this.app.vault.read(t);
		}
		const one = new Library([e]);
		const c = compile(one, [{ id: 'c0', from: 0, to: 0, line: 0, raw: '', narrative: false, items: [{ key: e.key, from: 0, to: 0 }] }], this.styleFor());
		const ref = c.bibliography[0] ? toMarkdown(c.bibliography[0].segs) : '';
		const cit = toMarkdown(c.clusters[0].segs);
		let body = renderTemplate(tpl, e, ref, cit, this.settings.templateFields);
		if (!/^citekey:/m.test(frontmatter(body))) body = /^---\r?\n/.test(body) ? body.replace(/^---\r?\n/, '---\ncitekey: ' + JSON.stringify(e.key) + '\n') : '---\ncitekey: ' + JSON.stringify(e.key) + '\n---\n' + body;
		const name = safeName(renderTemplate(this.settings.noteName, e, ref, cit)) + '.md';
		const dir = this.settings.noteFolder ? normalizePath(this.settings.noteFolder) : '';
		const target = dir ? dir + '/' + name : name;
		const clash = this.app.vault.getAbstractFileByPath(target);
		if (clash instanceof TFile) {
			new Notice(target + ' already exists. Opened it without changes.');
			await this.app.workspace.getLeaf(false).openFile(clash);
			return { file: clash, created: false };
		}
		await this.ensureFolder(dir);
		const file = await this.app.vault.create(target, body);
		await this.app.workspace.getLeaf(false).openFile(file);
		return { file, created: true };
	}

	openExport(o: { folder?: string }): void {
		if (!this.requirePro('Bibliography export')) return;
		new ExportModal(this, o.folder).open();
	}

	async exportBibliography(scope: { file?: TFile; folder?: string }, formats: ExportFormat[], styleId?: string): Promise<ExportResult> {
		if (!this.isPro()) throw new Error('Bibliography export is part of Citewise Pro.');
		if (!formats.length) throw new Error('Choose at least one export format.');
		const notes = scope.file ? [{ path: scope.file.path, text: await this.noteText(scope.file) }] : await this.notesIn(scope.folder ?? '/');
		if (!notes.length) throw new Error('No Markdown notes were found in that folder.');
		const m = mergeNotes(this.library, notes, this.settings.narrative);
		const style = this.styleFor(scope.file ? notes[0].text : undefined, styleId);
		const c = compile(this.library, m.clusters, style, m.extra);
		if (!c.bibliography.length && !(c.omitted.length && formats.every((f) => f === 'json'))) throw new Error('No resolvable citations were found' + (c.unresolved.length ? ' (' + c.unresolved.length + ' unresolved).' : '.'));
		const base = safeName(scope.file ? scope.file.basename : (scope.folder && scope.folder !== '/' ? scope.folder.split('/').pop()! : this.app.vault.getName())) + ' bibliography';
		const paths: string[] = [];
		for (const f of formats) {
			const data = f === 'md' ? bibliographyMarkdown(c, { notes: !!scope.file }) : f === 'json' ? cslJsonExport(c) : buildDocx(c, { font: this.settings.docxFont, includeNotes: !!scope.file, flagMissing: true });
			paths.push((await this.writeNew(this.settings.exportFolder, base + '.' + f, data)).path);
		}
		return { paths, entries: c.bibliography.length, merged: m.merged, unresolved: [...new Set(c.unresolved.map((u) => u.key))] };
	}
}
