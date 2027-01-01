export interface CslName {
	family?: string; given?: string; literal?: string; suffix?: string;
	'non-dropping-particle'?: string; 'dropping-particle'?: string;
	[k: string]: unknown;
}
export interface CslDate { 'date-parts'?: (number | string)[][]; literal?: string; raw?: string; season?: number | string; circa?: boolean | string | number; [k: string]: unknown }
export interface CslItem {
	id: string;
	type: string;
	title?: string;
	author?: CslName[];
	editor?: CslName[];
	issued?: CslDate;
	DOI?: string;
	URL?: string;
	abstract?: string;
	[k: string]: unknown;
}

export type SourceKind = 'bibtex' | 'csljson' | 'zotero';
export interface SourceSpec { path: string; kind: SourceKind }
export interface SourceInfo extends SourceSpec {
	/** Absolute path on disk. */
	absPath: string;
	/** Vault-relative path when the source lives inside the vault. */
	vaultPath?: string;
	label: string;
}

export type MissingField = 'author' | 'year' | 'title';

export interface Entry {
	/** Stable identity of this record inside its source. */
	uid: string;
	key: string;
	csl: CslItem;
	source: SourceInfo;
	/** 1-based line in a text source. */
	line?: number;
	tags: string[];
	collections: string[];
	missing: MissingField[];
	/** Original text of a BibTeX entry. */
	raw?: string;
	zotero?: { itemKey: string; libraryId: number; groupId?: number; notes: string[]; attachments: string[]; keyOrigin: 'native' | 'extra' | 'generated' };
	search: string;
}

export interface SourceProblem { source: string; message: string; line?: number; fatal?: boolean }

export interface ParsedSource { entries: Entry[]; problems: SourceProblem[] }

/** Text of a primitive value; objects and arrays give '' instead of '[object Object]'. */
export function primitiveText(s: unknown): string {
	if (typeof s === 'string') return s;
	if (typeof s === 'number' || typeof s === 'boolean' || typeof s === 'bigint') return String(s);
	return '';
}

export function stripMarkup(s: unknown): string {
	if (s === undefined || s === null) return '';
	return primitiveText(s).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
}

export function fold(s: string): string {
	return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function nameText(n: CslName): string {
	if (n.literal) return stripMarkup(n.literal);
	const fam = [n['non-dropping-particle'], n.family].filter(Boolean).join(' ');
	return stripMarkup([n.given, n['dropping-particle'], fam, n.suffix].filter(Boolean).join(' '));
}
export function familyText(n: CslName): string {
	if (n.literal) return stripMarkup(n.literal);
	return stripMarkup([n['non-dropping-particle'], n.family].filter(Boolean).join(' ') || n.given || '');
}

export function primaryNames(c: CslItem): CslName[] {
	for (const k of ['author', 'editor', 'composer', 'director', 'translator', 'container-author', 'collection-editor']) {
		const v = c[k];
		if (Array.isArray(v) && v.length) return v as CslName[];
	}
	return [];
}

export function shortAuthors(c: CslItem): string {
	const a = primaryNames(c);
	if (!a.length) return '';
	if (a.length === 1) return familyText(a[0]);
	if (a.length === 2) return familyText(a[0]) + ' & ' + familyText(a[1]);
	return familyText(a[0]) + ' et al.';
}

export function yearOf(c: CslItem): string {
	const d = c.issued;
	if (!d) return '';
	const p = d['date-parts']?.[0]?.[0];
	if (p !== undefined && p !== null && String(p).trim() !== '') return String(p);
	const t = d.literal ?? d.raw;
	if (t) return /-?\d{3,4}/.exec(t)?.[0] ?? t;
	return '';
}

export function normalizeDoi(doi: unknown): string {
	if (!doi) return '';
	let s = primitiveText(doi).trim().toLowerCase();
	s = s.replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/, '');
	try { s = decodeURIComponent(s); } catch { /* keep */ }
	return s.replace(/[\s.]+$/, '');
}

export function missingFields(c: CslItem): MissingField[] {
	const out: MissingField[] = [];
	if (!primaryNames(c).length) out.push('author');
	if (!yearOf(c)) out.push('year');
	if (!stripMarkup(c.title)) out.push('title');
	return out;
}

export function makeEntry(e: Omit<Entry, 'missing' | 'search'>): Entry {
	const c = e.csl;
	const names = ['author', 'editor', 'translator'].flatMap((k) => (Array.isArray(c[k]) ? (c[k] as CslName[]).map(nameText) : []));
	const search = fold([e.key, stripMarkup(c.title), names.join(' '), yearOf(c), stripMarkup(c['container-title']), c.DOI ?? '', e.tags.join(' '), e.collections.join(' ')].join(' \u0001 '));
	return { ...e, missing: missingFields(c), search };
}

const STOP = new Set(['a', 'an', 'the', 'of', 'on', 'in', 'and', 'for', 'to', 'with', 'der', 'die', 'das', 'le', 'la', 'les', 'el']);
export function slug(s: string): string {
	return fold(s).replace(/[^\p{L}\p{N}]+/gu, '');
}
/** Deterministic citekey when a record has none: author + year + first title word. */
export function generateKey(c: CslItem, fallback: string): string {
	const n = primaryNames(c)[0];
	const who = n ? slug(n.literal && /\s/.test(n.literal.trim()) ? n.literal.trim().split(/\s+/)[0] : familyText(n)).slice(0, 24) : '';
	const y = slug(yearOf(c));
	const words = stripMarkup(c.title).split(/\s+/).map(slug).filter((w) => w && !STOP.has(w));
	const word = (words[0] ?? '').slice(0, 16);
	const k = who + y + word;
	if (!who && !y) return (k || 'item') + '-' + slug(fallback);
	return k || slug(fallback) || 'item';
}

export function validKey(k: string): boolean {
	return /^[\p{L}\p{N}_](?:[\p{L}\p{N}_:.#$%&\-+?<>~/]*[\p{L}\p{N}_])?$/u.test(k);
}
