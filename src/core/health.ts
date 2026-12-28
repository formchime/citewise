import { Cluster, findCitations, nociteKeys } from './citations';
import type { Library } from './library';
import { Entry, MissingField, SourceProblem, normalizeDoi, stripMarkup } from './model';

export interface NoteText { path: string; text: string }
export interface Occurrence { path: string; line: number; from: number; to: number; context: string }

export interface HealthReport {
	notes: number;
	citations: number;
	missing: { key: string; occurrences: Occurrence[]; suggestions: Entry[] }[];
	conflicts: { key: string; candidates: Entry[]; chosen?: Entry; occurrences: Occurrence[] }[];
	duplicateDois: { doi: string; entries: Entry[] }[];
	incomplete: { entry: Entry; fields: MissingField[]; occurrences: Occurrence[] }[];
	orphans: Entry[];
	sourceProblems: SourceProblem[];
}

export function scanNote(lib: Library, text: string, narrative = true): { clusters: Cluster[]; extra: string[] } {
	return { clusters: findCitations(text, { narrative, known: (k) => lib.candidates(k).length > 0 }), extra: nociteKeys(text) };
}

function context(text: string, from: number, to: number): string {
	const a = text.lastIndexOf('\n', from - 1) + 1;
	let b = text.indexOf('\n', to); if (b < 0) b = text.length;
	const s = Math.max(a, from - 40), e = Math.min(b, to + 40);
	return (s > a ? '…' : '') + text.slice(s, e).trim() + (e < b ? '…' : '');
}

export function healthCheck(lib: Library, notes: NoteText[], narrative = true): HealthReport {
	const occ = new Map<string, Occurrence[]>();
	let citations = 0;
	let all = false;
	for (const n of notes) {
		const { clusters, extra } = scanNote(lib, n.text, narrative);
		for (const c of clusters) for (const it of c.items) {
			citations++;
			const o: Occurrence = { path: n.path, line: c.line, from: it.from, to: it.to, context: context(n.text, c.from, c.to) };
			const l = occ.get(it.key); if (l) l.push(o); else occ.set(it.key, [o]);
		}
		for (const k of extra) {
			if (k === '*') { all = true; continue; }
			const l = occ.get(k) ?? []; l.push({ path: n.path, line: 0, from: 0, to: 0, context: 'nocite in front matter' }); occ.set(k, l);
		}
	}
	const missing: HealthReport['missing'] = [];
	const incomplete: HealthReport['incomplete'] = [];
	for (const [key, occurrences] of occ) {
		const r = lib.resolve(key);
		if (r.status === 'missing') missing.push({ key, occurrences, suggestions: lib.suggestFor(key) });
		else if (r.status === 'ok' && r.entry.missing.length) incomplete.push({ entry: r.entry, fields: r.entry.missing, occurrences });
	}
	const conflicts = lib.conflicts().map((c) => ({ ...c, occurrences: occ.get(c.key) ?? [] }));
	const citedUids = new Set<string>();
	for (const key of occ.keys()) {
		const r = lib.resolve(key);
		if (r.status === 'ok') citedUids.add(r.entry.uid);
		else if (r.status === 'conflict') r.candidates.forEach((e) => citedUids.add(e.uid));
	}
	const orphans = all ? [] : lib.entries.filter((e) => !citedUids.has(e.uid));
	return { notes: notes.length, citations, missing, conflicts, duplicateDois: lib.duplicateDois(), incomplete, orphans, sourceProblems: lib.problems };
}

/** Merges citations from several notes. Records sharing a DOI under different keys are listed once. */
export function mergeNotes(lib: Library, notes: NoteText[], narrative = true): { clusters: Cluster[]; extra: string[]; merged: { kept: string; dropped: string; doi: string }[] } {
	const clusters: Cluster[] = [];
	const extra: string[] = [];
	const byDoi = new Map<string, string>();
	const alias = new Map<string, string>();
	const merged: { kept: string; dropped: string; doi: string }[] = [];
	const canon = (key: string): string => {
		const a = alias.get(key); if (a) return a;
		const r = lib.resolve(key);
		if (r.status !== 'ok') return key;
		const doi = normalizeDoi(r.entry.csl.DOI);
		if (!doi) return key;
		const kept = byDoi.get(doi);
		if (!kept) { byDoi.set(doi, key); return key; }
		if (kept !== key) { alias.set(key, kept); merged.push({ kept, dropped: key, doi }); }
		return kept;
	};
	for (const n of notes) {
		const s = scanNote(lib, n.text, narrative);
		for (const c of s.clusters) clusters.push({ ...c, id: 'm' + clusters.length, items: c.items.map((it) => ({ ...it, key: canon(it.key) })) });
		for (const k of s.extra) extra.push(k === '*' ? k : canon(k));
	}
	return { clusters, extra, merged };
}

export function healthMarkdown(r: HealthReport, scope: string): string {
	const L: string[] = ['# Citation health: ' + scope, '', r.notes + ' notes, ' + r.citations + ' citations.', ''];
	const link = (o: Occurrence) => '[[' + o.path.replace(/\.md$/, '') + ']] line ' + (o.line + 1);
	const sec = (t: string, rows: string[]) => { L.push('## ' + t + ' (' + rows.length + ')', '', ...(rows.length ? rows : ['None.']), ''); };
	sec('Missing citations', r.missing.map((m) => '- `@' + m.key + '` — ' + m.occurrences.map(link).join(', ') + (m.suggestions.length ? ' (did you mean ' + m.suggestions.map((s) => '`@' + s.key + '`').join(', ') + '?)' : '')));
	sec('Duplicate citekeys', r.conflicts.map((c) => '- `@' + c.key + '` — ' + c.candidates.map((e) => e.source.label + (e.line ? ':' + e.line : '')).join(', ') + (c.chosen ? ' (resolved)' : ' (unresolved)')));
	sec('Duplicate DOIs', r.duplicateDois.map((d) => '- ' + d.doi + ' — ' + d.entries.map((e) => '`@' + e.key + '`').join(', ')));
	sec('Incomplete records', r.incomplete.map((i) => '- `@' + i.entry.key + '` — missing ' + i.fields.join(', ')));
	sec('Uncited records', r.orphans.map((e) => '- `@' + e.key + '` — ' + (stripMarkup(e.csl.title) || '(no title)')));
	return L.join('\n');
}
