import { MarkdownPostProcessorContext, MarkdownRenderChild, TFile } from 'obsidian';
import { findCitations } from '../core/citations';
import type { Compiled } from '../core/engine';
import type CitewisePlugin from '../main';
import { bibRow, clickable, segsInto } from './dom';
import { ConflictModal } from './modals';

export function renderBibliography(plugin: CitewisePlugin, el: HTMLElement, c: Compiled, opts: { notes?: boolean; onJump?: (from: number, to: number, line: number) => void } = {}): void {
	const wrap = el.createDiv({ cls: 'cw-bib' });
	if (c.unresolved.length) {
		const box = wrap.createDiv({ cls: 'cw-alert is-error' });
		box.createDiv({ cls: 'cw-alert-title', text: c.unresolved.length + ' unresolved citation' + (c.unresolved.length === 1 ? '' : 's') });
		const seen = new Set<string>();
		for (const u of c.unresolved) {
			if (seen.has(u.key)) continue;
			seen.add(u.key);
			const r = box.createDiv({ cls: 'cw-alert-row' });
			r.createSpan({ cls: 'cw-key', text: '@' + u.key });
			r.createSpan({ text: u.status === 'conflict' ? ' matches ' + u.candidates!.length + ' records. Choose one.' : ' is not in the library.' });
			clickable(r, () => {
				if (u.status === 'conflict') new ConflictModal(plugin, u.key, u.candidates!).open();
				else if (u.cluster && opts.onJump) opts.onJump(u.cluster.from, u.cluster.to, u.cluster.line);
			});
		}
	}
	if (opts.notes && c.isNote && c.clusters.some((x) => x.noteIndex)) {
		wrap.createDiv({ cls: 'cw-bib-heading', text: 'Notes' });
		const ol = wrap.createEl('ol', { cls: 'cw-notes' });
		for (const x of c.clusters) if (x.noteIndex) {
			const li = ol.createEl('li');
			segsInto(li, x.segs);
			if (opts.onJump) clickable(li, () => opts.onJump!(x.cluster.from, x.cluster.to, x.cluster.line));
		}
	}
	wrap.createDiv({ cls: 'cw-bib-heading', text: c.style.heading });
	if (!c.bibliography.length) wrap.createDiv({ cls: 'cw-empty', text: 'No citations yet. Type [@ in the note to add one.' });
	for (const b of c.bibliography) bibRow(wrap, b, c.layout.hanging, () => plugin.openEntry(b.entry));
	if (c.omitted.length) wrap.createDiv({ cls: 'cw-hint', text: c.style.short + ' leaves out ' + c.omitted.map((e) => '@' + e.key).join(', ') + ' because the record has no publication details.' });
}

export class BibBlock extends MarkdownRenderChild {
	private off: (() => void) | null = null;
	private timer = 0;
	constructor(el: HTMLElement, private plugin: CitewisePlugin, private path: string, private src: string) { super(el); }
	onload(): void {
		this.containerEl.addClass('cw-block');
		this.off = this.plugin.onChange(() => this.schedule());
		this.registerEvent(this.plugin.app.vault.on('modify', (f) => { if (f.path === this.path) this.schedule(); }));
		void this.draw();
	}
	onunload(): void { this.off?.(); window.clearTimeout(this.timer); }
	private schedule(): void { window.clearTimeout(this.timer); this.timer = window.setTimeout(() => void this.draw(), 400); }
	private async draw(): Promise<void> {
		const el = this.containerEl;
		const f = this.plugin.app.vault.getAbstractFileByPath(this.path);
		if (!(f instanceof TFile)) return;
		const text = await this.plugin.noteText(f);
		el.empty();
		try {
			const style = /^style\s*:\s*(.+)$/m.exec(this.src)?.[1]?.trim();
			const c = this.plugin.compileText(text, style);
			renderBibliography(this.plugin, el, c, { notes: true, onJump: (from, to, line) => void this.plugin.guard(() => this.plugin.jumpTo({ path: this.path, from, to, line })) });
		} catch (err) {
			el.createDiv({ cls: 'cw-alert is-error', text: String((err as Error).message ?? err) });
		}
	}
}

/** Replaces [@key] text in reading view with the formatted citation. */
export async function renderReadingCitations(plugin: CitewisePlugin, el: HTMLElement, ctx: MarkdownPostProcessorContext): Promise<void> {
	if (!plugin.settings.renderInReading || !plugin.library.size) return;
	if (!el.textContent?.includes('@') || el.closest('.cw-block')) return;
	const f = plugin.app.vault.getAbstractFileByPath(ctx.sourcePath);
	if (!(f instanceof TFile)) return;
	const text = await plugin.app.vault.cachedRead(f);
	let c: Compiled;
	try { c = plugin.compileText(text); } catch { return; }
	if (!c.clusters.length) return;
	const info = ctx.getSectionInfo(el);
	const pool = c.clusters.filter((x) => !info || (x.cluster.line >= info.lineStart && x.cluster.line <= info.lineEnd));
	const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	const nodes: Text[] = [];
	while (walker.nextNode()) {
		const n = walker.currentNode as Text;
		if (n.data.includes('@') && !n.parentElement?.closest('code, pre, a, .cw-bib, .cw-cite')) nodes.push(n);
	}
	for (const n of nodes) {
		const prev = n.previousSibling?.textContent?.slice(-1) ?? '';
		const found = findCitations(n.data, { narrative: plugin.settings.narrative, known: (k) => plugin.library.candidates(k).length > 0 })
			.filter((x) => !(x.narrative && x.from === 0 && /[\p{L}\p{N}_.@/\\-]/u.test(prev)));
		if (!found.length) continue;
		const frag = document.createDocumentFragment();
		let pos = 0;
		for (const cl of found) {
			const i = pool.findIndex((p) => p.cluster.raw === cl.raw);
			if (i < 0) continue;
			const r = pool.splice(i, 1)[0];
			frag.appendText(n.data.slice(pos, cl.from));
			const bad = c.unresolved.some((u) => u.cluster?.id === r.cluster.id);
			const sp = frag.createSpan({ cls: 'cw-cite' + (bad ? ' is-missing' : '') });
			if (c.isNote && r.noteIndex) { if (r.lead) sp.appendText(r.lead); sp.createSpan({ cls: 'cw-sup', text: String(r.noteIndex) }); sp.setAttr('aria-label', r.segs.map((s) => s.text).join('')); }
			else segsInto(sp, r.segs);
			const res = plugin.library.resolve(cl.items[0].key);
			if (res.status === 'ok') sp.addEventListener('click', () => plugin.openEntry(res.entry));
			else if (res.status === 'conflict') sp.addEventListener('click', () => new ConflictModal(plugin, cl.items[0].key, res.candidates).open());
			pos = cl.to;
		}
		if (!pos) continue;
		frag.appendText(n.data.slice(pos));
		n.replaceWith(frag);
	}
}
