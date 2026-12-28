import { describe, expect, it } from 'vitest';
import { lib } from './helpers';
import { findCitations } from '../src/core/citations';
import { CompileCache, Compiled, clearEngineCache, compile, engineStats } from '../src/core/engine';
import { Library } from '../src/core/library';
import { BUILTIN_STYLES } from '../src/core/styles';

const L = lib();
const cites = (md: string, l: Library = L) => findCitations(md, { known: (k) => l.candidates(k).length > 0 });
const view = (c: Compiled) => JSON.stringify({
	note: c.isNote, layout: c.layout,
	clusters: c.clusters.map((x) => [x.cluster.id, x.segs, x.noteIndex, x.lead]),
	bib: c.bibliography.map((b) => [b.key, b.marker, b.segs]),
	omitted: c.omitted.map((e) => e.key), unresolved: c.unresolved.map((u) => u.key),
});

describe('engine reuse', () => {
	const keys = L.keys().slice(0, 24);
	const all = keys.map((k, i) => (i % 3 ? '[@' + k + ', p. ' + (i + 1) + ']' : '@' + k)).join(' ');
	const docs: [string, string[]][] = [
		[all, []],
		['[@kahneman2011; @clemen2001, p. 3] then [@kahneman2011] and @burns2022', []],
		['[@kahneman2011; @clemen2001, p. 3] then [@kahneman2011] and @burns2022', []],
		['', ['kahneman2011', 'clemen2001']],
		['[@wang2021]', ['*']],
		['no citations', []],
		['[@notitle2001] [@noyear] [@noauthor2015] [@ghost]', []],
	];
	for (const s of BUILTIN_STYLES) {
		it('reused ' + s.id + ' engine matches a fresh engine', () => {
			const fresh = docs.map(([md, extra], i) => { if (i === 2) return ''; clearEngineCache(); return view(compile(L, cites(md), s, extra)); });
			fresh[2] = fresh[1];
			clearEngineCache();
			const before = engineStats.created;
			const reused = docs.map(([md, extra]) => view(compile(L, cites(md), s, extra)));
			expect(engineStats.created - before).toBe(1);
			expect(reused).toEqual(fresh);
		});
	}
	it('does not leak records between libraries', () => {
		const other = lib('@book{kahneman2011, author={Other, Ann}, title={Different}, year={1990}, publisher={P}}');
		compile(L, cites('[@kahneman2011]'), BUILTIN_STYLES[0]);
		const c = compile(other, cites('[@kahneman2011]', other), BUILTIN_STYLES[0]);
		expect(c.clusters[0].segs.map((x) => x.text).join('')).toBe('(Other, 1990)');
	});
});

describe('compile cache', () => {
	it('reuses formatting when only surrounding text changes and refreshes offsets', () => {
		const cache = new CompileCache();
		const a = cache.get(L, cites('[@kahneman2011] [@ghost]'), BUILTIN_STYLES[0]);
		const n = engineStats.cached;
		const b = cache.get(L, cites('Intro\n\n[@kahneman2011] more [@ghost]'), BUILTIN_STYLES[0]);
		expect(engineStats.cached).toBe(n + 1);
		expect(view(b)).toBe(view(a));
		expect(b.clusters[0].cluster.from).toBe(7);
		expect(b.clusters[0].cluster.line).toBe(2);
		expect(b.unresolved[0].cluster).toBe(b.clusters[1].cluster);
		expect(a.clusters[0].cluster.from).toBe(0);
	});
	it('recomputes when citations, style, or library change', () => {
		const cache = new CompileCache();
		cache.get(L, cites('[@kahneman2011]'), BUILTIN_STYLES[0]);
		const n = engineStats.cached;
		cache.get(L, cites('[@kahneman2011, p. 2]'), BUILTIN_STYLES[0]);
		cache.get(L, cites('[@kahneman2011]'), BUILTIN_STYLES[1]);
		cache.get(L, cites('[@kahneman2011]'), BUILTIN_STYLES[0], ['clemen2001']);
		const other = lib();
		cache.get(other, cites('[@kahneman2011]', other), BUILTIN_STYLES[0]);
		expect(engineStats.cached).toBe(n);
	});
});
