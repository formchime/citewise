import { initSync, parse } from '@retorquere/bibtex-parser';
import type { Entry as BibEntry, Name } from '@retorquere/bibtex-parser';
import { BIB_WASM as wasm } from './wasm';
import { anyDate, isoDate, monthNumber } from './dates';
import { CslDate, CslItem, CslName, Entry, ParsedSource, SourceInfo, SourceProblem, generateKey, makeEntry, stripMarkup } from './model';

let ready = false;
function ensure(): void {
	if (ready) return;
	initSync({ module: wasm });
	ready = true;
}

const TYPES: Record<string, string> = {
	article: 'article-journal', book: 'book', mvbook: 'book', booklet: 'pamphlet', inbook: 'chapter',
	incollection: 'chapter', bookinbook: 'chapter', suppbook: 'chapter', collection: 'book', mvcollection: 'book',
	inproceedings: 'paper-conference', conference: 'paper-conference', proceedings: 'book', mvproceedings: 'book',
	manual: 'book', mastersthesis: 'thesis', phdthesis: 'thesis', thesis: 'thesis', misc: 'document',
	techreport: 'report', report: 'report', unpublished: 'manuscript', online: 'webpage', electronic: 'webpage',
	www: 'webpage', webpage: 'webpage', patent: 'patent', periodical: 'periodical', software: 'software',
	dataset: 'dataset', legislation: 'legislation', legal: 'legal_case', jurisdiction: 'legal_case',
	video: 'motion_picture', movie: 'motion_picture', audio: 'song', music: 'song', artwork: 'graphic',
	image: 'graphic', performance: 'performance', standard: 'standard', reference: 'book', inreference: 'entry-encyclopedia',
	review: 'review', letter: 'personal_communication', commentary: 'article-journal', newspaper: 'article-newspaper',
	magazine: 'article-magazine',
};
const SKIP = new Set(['xdata', 'set', 'comment', 'string', 'preamble']);

const LANG: Record<string, string> = {
	english: 'en-US', american: 'en-US', usenglish: 'en-US', british: 'en-GB', ukenglish: 'en-GB', german: 'de-DE', ngerman: 'de-DE',
	french: 'fr-FR', spanish: 'es-ES', italian: 'it-IT', portuguese: 'pt-PT', brazil: 'pt-BR', dutch: 'nl-NL', russian: 'ru-RU',
	chinese: 'zh-CN', japanese: 'ja-JP', korean: 'ko-KR', swedish: 'sv-SE', polish: 'pl-PL', danish: 'da-DK', norwegian: 'nb-NO', finnish: 'fi-FI',
};

function clean(s: string): string {
	return s.normalize('NFC').split(String.fromCharCode(0)).join('').replace(/&(amp|lt|gt|quot|nbsp|#\d+);/g, (m, e: string) => e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, +e.slice(1))) : ({ amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' } as Record<string, string>)[e] ?? m).replace(/<span class="nocase">(<(i|b|sup|sub)>[^<]*<\/\2>)<\/span>/g, '$1').replace(/\s+/g, ' ').trim();
}

function names(v: unknown): CslName[] | undefined {
	if (!Array.isArray(v)) return undefined;
	const out: CslName[] = [];
	for (const n of v as Name[]) {
		if (n.name) { out.push({ literal: clean(n.name) }); continue; }
		if (!n.lastName && !n.firstName) continue;
		if (n.lastName === 'others' && !n.firstName) { out.push({ literal: 'others' }); continue; }
		const c: CslName = { family: clean(n.lastName ?? '') };
		if (n.firstName) c.given = clean(n.firstName);
		if (n.prefix) c['non-dropping-particle'] = clean(n.prefix);
		if (n.suffix) c.suffix = clean(n.suffix);
		out.push(c);
	}
	return out.length ? out : undefined;
}

function text(e: BibEntry, ...keys: string[]): string | undefined {
	for (const k of keys) {
		const v = (e.fields as Record<string, unknown>)[k];
		if (v === undefined || v === null) continue;
		const s = Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(' and ') : typeof v === 'string' ? v : '';
		const c = clean(s);
		if (c) return c;
	}
	return undefined;
}
function list(e: BibEntry, k: string): string[] {
	const v = (e.fields as Record<string, unknown>)[k];
	if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string').map(clean).filter(Boolean);
	if (typeof v === 'string') return v.split(/[,;]/).map(clean).filter(Boolean);
	return [];
}

function issued(e: BibEntry): CslDate | undefined {
	const rawDate = e.verbatim?.date ?? text(e, 'date');
	if (rawDate) {
		const d = isoDate(rawDate.trim()) ?? anyDate(text(e, 'date') ?? rawDate);
		if (d) return d;
	}
	const year = text(e, 'year');
	if (!year) return undefined;
	const base = anyDate(year);
	if (base?.['date-parts'] && base['date-parts'][0].length === 1) {
		const mo = monthNumber(text(e, 'month'));
		if (mo) {
			base['date-parts'][0].push(mo);
			const day = parseInt(text(e, 'day') ?? '', 10);
			if (day >= 1 && day <= 31) base['date-parts'][0].push(day);
		}
	}
	return base;
}

function joinTitle(t?: string, sub?: string): string | undefined {
	if (!t) return sub;
	if (!sub) return t;
	return /[:?!]$/.test(t) ? t + ' ' + sub : t + ': ' + sub;
}

export function bibToCsl(e: BibEntry): CslItem {
	const bt = e.type.toLowerCase();
	let type = TYPES[bt] ?? 'document';
	const sub = text(e, 'entrysubtype')?.toLowerCase();
	if (bt === 'article' && sub === 'magazine') type = 'article-magazine';
	if (bt === 'article' && sub === 'newspaper') type = 'article-newspaper';
	const c: CslItem = { id: e.key, type };
	const set = (k: string, v: unknown) => { if (v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) c[k] = v; };

	set('title', joinTitle(text(e, 'title'), text(e, 'subtitle')));
	set('title-short', text(e, 'shorttitle'));
	set('author', names(e.fields.author));
	set('editor', names(e.fields.editor ?? e.fields.editors));
	set('translator', names(e.fields.translator));
	set('container-author', names(e.fields.bookauthor));
	set('issued', issued(e));

	const journal = joinTitle(text(e, 'journaltitle', 'journal'), text(e, 'journalsubtitle'));
	const book = joinTitle(text(e, 'booktitle'), text(e, 'booksubtitle'));
	set('container-title', journal ?? book ?? (bt === 'book' ? undefined : text(e, 'maintitle')));
	set('container-title-short', text(e, 'shortjournal', 'journalabbrev'));
	set('collection-title', text(e, 'series'));
	set('volume', text(e, 'volume'));
	const num = text(e, 'number');
	const issue = text(e, 'issue');
	if (type.startsWith('article')) set('issue', issue ?? num);
	else if (num && c['collection-title'] && (type === 'book' || type === 'chapter')) set('collection-number', num);
	else set('number', num ?? issue);
	set('page', text(e, 'pages')?.replace(/\s*[-–—]+\s*/g, '-'));
	set('number-of-pages', text(e, 'pagetotal'));
	set('number-of-volumes', text(e, 'volumes'));
	set('edition', text(e, 'edition'));
	set('chapter-number', text(e, 'chapter'));
	set('publisher', text(e, 'publisher', 'institution', 'school', 'organization'));
	set('publisher-place', text(e, 'location', 'address'));
	set('event-title', text(e, 'eventtitle'));
	set('event-place', text(e, 'venue'));
	set('genre', text(e, 'type') ?? (bt === 'phdthesis' ? 'PhD thesis' : bt === 'mastersthesis' ? "Master's thesis" : undefined));
	set('version', text(e, 'version'));
	set('status', text(e, 'pubstate'));
	set('DOI', text(e, 'doi'));
	set('ISBN', text(e, 'isbn'));
	set('ISSN', text(e, 'issn'));
	set('PMID', text(e, 'pmid'));
	set('PMCID', text(e, 'pmcid'));
	let url = text(e, 'url');
	const how = text(e, 'howpublished');
	if (how) {
		const h = stripMarkup(how);
		if (/^https?:\/\//i.test(h)) url ??= h;
		else if (!c.publisher) set('publisher', how);
	}
	const eprint = text(e, 'eprint');
	const ept = text(e, 'eprinttype', 'archiveprefix')?.toLowerCase();
	if (eprint && ept === 'arxiv') {
		if (!url) url = 'https://arxiv.org/abs/' + eprint;
		if (!c.number && !journal) { set('number', 'arXiv:' + eprint); if (type === 'document' || type === 'article-journal') c.type = 'article'; }
	}
	set('URL', url);
	const urldate = text(e, 'urldate');
	if (urldate) set('accessed', anyDate(urldate));
	const orig = text(e, 'origdate', 'origyear');
	if (orig) set('original-date', anyDate(orig));
	set('original-publisher', text(e, 'origpublisher'));
	set('original-publisher-place', text(e, 'origlocation'));
	set('abstract', text(e, 'abstract', 'annotation', 'annote'));
	set('note', text(e, 'note', 'addendum'));
	set('archive', text(e, 'archive'));
	const lang = text(e, 'langid', 'language', 'hyphenation');
	if (lang) set('language', LANG[lang.toLowerCase()] ?? lang);
	return c;
}

export function lineIndex(src: string): (offset: number) => number {
	const starts = [0];
	for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
	return (off) => {
		let lo = 0, hi = starts.length - 1;
		while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; }
		return lo + 1;
	};
}

export function parseBibtex(src: string, source: SourceInfo): ParsedSource {
	ensure();
	const problems: SourceProblem[] = [];
	const body = src.replace(/^\uFEFF/, '');
	let lib;
	try {
		lib = parse(body, { applyCrossRef: true, unsupported: 'text', richURL: false, caseProtection: 'strict' });
	} catch (err) {
		return { entries: [], problems: [{ source: source.label, fatal: true, message: 'This file could not be read as BibTeX: ' + String((err as Error)?.message ?? err) }] };
	}
	for (const er of lib.errors) {
		const line = /line (\d+)/.exec(er.error)?.[1];
		problems.push({ source: source.label, message: er.error, line: line ? +line : undefined });
	}
	const at = lineIndex(body);
	let cursor = 0;
	const seen = new Map<string, number>();
	const entries: Entry[] = [];
	for (const e of lib.entries) {
		if (SKIP.has(e.type.toLowerCase())) continue;
		const csl = bibToCsl(e);
		let key = (e.key ?? '').trim();
		if (!key) {
			key = generateKey(csl, 'entry' + (entries.length + 1));
			problems.push({ source: source.label, message: 'An entry has no citekey; using "' + key + '".' });
		}
		csl.id = key;
		csl['citation-key'] = key;
		let line: number | undefined;
		if (e.input) {
			const off = body.indexOf(e.input, cursor);
			if (off >= 0) { line = at(off); cursor = off + e.input.length; }
		}
		const n = (seen.get(key) ?? 0) + 1;
		seen.set(key, n);
		entries.push(makeEntry({
			uid: source.path + '#' + key + (n > 1 ? '~' + n : ''),
			key, csl, source, line, tags: list(e, 'keywords'), collections: [], raw: e.input || undefined,
		}));
	}
	if (!entries.length) {
		const first = problems[0];
		return { entries, problems: [{ source: source.label, fatal: true, line: first?.line, message: 'No BibTeX entries were found in this file.' + (first ? ' ' + first.message : '') }] };
	}
	if (lib.errors.length && entries.every((e) => e.missing.length === 3)) {
		return { entries: [], problems: [{ source: source.label, fatal: true, line: problems[0]?.line, message: 'This BibTeX file is damaged and has no usable entries. ' + (problems[0]?.message ?? '') }] };
	}
	return { entries, problems };
}
