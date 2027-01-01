import type { Choices } from './library';
import type { SourceSpec } from './model';
import { DEFAULT_TEMPLATE, TEMPLATE_FIELDS } from './template';

export interface LicenseCache {
	key: string;
	status: 'empty' | 'valid' | 'invalid';
	activationId: string | null;
	lastValidatedAt: number | null;
	lastCheckedAt: number | null;
	expiresAt: number | null;
	lastSeenAt: number | null;
	message: string;
}

export const EMPTY_LICENSE_CACHE: LicenseCache = {
	key: '', status: 'empty', activationId: null, lastValidatedAt: null, lastCheckedAt: null, expiresAt: null, lastSeenAt: null, message: '',
};

export interface CiteSettings {
	sources: SourceSpec[];
	style: string;
	customStyles: string[];
	choices: Choices;
	autocomplete: boolean;
	renderInReading: boolean;
	narrative: boolean;
	zoteroLibrary: 'all' | 'user';
	noteFolder: string;
	noteName: string;
	template: string;
	templatePath: string;
	templateFields: string[];
	exportFolder: string;
	docxFont: string;
	license: LicenseCache;
}

export const DEFAULT_SETTINGS: CiteSettings = {
	sources: [],
	style: 'apa',
	customStyles: [],
	choices: {},
	autocomplete: true,
	renderInReading: true,
	narrative: true,
	zoteroLibrary: 'all',
	noteFolder: 'Literature',
	noteName: '{{citekey}}',
	template: DEFAULT_TEMPLATE,
	templatePath: '',
	templateFields: [...TEMPLATE_FIELDS],
	exportFolder: 'Citewise exports',
	docxFont: 'Times New Roman',
	license: { ...EMPTY_LICENSE_CACHE },
};

export function mergeSettings(saved: unknown): CiteSettings {
	const s = saved && typeof saved === 'object' ? (saved as Partial<CiteSettings>) : {};
	const d = DEFAULT_SETTINGS;
	const str = (k: 'style' | 'noteFolder' | 'noteName' | 'template' | 'templatePath' | 'exportFolder' | 'docxFont'): string => { const v = s[k]; return typeof v === 'string' ? v : d[k]; };
	const bool = (k: 'autocomplete' | 'renderInReading' | 'narrative'): boolean => { const v = s[k]; return typeof v === 'boolean' ? v : d[k]; };
	const strs = (k: 'customStyles' | 'templateFields') => (Array.isArray(s[k]) ? s[k].filter((x) => typeof x === 'string') : [...d[k]]);
	return {
		sources: Array.isArray(s.sources) ? s.sources.filter((x) => x && typeof x.path === 'string' && ['bibtex', 'csljson', 'zotero'].includes(x.kind)).map((x) => ({ path: x.path, kind: x.kind })) : [],
		style: str('style'),
		customStyles: strs('customStyles'),
		choices: s.choices && typeof s.choices === 'object' ? { ...s.choices } : {},
		autocomplete: bool('autocomplete'),
		renderInReading: bool('renderInReading'),
		narrative: bool('narrative'),
		zoteroLibrary: s.zoteroLibrary === 'user' ? 'user' : 'all',
		noteFolder: str('noteFolder'),
		noteName: str('noteName') || d.noteName,
		template: str('template') || DEFAULT_TEMPLATE,
		templatePath: str('templatePath'),
		templateFields: strs('templateFields'),
		exportFolder: str('exportFolder'),
		docxFont: str('docxFont') || d.docxFont,
		license: { ...EMPTY_LICENSE_CACHE, ...(s.license && typeof s.license === 'object' ? s.license : {}) },
	};
}

export function activeSources(s: CiteSettings, pro: boolean): SourceSpec[] {
	if (pro) return s.sources;
	const one = s.sources.find((x) => x.kind !== 'zotero');
	return one ? [one] : [];
}
