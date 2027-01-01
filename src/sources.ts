import { promises as fs } from 'fs';
import * as path from 'path';
import * as os from 'os';
import { parseBibtex } from './core/bibtex';
import { parseCslJson } from './core/csljson';
import { ParsedSource, SourceInfo, SourceKind, SourceSpec } from './core/model';
import { readZotero } from './core/zotero';

export function kindOf(p: string): SourceKind | null {
	const l = p.toLowerCase();
	if (/\.(bib|bibtex|biblatex)$/.test(l)) return 'bibtex';
	if (/\.(json|csljson)$/.test(l)) return 'csljson';
	if (/\.(sqlite|sqlite3|db)$/.test(l) || /zotero\.sqlite\.bak\d*$/.test(l)) return 'zotero';
	return null;
}

export function expandHome(p: string): string {
	return p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? path.join(os.homedir(), p.slice(1)) : p;
}

export function resolveSource(spec: SourceSpec, vaultRoot: string): SourceInfo {
	const raw = expandHome(spec.path.trim());
	const absPath = path.isAbsolute(raw) ? path.normalize(raw) : path.join(vaultRoot, raw);
	const rel = path.relative(vaultRoot, absPath);
	const inside = rel && !rel.startsWith('..') && !path.isAbsolute(rel);
	return { ...spec, absPath, vaultPath: inside ? rel.split(path.sep).join('/') : undefined, label: path.basename(absPath) };
}

export function readableFsError(err: unknown, p: string): string {
	const code = (err as { code?: string })?.code;
	if (code === 'ENOENT') return 'File not found: ' + p;
	if (code === 'EACCES' || code === 'EPERM') return 'Permission denied while reading ' + p;
	if (code === 'EISDIR') return p + ' is a folder. Choose a file inside it.';
	if (code === 'EBUSY') return p + ' is locked by another program. Close it or use a copy.';
	return 'Could not read ' + p + ': ' + String((err as Error)?.message ?? err);
}

export async function readText(abs: string): Promise<string> {
	const buf = await fs.readFile(abs);
	if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
	if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
	try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}

export async function signature(abs: string): Promise<string> {
	const one = async (p: string) => { try { const s = await fs.stat(p); return s.size + ':' + s.mtimeMs; } catch { return '-'; } };
	return (await one(abs)) + '|' + (await one(abs + '-wal'));
}

export async function loadSource(info: SourceInfo, zoteroLibrary: 'all' | 'user'): Promise<ParsedSource> {
	try {
		if (info.kind === 'zotero') {
			let bytes: Uint8Array, wal: Uint8Array | undefined;
			// Retry if the files change while being copied.
			for (let i = 0; ; i++) {
				const before = await signature(info.absPath);
				bytes = new Uint8Array(await fs.readFile(info.absPath));
				try { wal = new Uint8Array(await fs.readFile(info.absPath + '-wal')); } catch { wal = undefined; }
				if (i >= 2 || before === (await signature(info.absPath))) break;
				await new Promise((r) => window.setTimeout(r, 150));
			}
			return await readZotero(bytes, wal, info, { library: zoteroLibrary, dataDir: path.dirname(info.absPath), joinPath: (a: string, b: string) => path.join(a, b) });
		}
		const text = await readText(info.absPath);
		return info.kind === 'bibtex' ? parseBibtex(text, info) : parseCslJson(text, info);
	} catch (err) {
		return { entries: [], problems: [{ source: info.label, fatal: true, message: readableFsError(err, info.absPath) }] };
	}
}

/** Finds the Zotero data directory from Zotero's profile settings, falling back to ~/Zotero. */
export async function detectZotero(): Promise<string | null> {
	const home = os.homedir();
	const roots = process.platform === 'darwin' ? [path.join(home, 'Library/Application Support/Zotero/Profiles')]
		: process.platform === 'win32' ? [path.join(process.env.APPDATA ?? path.join(home, 'AppData/Roaming'), 'Zotero/Zotero/Profiles')]
		: [path.join(home, '.zotero/zotero'), path.join(home, '.var/app/org.zotero.Zotero/.zotero/zotero')];
	const cands: string[] = [];
	for (const r of roots) {
		let dirs: string[] = [];
		try { dirs = await fs.readdir(r); } catch { continue; }
		for (const d of dirs) {
			try {
				const prefs = await fs.readFile(path.join(r, d, 'prefs.js'), 'utf8');
				const m = /"extensions\.zotero\.dataDir",\s*"((?:[^"\\]|\\.)*)"/.exec(prefs);
				if (m) cands.push(path.join(String(JSON.parse('"' + m[1] + '"')), 'zotero.sqlite'));
			} catch { /* next */ }
		}
	}
	cands.push(path.join(home, 'Zotero', 'zotero.sqlite'));
	for (const c of cands) { try { if ((await fs.stat(c)).isFile()) return c; } catch { /* next */ } }
	return null;
}
