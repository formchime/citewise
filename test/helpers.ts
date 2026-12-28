import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseBibtex } from '../src/core/bibtex';
import { Library } from '../src/core/library';
import type { SourceInfo, SourceKind } from '../src/core/model';
export const fx = (n: string) => fileURLToPath(new URL('./fixtures/' + n, import.meta.url));
export const src = (path: string, kind: SourceKind = 'bibtex'): SourceInfo => ({ path, kind, absPath: path, label: path });
export const bibText = () => readFileSync(fx('library.bib'), 'utf8');
export function lib(text = bibText()): Library { const p = parseBibtex(text, src('library.bib')); return new Library(p.entries, p.problems); }
