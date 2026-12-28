import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { fx, lib, src } from './helpers';
import { parseBibtex } from '../src/core/bibtex';
import { findCitations, formatCite, triggerAt } from '../src/core/citations';
import { parseCslJson } from '../src/core/csljson';
import { buildDocx } from '../src/core/docx';
import { compile, plain } from '../src/core/engine';
import { cslJsonExport, freePath } from '../src/core/exporter';
import { healthCheck, mergeNotes } from '../src/core/health';
import { BUILTIN_STYLES, builtinStyle } from '../src/core/styles';
import { readZotero } from '../src/core/zotero';

const L = lib();
const run = (md: string, style = 'apa') => compile(L, findCitations(md, { known: (k) => L.candidates(k).length > 0 }), builtinStyle(style)!);

describe('BibTeX', () => {
	it('reads the fixture', () => { expect(L.size).toBe(58); expect(L.problems).toEqual([]); });
	it('flags missing fields', () => {
		expect(L.candidates('noauthor2015')[0].missing).toEqual(['author']);
		expect(L.candidates('noyear')[0].missing).toEqual(['year']);
		expect(L.candidates('notitle2001')[0].missing).toEqual(['title']);
	});
	it('keeps publishers whole and decodes accents', () => {
		expect(L.candidates('kahneman2011')[0].csl.publisher).toBe('Farrar, Straus and Giroux');
		expect(L.candidates('muller2018')[0].csl.author![0].family).toBe('Müller');
	});
	it('rejects unusable files', () => {
		expect(parseBibtex('nothing here', src('x.bib')).problems[0].fatal).toBe(true);
		expect(parseBibtex('@article{broken,\n  title = {open\n', src('x.bib')).problems[0].fatal).toBe(true);
	});
});

describe('citations', () => {
	it('parses groups and locators', () => {
		const [c] = findCitations('See [@a; @b, p. 3].');
		expect(c.items.map((i) => i.key)).toEqual(['a', 'b']);
		expect(c.items[1].locator).toBe('3');
	});
	it('ignores code and email', () => { expect(findCitations('`[@a]` and me@example.com\n\n```\n[@b]\n```')).toEqual([]); });
	it('formats and triggers', () => {
		expect(formatCite([{ key: 'a' }, { key: 'b', locator: '3' }])).toBe('[@a; @b, p. 3]');
		expect(triggerAt('x [@a; @ka')).toMatchObject({ query: 'ka', multi: true });
	});
});

describe('engine', () => {
	it('renders every built-in style', () => {
		for (const s of BUILTIN_STYLES) {
			const c = run('[@kahneman2011; @clemen2001, p. 3] and @burns2022', s.id);
			expect(c.bibliography).toHaveLength(3);
			for (const x of c.clusters) expect(plain(x.segs)).not.toContain('NO_PRINTED_FORM');
		}
	});
	it('formats APA', () => { expect(plain(run('[@kahneman2011]').clusters[0].segs)).toBe('(Kahneman, 2011)'); });
	it('reports Chicago notes omissions', () => {
		const c = run('[@notitle2001] [@kahneman2011]', 'chicago-notes');
		expect(c.omitted.map((e) => e.key)).toEqual(['notitle2001']);
		expect(c.bibliography[0].key).toBe('kahneman2011');
		expect(JSON.parse(cslJsonExport(c))).toHaveLength(2);
	});
});

describe('health and export', () => {
	it('finds missing and uncited', () => {
		const r = healthCheck(L, [{ path: 'a.md', text: '[@kahneman2011] [@nope1999]' }]);
		expect(r.missing.map((m) => m.key)).toEqual(['nope1999']);
		expect(r.orphans).toHaveLength(57);
	});
	it('deduplicates merged notes', () => {
		const m = mergeNotes(L, [{ path: 'a.md', text: '[@kahneman2011]' }, { path: 'b.md', text: '[@kahneman2011; @clemen2001]' }]);
		expect(compile(L, m.clusters, BUILTIN_STYLES[0], m.extra).bibliography).toHaveLength(2);
	});
	it('round-trips CSL JSON', () => { expect(parseCslJson(cslJsonExport(run('[@kahneman2011]')), src('x.json', 'csljson')).entries[0].key).toBe('kahneman2011'); });
	it('builds a DOCX', () => { expect(strFromU8(unzipSync(buildDocx(run('[@kahneman2011]')))['word/document.xml'])).toContain('Kahneman'); });
	it('never reuses a path', () => { expect(freePath('a/b.md', (p) => p === 'a/b.md')).toBe('a/b 2.md'); });
});

describe('Zotero', () => {
	it('reads a Zotero 11 database', async () => {
		const r = await readZotero(new Uint8Array(readFileSync(fx('zotero.sqlite'))), undefined, src('zotero.sqlite', 'zotero'));
		expect(r.entries.map((e) => e.key)).toContain('kahneman1979');
	});
});
