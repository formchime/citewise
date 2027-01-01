import { lineIndex } from './bibtex';
import { anyDate } from './dates';
import { CslDate, CslItem, CslName, Entry, ParsedSource, SourceInfo, SourceProblem, generateKey, makeEntry, primitiveText, validKey } from './model';

const NAME_VARS = ['author', 'chair', 'collection-editor', 'compiler', 'composer', 'container-author', 'contributor', 'curator', 'director', 'editor', 'editorial-director', 'executive-producer', 'guest', 'host', 'interviewer', 'illustrator', 'narrator', 'organizer', 'original-author', 'performer', 'producer', 'recipient', 'reviewed-author', 'script-writer', 'series-creator', 'translator'];
const DATE_VARS = ['accessed', 'available-date', 'event-date', 'issued', 'original-date', 'submitted'];

function fixName(n: unknown): CslName | null {
	if (typeof n === 'string') return n.trim() ? { literal: n.trim() } : null;
	if (!n || typeof n !== 'object') return null;
	const o = { ...(n as CslName) };
	if (!o.family && !o.given && !o.literal) return null;
	return o;
}
function fixDate(d: unknown): CslDate | undefined {
	if (d === undefined || d === null || d === '') return undefined;
	if (typeof d === 'string' || typeof d === 'number') return anyDate(String(d));
	if (typeof d !== 'object') return undefined;
	const o = { ...(d as CslDate) };
	if (Array.isArray(o['date-parts'])) {
		const rawParts: unknown[] = o['date-parts'];
		const parts: (number | string)[][] = rawParts.filter((p): p is unknown[] => Array.isArray(p)).map((p) => p.filter((x) => x !== null && x !== undefined && x !== '').map((x): number | string => (typeof x === 'string' && /^-?\d+$/.test(x) ? +x : typeof x === 'number' ? x : primitiveText(x))));
		if (parts.length && parts[0].length) { o['date-parts'] = parts; return o; }
		delete o['date-parts'];
	}
	if (o.raw && !o.literal) return anyDate(String(o.raw));
	if (o.literal) return o;
	return undefined;
}

export function normalizeCsl(raw: Record<string, unknown>): CslItem {
	const c = { ...raw } as CslItem;
	c.type = typeof c.type === 'string' && c.type ? c.type : 'document';
	for (const k of NAME_VARS) {
		if (c[k] === undefined) continue;
		const arr = (Array.isArray(c[k]) ? (c[k] as unknown[]) : [c[k]]).map(fixName).filter((x): x is CslName => !!x);
		if (arr.length) c[k] = arr; else delete c[k];
	}
	for (const k of DATE_VARS) {
		if (c[k] === undefined) continue;
		const d = fixDate(c[k]);
		if (d) c[k] = d; else delete c[k];
	}
	if (c.shortTitle && !c['title-short']) c['title-short'] = c.shortTitle;
	if (c.journalAbbreviation && !c['container-title-short']) c['container-title-short'] = c.journalAbbreviation;
	if (c.event && !c['event-title']) c['event-title'] = c.event;
	for (const k of ['title', 'DOI', 'URL', 'container-title', 'page', 'volume', 'issue', 'publisher']) {
		if (c[k] !== undefined && c[k] !== null && typeof c[k] !== 'string') c[k] = primitiveText(c[k]);
	}
	return c;
}

export function parseCslJson(src: string, source: SourceInfo): ParsedSource {
	const problems: SourceProblem[] = [];
	const body = src.replace(/^\uFEFF/, '');
	let data: unknown;
	try { data = JSON.parse(body); } catch (err) {
		const msg = String((err as Error).message);
		const pos = /position (\d+)/.exec(msg)?.[1];
		return { entries: [], problems: [{ source: source.label, fatal: true, message: 'This file is not valid JSON: ' + msg, line: pos ? lineIndex(body)(+pos) : undefined }] };
	}
	const arr: unknown[] = Array.isArray(data) ? data
		: data && typeof data === 'object' && Array.isArray((data as { items?: unknown }).items) ? (data as { items: unknown[] }).items
		: data && typeof data === 'object' && 'type' in data ? [data] : [];
	if (!arr.length) return { entries: [], problems: [{ source: source.label, fatal: true, message: 'No CSL JSON items were found. Export the library as CSL JSON and try again.' }] };
	const at = lineIndex(body);
	let cursor = 0;
	const seen = new Map<string, number>();
	const entries: Entry[] = [];
	arr.forEach((raw, i) => {
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { problems.push({ source: source.label, message: 'Item ' + (i + 1) + ' is not an object and was skipped.' }); return; }
		const csl = normalizeCsl(raw as Record<string, unknown>);
		const id = csl.id === undefined || csl.id === null ? '' : String(csl.id).trim();
		const ck = typeof csl['citation-key'] === 'string' ? csl['citation-key'].trim() : '';
		const key = ck || (id && validKey(id) && !/^https?:/i.test(id) ? id : generateKey(csl, 'item' + (i + 1)));
		let line: number | undefined;
		if (id) {
			const needle = JSON.stringify((raw as Record<string, unknown>).id);
			const re = new RegExp('"id"\\s*:\\s*' + needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
			re.lastIndex = cursor;
			const m = re.exec(body);
			if (m) { line = at(m.index); cursor = m.index + m[0].length; }
		}
		csl.id = key;
		const tags = typeof csl.keyword === 'string' ? csl.keyword.split(/[,;]/).map((s) => s.trim()).filter(Boolean) : [];
		const n = (seen.get(key) ?? 0) + 1;
		seen.set(key, n);
		entries.push(makeEntry({ uid: source.path + '#' + key + (n > 1 ? '~' + n : ''), key, csl, source, line, tags, collections: [], raw: JSON.stringify(raw, null, 2) }));
	});
	if (!entries.length) return { entries, problems: [{ source: source.label, fatal: true, message: 'No usable CSL JSON items were found in this file.' }] };
	return { entries, problems };
}
