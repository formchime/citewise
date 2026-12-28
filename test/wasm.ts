import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const r = (p: string) => new Uint8Array(readFileSync(fileURLToPath(new URL('../node_modules/' + p, import.meta.url))));
export const BIB_WASM = r('@retorquere/bibtex-parser/dist/bibtex_parser_bg.wasm');
export const SQL_WASM = r('sql.js/dist/sql-wasm-browser.wasm');
