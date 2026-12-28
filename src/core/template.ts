import { CslName, Entry, nameText, primaryNames, shortAuthors, stripMarkup, yearOf } from './model';

export const TEMPLATE_FIELDS = ['citekey', 'title', 'authors', 'year', 'type', 'container', 'publisher', 'doi', 'url', 'tags', 'collections', 'abstract', 'citation', 'reference', 'notes', 'attachments', 'source'] as const;
export type TemplateField = typeof TEMPLATE_FIELDS[number];

export const DEFAULT_TEMPLATE = `---
citekey: "{{citekey}}"
title: "{{title|yaml}}"
authors: {{authors|list}}
year: {{year}}
type: {{type}}
doi: "{{doi}}"
tags: {{tags|list}}
---
# {{title}}

{{reference}}

{{#abstract}}
## Abstract

{{abstract}}
{{/abstract}}
{{#notes}}
## Zotero notes

{{notes}}
{{/notes}}
## Notes

`;

export function templateValues(e: Entry, reference: string, citation: string): Record<TemplateField, string | string[]> {
	const c = e.csl;
	return {
		citekey: e.key,
		title: stripMarkup(c.title) || '[Untitled: ' + e.key + ']',
		authors: primaryNames(c).map((n: CslName) => nameText(n)),
		year: yearOf(c),
		type: c.type,
		container: stripMarkup(c['container-title']),
		publisher: stripMarkup(c.publisher),
		doi: String(c.DOI ?? ''),
		url: String(c.URL ?? ''),
		tags: e.tags,
		collections: e.collections,
		abstract: stripMarkup(c.abstract),
		citation,
		reference,
		notes: (e.zotero?.notes ?? []).join('\n\n---\n\n'),
		attachments: e.zotero?.attachments ?? [],
		source: e.source.label,
	};
}

const yamlStr = (s: string) => JSON.stringify(s).slice(1, -1);

export function renderTemplate(tpl: string, e: Entry, reference: string, citation: string, enabled?: readonly string[]): string {
	const v = templateValues(e, reference, citation) as Record<string, string | string[]>;
	v.author = shortAuthors(e.csl);
	v.date = new Date().toISOString().slice(0, 10);
	const on = (k: string) => !enabled || k === 'citekey' || !(TEMPLATE_FIELDS as readonly string[]).includes(k) || enabled.includes(k);
	const val = (k: string) => (on(k) ? v[k] ?? '' : '');
	const has = (k: string) => { const x = val(k); return Array.isArray(x) ? x.length > 0 : x !== ''; };
	let out = tpl.replace(/\{\{([#^])(\w+)\}\}\n?([\s\S]*?)\{\{\/\2\}\}\n?/g, (_, op: string, k: string, body: string) => ((op === '#') === has(k) ? body : ''));
	// Drop front-matter lines whose only field is switched off.
	if (enabled) out = out.replace(/^[\w-]+:\s*"?\{\{(\w+)(?:\|\w+)?\}\}"?\s*\n/gm, (line, k: string) => (on(k) ? line : ''));
	out = out.replace(/\{\{\s*(\w+)(?:\|(\w+))?\s*\}\}/g, (all, k: string, f?: string) => {
		if (!(k in v)) return all;
		const x = val(k);
		const arr = Array.isArray(x) ? x : x ? [x] : [];
		const s = arr.join(', ');
		switch (f) {
			case 'list': return '[' + arr.map((a) => JSON.stringify(k === 'tags' ? a.replace(/\s+/g, '-') : a)).join(', ') + ']';
			case 'yaml': return yamlStr(s);
			case 'bullets': return arr.map((a) => '- ' + a).join('\n');
			case 'links': return arr.map((a) => '[[' + a + ']]').join(', ');
			case 'upper': return s.toUpperCase();
			case 'lower': return s.toLowerCase();
			default: return s;
		}
	});
	return out;
}
