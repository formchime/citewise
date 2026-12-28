declare module 'citeproc' {
	export interface CslBibParams {
		hangingindent?: number | boolean; linespacing?: number; entryspacing?: number;
		'second-field-align'?: string | false; maxoffset?: number; entry_ids: string[][];
		bibstart?: string; bibend?: string;
		bibliography_errors?: { index: number; itemID: string; error_code: number }[];
	}
	export interface CslEngine {
		opt: { xclass: string };
		updateItems(ids: string[]): void;
		rebuildProcessorState(citations: object[], mode: string): [string, number, string][];
		makeBibliography(): [CslBibParams, string[]] | false;
		setOutputFormat(f: string): void;
		restoreProcessorState(citations: object[]): unknown;
		tmp: Record<string, unknown>;
	}
	const CSL: { Engine: new (sys: object, styleXml: string, lang?: string, forceLang?: boolean) => CslEngine };
	export default CSL;
}
declare module '*.csl' { const s: string; export default s; }
declare module '*.xml' { const s: string; export default s; }
declare module 'citewise-wasm/*' { const b: Uint8Array; export default b; }
declare module 'sql.js/dist/sql-wasm-browser.js' {
	import initSqlJs from 'sql.js';
	export default initSqlJs;
}
