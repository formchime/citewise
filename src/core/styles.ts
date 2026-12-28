// CSL styles bundled with Citewise (CC BY-SA 3.0, citation-style-language/styles).
import apa from '../../assets/apa.csl';
import mla from '../../assets/modern-language-association.csl';
import chicagoAD from '../../assets/chicago-author-date.csl';
import chicagoNB from '../../assets/chicago-notes-bibliography.csl';
import ieee from '../../assets/ieee.csl';
import enUS from '../../assets/locales-en-US.xml';

export interface StyleDef { id: string; label: string; short: string; xml: string; heading: string; pro: boolean; custom?: boolean }

export const BUILTIN_STYLES: StyleDef[] = [
	{ id: 'apa', label: 'APA 7th edition', short: 'APA 7', xml: apa, heading: 'References', pro: false },
	{ id: 'mla', label: 'MLA 9th edition', short: 'MLA 9', xml: mla, heading: 'Works Cited', pro: true },
	{ id: 'chicago-author-date', label: 'Chicago 18th (author-date)', short: 'Chicago A-D', xml: chicagoAD, heading: 'References', pro: true },
	{ id: 'chicago-notes', label: 'Chicago 18th (notes and bibliography)', short: 'Chicago notes', xml: chicagoNB, heading: 'Bibliography', pro: true },
	{ id: 'ieee', label: 'IEEE', short: 'IEEE', xml: ieee, heading: 'References', pro: true },
];
export const LOCALE_EN_US = enUS;

export function builtinStyle(id: string | undefined): StyleDef | undefined {
	if (!id) return undefined;
	const k = id.toLowerCase().replace(/\.csl$/, '').split('/').pop()!;
	const alias: Record<string, string> = { 'apa-7': 'apa', apa7: 'apa', 'modern-language-association': 'mla', 'mla-9': 'mla', chicago: 'chicago-author-date', 'chicago-notes-bibliography': 'chicago-notes' };
	return BUILTIN_STYLES.find((s) => s.id === (alias[k] ?? k));
}

export function inspectCsl(xml: string): { title: string; id: string; parent?: string } {
	if (!/<style[\s>]/.test(xml) || !xml.includes('http://purl.org/net/xbiblio/csl')) throw new Error('This file is not a CSL style.');
	const title = /<title[^>]*>([^<]*)<\/title>/.exec(xml)?.[1]?.trim() || 'Custom style';
	const id = /<id[^>]*>([^<]*)<\/id>/.exec(xml)?.[1]?.trim() || '';
	if (!/<citation[\s>]/.test(xml)) {
		const parent = /<link[^>]*href="([^"]+)"[^>]*rel="independent-parent"/.exec(xml)?.[1] ?? /<link[^>]*rel="independent-parent"[^>]*href="([^"]+)"/.exec(xml)?.[1];
		if (parent) return { title, id, parent };
		throw new Error('This CSL style has no <citation> section.');
	}
	return { title, id };
}

export function customStyle(path: string, xml: string): StyleDef {
	const info = inspectCsl(xml);
	let body = xml;
	if (info.parent) {
		const p = builtinStyle(info.parent);
		if (!p) throw new Error('"' + info.title + '" is a dependent style. Load its parent style instead: ' + info.parent);
		body = p.xml;
	}
	return { id: 'custom:' + path, label: info.title, short: info.title.length > 22 ? info.title.slice(0, 21) + '…' : info.title, xml: body, heading: 'References', pro: true, custom: true };
}
