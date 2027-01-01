// Citation formatting through citeproc-js (CPAL-1.0, bundled unmodified).
import CSL from 'citeproc';
import type { CslEngine } from 'citeproc';
import type { CiteItem, Cluster } from './citations';
import type { Library } from './library';
import { CslItem, Entry, MissingField, familyText, primaryNames, primitiveText, stripMarkup } from './model';
import { LOCALE_EN_US, StyleDef } from './styles';

export interface Seg { text: string; i?: boolean; b?: boolean; sc?: boolean; sup?: boolean; sub?: boolean; u?: boolean }

export function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e: string) => {
		const l = e.toLowerCase();
		if (l[0] === '#') { const n = l[1] === 'x' ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10); return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
		return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' } as Record<string, string>)[l];
	});
}

type Flag = 'i' | 'b' | 'sc' | 'sup' | 'sub' | 'u';
export function htmlToSegs(html: string): Seg[] {
	const segs: Seg[] = [];
	const stack: { tag: string; st: Partial<Record<Flag, boolean>> }[] = [{ tag: '', st: {} }];
	const re = /<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gi;
	let m: RegExpExecArray | null;
	while ((m = re.exec(html))) {
		if (m[4] !== undefined) {
			const t = decodeEntities(m[4]).replace(/\r?\n/g, '');
			if (!t) continue;
			const st = stack[stack.length - 1].st;
			const last = segs[segs.length - 1];
			if (last && (['i', 'b', 'sc', 'sup', 'sub', 'u'] as Flag[]).every((f) => !!last[f] === !!st[f])) last.text += t;
			else { const s: Seg = { text: t }; for (const f in st) if (st[f as Flag]) s[f as Flag] = true; segs.push(s); }
			continue;
		}
		const tag = m[2].toLowerCase();
		if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
		const st = { ...stack[stack.length - 1].st };
		const a = m[3];
		if (tag === 'i' || tag === 'em') st.i = true;
		if (tag === 'b' || tag === 'strong') st.b = true;
		if (tag === 'sup') st.sup = true;
		if (tag === 'sub') st.sub = true;
		if (/font-style:\s*italic/.test(a)) st.i = true;
		if (/font-style:\s*normal/.test(a)) st.i = false;
		if (/font-weight:\s*bold/.test(a)) st.b = true;
		if (/font-weight:\s*normal/.test(a)) st.b = false;
		if (/small-caps/.test(a)) st.sc = true;
		if (/font-variant:\s*normal/.test(a)) st.sc = false;
		if (/underline/.test(a)) st.u = true;
		stack.push({ tag, st });
	}
	return segs;
}

export const plain = (segs: Seg[]): string => segs.map((s) => s.text).join('');

export function toMarkdown(segs: Seg[]): string {
	return segs.map((s) => {
		const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s.text)!;
		let core = m[2].replace(/([*_\\])/g, '\\$1');
		if (!core) return s.text;
		if (s.i && s.b) core = '***' + core + '***';
		else if (s.i) core = '*' + core + '*';
		else if (s.b) core = '**' + core + '**';
		if (s.sup) core = '<sup>' + core + '</sup>';
		if (s.sub) core = '<sub>' + core + '</sub>';
		if (s.u) core = '<u>' + core + '</u>';
		return m[1] + core + m[3];
	}).join('');
}

export interface BibEntry { key: string; entry: Entry; segs: Seg[]; marker?: string; missing: MissingField[] }
export interface RenderedCluster { cluster: Cluster; segs: Seg[]; noteIndex: number; /** Author name kept in the text when a narrative citation is a note. */ lead?: string }
export interface Unresolved { key: string; status: 'missing' | 'conflict'; cluster?: Cluster; candidates?: Entry[] }
export interface Compiled {
	style: StyleDef;
	isNote: boolean;
	clusters: RenderedCluster[];
	bibliography: BibEntry[];
	unresolved: Unresolved[];
	/** Cited records the style deliberately leaves out of the bibliography. */
	omitted: Entry[];
	layout: { hanging: boolean; lineSpacing: number; entrySpacing: number; secondField: boolean };
}

/** Fills a missing title so no entry renders blank. Author and year stay empty so the style's own rules apply. */
export function renderable(e: Entry): CslItem {
	const c: CslItem = { ...e.csl, id: e.key };
	if (e.missing.includes('title')) c.title = '<span class="nocase">[Untitled: ' + e.key + ']</span>';
	return c;
}

function makeEngine(style: StyleDef, items: Map<string, CslItem> | (() => Map<string, CslItem>)): CslEngine {
	const sys = { retrieveLocale: () => LOCALE_EN_US, retrieveItem: (id: string) => (typeof items === 'function' ? items() : items).get(id) };
	try {
		return new CSL.Engine(sys, style.xml, 'en-US');
	} catch (err) {
		throw new Error('The style "' + style.label + '" could not be loaded: ' + String((err as Error)?.message ?? err));
	}
}

/**
 * Parsing a CSL style into a citeproc engine is the expensive part of formatting, so one engine is kept
 * per style. Each reuse starts from the engine's freshly built state, so output matches a new engine.
 */
interface PooledEngine { engine: CslEngine; items: Map<string, CslItem>; tmp: Record<string, unknown>; opt: Record<string, unknown> }
const pool = new Map<string, PooledEngine>();
const POOL_LIMIT = 8;
export const engineStats = { created: 0, reused: 0, cached: 0 };

function primitives(o: object): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(o)) if (v === null || typeof v !== 'object' && typeof v !== 'function') out[k] = v;
	return out;
}

function acquireEngine(style: StyleDef, items: Map<string, CslItem>): PooledEngine {
	let p = pool.get(style.xml);
	if (p) {
		pool.delete(style.xml);
		const e = p.engine;
		e.restoreProcessorState([]);
		Object.assign(e.tmp, p.tmp);
		Object.assign(e.opt, p.opt);
		e.setOutputFormat(primitiveText(p.opt.mode ?? 'html'));
		p.items = items;
		engineStats.reused++;
	} else {
		const slot = { items } as PooledEngine;
		slot.engine = makeEngine(style, () => slot.items);
		slot.tmp = { ...primitives(slot.engine.tmp), date_token: slot.engine.tmp.date_token };
		slot.opt = primitives(slot.engine.opt);
		p = slot;
		engineStats.created++;
		if (pool.size >= POOL_LIMIT) pool.delete(pool.keys().next().value!);
	}
	pool.set(style.xml, p);
	return p;
}

function dropEngine(style: StyleDef): void { pool.delete(style.xml); }

export function clearEngineCache(): void { pool.clear(); }

function cslCite(it: CiteItem, extra: Record<string, unknown> = {}): Record<string, unknown> {
	const o: Record<string, unknown> = { id: it.key };
	if (it.prefix) o.prefix = it.prefix + ' ';
	if (it.suffix) o.suffix = /^[,.;:\s]/.test(it.suffix) ? it.suffix : ', ' + it.suffix;
	if (it.locator) { o.locator = it.locator; o.label = it.label ?? 'page'; }
	if (it.suppressAuthor) o['suppress-author'] = true;
	return { ...o, ...extra };
}

function narrativeName(c: CslItem): string {
	const a = primaryNames(c);
	if (!a.length) return stripMarkup(c.title);
	if (a.length === 1) return familyText(a[0]);
	if (a.length === 2) return familyText(a[0]) + ' and ' + familyText(a[1]);
	return familyText(a[0]) + ' et al.';
}

export function compile(lib: Library, clusters: Cluster[], style: StyleDef, extraKeys: string[] = []): Compiled {
	const items = new Map<string, CslItem>();
	const entries = new Map<string, Entry>();
	const unresolved: Unresolved[] = [];
	const take = (key: string, cluster?: Cluster): boolean => {
		if (items.has(key)) return true;
		const r = lib.resolve(key);
		if (r.status !== 'ok') { unresolved.push({ key, status: r.status, cluster, candidates: r.status === 'conflict' ? r.candidates : undefined }); return false; }
		items.set(key, renderable(r.entry));
		entries.set(key, r.entry);
		return true;
	};
	const engine = acquireEngine(style, items).engine;
	const isNote = engine.opt.xclass === 'note';
	const state: object[] = [];
	const plan: { c: Cluster; ok: CiteItem[]; bad: CiteItem[]; note: number; split: boolean }[] = [];
	let note = 0;
	for (const c of clusters) {
		const ok: CiteItem[] = [], bad: CiteItem[] = [];
		for (const it of c.items) (take(it.key, c) ? ok : bad).push(it);
		const n = ok.length && isNote ? ++note : 0;
		const split = c.narrative && !isNote && ok.length > 0;
		plan.push({ c, ok, bad, note: n, split });
		if (!ok.length) continue;
		if (split) {
			state.push({ citationID: c.id + ':a', citationItems: [cslCite(ok[0], { 'author-only': true })], properties: { noteIndex: 0 } });
			state.push({ citationID: c.id + ':b', citationItems: [cslCite(ok[0], { 'suppress-author': true })], properties: { noteIndex: 0 } });
		} else state.push({ citationID: c.id, citationItems: ok.map((it) => cslCite(it)), properties: { noteIndex: n } });
	}
	const extra = extraKeys.includes('*') ? lib.keys() : extraKeys;
	for (const k of extra) take(k);

	let res: [string, number, string][] = [];
	try {
		engine.updateItems([...items.keys()]);
		if (state.length) res = engine.rebuildProcessorState(state, 'html');
		if (extra.length) engine.updateItems([...items.keys()]);
	} catch (err) {
		dropEngine(style);
		throw new Error('Citations could not be formatted with ' + style.label + ': ' + String((err as Error)?.message ?? err));
	}
	const byId = new Map(res.map((r) => [r[0], r[2]]));
	const rendered: RenderedCluster[] = plan.map(({ c, ok, bad, note: n, split }) => {
		let segs: Seg[] = [];
		if (ok.length) {
			if (split) {
				const a = htmlToSegs(byId.get(c.id + ':a') ?? ''), b = htmlToSegs(byId.get(c.id + ':b') ?? '');
				let author: Seg[] = a.length && !/NO_PRINTED_FORM/.test(plain(a)) ? a : [{ text: narrativeName(items.get(ok[0].key)!) }];
				// Narrative citations read as prose: "Burns and Hohnemann (2022)", not "Burns & Hohnemann".
				author = author.map((s) => ({ ...s, text: s.text.replace(/,?\s&\s/g, ' and ') }));
				const rest = plain(b);
				segs = !/NO_PRINTED_FORM/.test(rest) && rest.replace(/[()[\]\s]/g, '') ? [...author, { text: ' ' }, ...b] : author;
			} else segs = htmlToSegs(byId.get(c.id) ?? '');
			if (isNote && segs[0]) segs[0] = { ...segs[0], text: segs[0].text.charAt(0).toUpperCase() + segs[0].text.slice(1) };
		}
		if (bad.length) segs.push({ text: (segs.length ? ' ' : '') + '[' + bad.map((b) => '@' + b.key + '?').join('; ') + ']', b: true });
		const lead = isNote && c.narrative && ok.length ? narrativeName(items.get(ok[0].key)!) : undefined;
		return { cluster: c, segs, noteIndex: n, lead };
	});

	const bibliography: BibEntry[] = [];
	const omitted: Entry[] = [];
	const layout = { hanging: false, lineSpacing: 1, entrySpacing: 0, secondField: false };
	if (items.size) {
		let r;
		try { r = engine.makeBibliography(); } catch (err) { dropEngine(style); throw new Error('The bibliography could not be built with ' + style.label + ': ' + String((err as Error)?.message ?? err)); }
		if (r) {
			const [p, list] = r;
			layout.hanging = !!p.hangingindent;
			layout.lineSpacing = p.linespacing || 1;
			layout.entrySpacing = p.entryspacing || 0;
			layout.secondField = !!p['second-field-align'];
			const skipped = new Set((p.bibliography_errors ?? []).map((x) => x.index));
			const ids = p.entry_ids.filter((id, i) => {
				if (!skipped.has(i)) return true;
				const e = entries.get(id[0]); if (e) omitted.push(e);
				return false;
			});
			list.forEach((html, i) => {
				const key = ids[i]?.[0];
				const e = key !== undefined ? entries.get(key) : undefined;
				if (!e) return;
				let marker: string | undefined;
				const lm = /<div class="csl-left-margin">([\s\S]*?)<\/div>/.exec(html);
				let body = html;
				if (lm) { marker = plain(htmlToSegs(lm[1])).trim(); body = html.replace(lm[0], ''); }
				let segs = htmlToSegs(body.replace(/<\/?div[^>]*>/g, '').trim());
				if (!plain(segs).trim()) segs = [{ text: '[' + e.key + ': no bibliographic data]' }];
				bibliography.push({ key: e.key, entry: e, segs, marker, missing: e.missing });
			});
		}
	}
	return { style, isNote, clusters: rendered, bibliography, unresolved, omitted, layout };
}

/**
 * Remembers formatted results by citation content, ignoring where citations sit in the note.
 * Typing prose around citations then reuses the formatted output and only refreshes offsets.
 */
export class CompileCache {
	private lib: Library | null = null;
	private hits = new Map<string, Compiled>();
	constructor(private limit = 24) {}
	clear(): void { this.hits.clear(); }

	get(lib: Library, clusters: Cluster[], style: StyleDef, extraKeys: string[] = []): Compiled {
		if (lib !== this.lib) { this.hits.clear(); this.lib = lib; }
		const sig = JSON.stringify([style.id, style.xml.length, extraKeys, clusters.map((c) => [c.id, c.narrative, c.items.map((i) => [i.key, i.prefix, i.suffix, i.locator, i.label, i.suppressAuthor])])]);
		const key = sig + '\u0000' + JSON.stringify(lib.choices);
		const hit = this.hits.get(key);
		if (hit && hit.style.xml === style.xml) {
			this.hits.delete(key); this.hits.set(key, hit);
			engineStats.cached++;
			const byId = new Map(clusters.map((c) => [c.id, c]));
			return {
				...hit, style,
				clusters: hit.clusters.map((r, i) => ({ ...r, cluster: clusters[i] })),
				unresolved: hit.unresolved.map((u) => (u.cluster ? { ...u, cluster: byId.get(u.cluster.id) ?? u.cluster } : u)),
			};
		}
		const c = compile(lib, clusters, style, extraKeys);
		if (this.hits.size >= this.limit) this.hits.delete(this.hits.keys().next().value!);
		this.hits.set(key, c);
		return c;
	}
}

export function validateStyle(style: StyleDef): void {
	const sample: CslItem = { id: 'x', type: 'book', title: 'Sample', author: [{ family: 'Doe', given: 'Jane' }], issued: { 'date-parts': [[2020]] } };
	const e = makeEngine(style, new Map([['x', sample]]));
	try { e.updateItems(['x']); e.makeBibliography(); } catch (err) { throw new Error('The style "' + style.label + '" failed a test render: ' + String((err as Error)?.message ?? err)); }
}
