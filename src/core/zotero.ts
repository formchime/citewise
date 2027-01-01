import initSqlJs from 'sql.js/dist/sql-wasm-browser.js';
import type { Database, SqlJsStatic, SqlValue } from 'sql.js';
import { SQL_WASM as wasm } from './wasm';
import { anyDate, isoDate } from './dates';
import { CslDate, CslItem, CslName, Entry, ParsedSource, SourceInfo, SourceProblem, generateKey, makeEntry, validKey } from './model';
import { applyWal } from './wal';
import { ZOTERO_CSL } from './zoteroMap';

let sqlPromise: Promise<SqlJsStatic> | null = null;
function sql(): Promise<SqlJsStatic> {
	if (!sqlPromise) {
		const bin = wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer;
		sqlPromise = initSqlJs({ wasmBinary: bin }).catch((e) => { sqlPromise = null; throw e; });
	}
	return sqlPromise;
}

const TYPE_MAP = new Map<string, string>();
for (const [csl, zs] of Object.entries(ZOTERO_CSL.types)) for (const z of zs) TYPE_MAP.set(z, csl);
const NON_REGULAR = new Set(['note', 'attachment', 'annotation']);

type Row = Record<string, SqlValue>;
function rows(db: Database, q: string): Row[] {
	const st = db.prepare(q);
	const out: Row[] = [];
	try { while (st.step()) out.push(st.getAsObject()); } finally { st.free(); }
	return out;
}
const str = (v: SqlValue | undefined): string => (v === null || v === undefined ? '' : v instanceof Uint8Array ? new TextDecoder().decode(v) : String(v));

export function zoteroDate(raw: string): CslDate | undefined {
	const s = raw.trim();
	if (!s) return undefined;
	const m = /^(-?\d{4})-(\d{2})-(\d{2})(?: (.*))?$/s.exec(s);
	if (m) {
		const orig = (m[4] ?? '').trim();
		const q = /^"(.*)"$/.exec(orig);
		if (q) return { literal: q[1] };
		if (orig.includes('/')) { const r = isoDate(orig); if (r) return r; }
		const y = parseInt(m[1], 10);
		if (y === 0) return orig ? anyDate(orig) : undefined;
		const parts = [y];
		if (+m[2]) { parts.push(+m[2]); if (+m[3]) parts.push(+m[3]); }
		return { 'date-parts': [parts] };
	}
	const ts = /^(\d{4})-(\d{2})-(\d{2})[ T]/.exec(s);
	if (ts) return { 'date-parts': [[+ts[1], +ts[2], +ts[3]]] };
	return anyDate(s);
}

const PARTICLES = /^(?:(?:van|von|de|der|den|del|della|di|da|du|des|la|le|dos|das|ten|ter|af|av|bin|ibn|al|el|zu|zur|vom)\s+)+/i;
function zName(first: string, last: string, mode: number): CslName | null {
	if (!first && !last) return null;
	if (mode === 1 && last && !first) return { literal: last };
	const n: CslName = { family: last, given: first };
	if (last && first) {
		if (last.length > 1 && last.startsWith('"') && last.endsWith('"')) n.family = last.slice(1, -1);
		else {
			const p = PARTICLES.exec(last);
			if (p && p[0].length < last.length && p[0][0] === p[0][0].toLowerCase()) {
				n['non-dropping-particle'] = p[0].trim();
				n.family = last.slice(p[0].length);
			}
		}
	}
	return n;
}

export function htmlToText(html: string): string {
	return html
		.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h[1-6]|li)>/gi, '\n').replace(/<li[^>]*>/gi, '- ')
		.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
		.replace(/\n{3,}/g, '\n\n').trim();
}

export interface ZoteroOptions { library?: 'all' | 'user'; dataDir?: string; joinPath?: (a: string, b: string) => string }

export async function readZotero(bytes: Uint8Array, wal: Uint8Array | undefined, source: SourceInfo, opts: ZoteroOptions = {}): Promise<ParsedSource> {
	const problems: SourceProblem[] = [];
	const head = new TextDecoder().decode(bytes.subarray(0, 15));
	if (head !== 'SQLite format 3') return { entries: [], problems: [{ source: source.label, fatal: true, message: 'This is not a Zotero database (zotero.sqlite).' }] };
	let db: Database | null = null;
	try {
		const SQL = await sql();
		db = new SQL.Database(applyWal(bytes, wal));
		db.run('PRAGMA query_only = ON');
		const tables = new Set(rows(db, "SELECT name FROM sqlite_master WHERE type IN ('table','view')").map((r) => str(r.name)));
		for (const t of ['items', 'itemData', 'itemDataValues', 'itemTypes', 'fields']) {
			if (!tables.has(t)) return { entries: [], problems: [{ source: source.label, fatal: true, message: 'This SQLite file is not a Zotero library (missing table "' + t + '").' }] };
		}
		const pick = (a: string, b: string) => (tables.has(a) ? a : b);
		const typesT = pick('itemTypesCombined', 'itemTypes');
		const fieldsT = pick('fieldsCombined', 'fields');
		const baseT = pick('baseFieldMappingsCombined', 'baseFieldMappings');

		const typeName = new Map<number, string>();
		for (const r of rows(db, 'SELECT itemTypeID, typeName FROM ' + typesT)) typeName.set(+r.itemTypeID!, str(r.typeName));
		const fieldName = new Map<number, string>();
		for (const r of rows(db, 'SELECT fieldID, fieldName FROM ' + fieldsT)) fieldName.set(+r.fieldID!, str(r.fieldName));
		const baseOf = new Map<string, string>();
		if (tables.has(baseT)) for (const r of rows(db, 'SELECT itemTypeID, baseFieldID, fieldID FROM ' + baseT)) {
			const b = fieldName.get(+r.baseFieldID!), f = fieldName.get(+r.fieldID!);
			if (b && f) baseOf.set(String(r.itemTypeID) + ':' + f, b);
		}
		const deleted = new Set<number>();
		if (tables.has('deletedItems')) for (const r of rows(db, 'SELECT itemID FROM deletedItems')) deleted.add(+r.itemID!);

		const libs = new Map<number, string>();
		if (tables.has('libraries')) for (const r of rows(db, 'SELECT libraryID, type FROM libraries')) libs.set(+r.libraryID!, str(r.type));
		const groups = new Map<number, { id: number; name: string }>();
		if (tables.has('groups')) for (const r of rows(db, 'SELECT groupID, libraryID, name FROM groups')) groups.set(+r.libraryID!, { id: +r.groupID!, name: str(r.name) });

		interface ZItem { id: number; typeId: number; type: string; key: string; lib: number; f: Record<string, string>; creators: { t: string; n: CslName }[]; tags: string[]; cols: string[]; notes: string[]; att: string[] }
		const all = new Map<number, ZItem>();
		for (const r of rows(db, 'SELECT itemID, itemTypeID, libraryID, key FROM items')) {
			const id = +r.itemID!, lib = +r.libraryID!;
			if (deleted.has(id)) continue;
			const lt = libs.get(lib) ?? 'user';
			if (lt !== 'user' && lt !== 'group') continue;
			if (opts.library === 'user' && lt !== 'user') continue;
			const typeId = +r.itemTypeID!;
			all.set(id, { id, typeId, type: typeName.get(typeId) ?? 'document', key: str(r.key), lib, f: {}, creators: [], tags: [], cols: [], notes: [], att: [] });
		}
		for (const r of rows(db, 'SELECT d.itemID, d.fieldID, v.value FROM itemData d JOIN itemDataValues v ON v.valueID = d.valueID')) {
			const it = all.get(+r.itemID!);
			if (!it) continue;
			const fn = fieldName.get(+r.fieldID!);
			if (!fn) continue;
			const v = str(r.value);
			it.f[fn] = v;
			const b = baseOf.get(it.typeId + ':' + fn);
			if (b && !it.f[b]) it.f[b] = v;
		}
		if (tables.has('itemCreators') && tables.has('creators')) {
			const ct = new Map<number, string>();
			for (const r of rows(db, 'SELECT creatorTypeID, creatorType FROM creatorTypes')) ct.set(+r.creatorTypeID!, str(r.creatorType));
			for (const r of rows(db, 'SELECT ic.itemID, ic.creatorTypeID, c.firstName, c.lastName, c.fieldMode FROM itemCreators ic JOIN creators c ON c.creatorID = ic.creatorID ORDER BY ic.itemID, ic.orderIndex')) {
				const it = all.get(+r.itemID!);
				if (!it) continue;
				const n = zName(str(r.firstName), str(r.lastName), +(r.fieldMode ?? 0));
				if (n) it.creators.push({ t: ct.get(+r.creatorTypeID!) ?? 'author', n });
			}
		}
		if (tables.has('itemTags') && tables.has('tags')) for (const r of rows(db, 'SELECT it.itemID, t.name FROM itemTags it JOIN tags t ON t.tagID = it.tagID')) all.get(+r.itemID!)?.tags.push(str(r.name));
		if (tables.has('collections') && tables.has('collectionItems')) {
			const cols = new Map<number, { name: string; parent: number }>();
			for (const r of rows(db, 'SELECT collectionID, collectionName, parentCollectionID FROM collections')) cols.set(+r.collectionID!, { name: str(r.collectionName), parent: +(r.parentCollectionID ?? 0) });
			const pathOf = (id: number) => { const p: string[] = []; let c = cols.get(id), guard = 0; while (c && guard++ < 50) { p.unshift(c.name); c = cols.get(c.parent); } return p.join('/'); };
			for (const r of rows(db, 'SELECT collectionID, itemID FROM collectionItems')) all.get(+r.itemID!)?.cols.push(pathOf(+r.collectionID!));
		}
		if (tables.has('itemNotes')) for (const r of rows(db, 'SELECT itemID, parentItemID, note FROM itemNotes WHERE parentItemID IS NOT NULL')) {
			if (deleted.has(+r.itemID!)) continue;
			const t = htmlToText(str(r.note));
			if (t) all.get(+r.parentItemID!)?.notes.push(t);
		}
		if (tables.has('itemAttachments')) for (const r of rows(db, 'SELECT itemID, parentItemID, path FROM itemAttachments WHERE parentItemID IS NOT NULL')) {
			const child = all.get(+r.itemID!), parent = all.get(+r.parentItemID!);
			const p = str(r.path);
			if (!child || !parent || !p) continue;
			if (p.startsWith('storage:') && opts.dataDir && opts.joinPath) parent.att.push(opts.joinPath(opts.joinPath(opts.joinPath(opts.dataDir, 'storage'), child.key), p.slice(8)));
			else if (!p.startsWith('attachments:') && !p.startsWith('storage:')) parent.att.push(p);
		}

		const entries: Entry[] = [];
		const generated: Entry[] = [];
		const used = new Set<string>();
		const unknownTypes = new Set<string>();
		const pendingGen: { it: ZItem; c: CslItem }[] = [];
		const finish = (it: ZItem, c: CslItem, key: string, origin: 'native' | 'extra' | 'generated'): Entry => {
			c.id = key;
			c['citation-key'] = key;
			const g = groups.get(it.lib);
			return makeEntry({
				uid: source.path + '#' + it.lib + '/' + it.key, key, csl: c, source, tags: it.tags,
				collections: g ? [g.name, ...it.cols] : it.cols,
				zotero: { itemKey: it.key, libraryId: it.lib, groupId: g?.id, notes: it.notes, attachments: it.att, keyOrigin: origin },
			});
		};
		for (const it of all.values()) {
			if (NON_REGULAR.has(it.type)) continue;
			let type = TYPE_MAP.get(it.type);
			if (!type) { unknownTypes.add(it.type); type = 'document'; }
			const c: CslItem = { id: '', type };
			const eventPlace = ['audioRecording', 'presentation', 'videoRecording'].includes(it.type);
			for (const [v, fields0] of Object.entries(ZOTERO_CSL.fields.text)) {
				if (v === 'shortTitle' || v === 'note' || v === 'citation-key') continue;
				let fields = fields0;
				if (eventPlace && v === 'event-place') fields = ['eventPlace', 'place'];
				if (eventPlace && v === 'publisher-place') continue;
				for (const f of fields) {
					let val = it.f[f];
					if (!val) continue;
					if (f === 'ISBN') val = /^(?:97[89]-?)?(?:\d-?){9}[\dx](?!-)\b/i.exec(val)?.[0] ?? val;
					if (val.length > 1 && val[0] === '"' && val.indexOf('"', 1) === val.length - 1) val = val.slice(1, -1);
					c[v === 'journalAbbreviation' ? 'container-title-short' : v] = val;
					break;
				}
			}
			for (const [v, f] of Object.entries(ZOTERO_CSL.fields.date)) {
				const raw = it.f[f];
				if (!raw) continue;
				const d = zoteroDate(raw);
				if (d) c[v] = d;
			}
			const primary = ZOTERO_CSL.primary[it.type] ?? 'author';
			for (const cr of it.creators) {
				const cv = ZOTERO_CSL.names[cr.t] ?? (cr.t === primary ? 'author' : undefined);
				if (!cv) continue;
				let names = c[cv];
				if (!Array.isArray(names)) { names = []; c[cv] = names; }
				(names as CslName[]).push(cr.n);
			}
			let extraKey = '';
			if (it.f.extra) {
				const rest: string[] = [];
				for (const line of it.f.extra.split(/\r?\n/)) {
					const m = /^\s*([A-Za-z][A-Za-z _-]*?)\s*:\s*(.+?)\s*$/.exec(line);
					const name = m?.[1].toLowerCase().replace(/[ _]+/g, '-');
					if (m && (name === 'citation-key' || name === 'bibtex')) { extraKey ||= m[2]; continue; }
					if (m && name === 'doi' && !c.DOI) { c.DOI = m[2]; continue; }
					if (m && name === 'type' && TYPE_MAP.has(m[2])) { c.type = TYPE_MAP.get(m[2])!; continue; }
					if (m && name === 'type' && ZOTERO_CSL.types[m[2]]) { c.type = m[2]; continue; }
					if (m && name === 'original-date' && !c['original-date']) { const d = anyDate(m[2]); if (d) { c['original-date'] = d; continue; } }
					rest.push(line);
				}
				const note = rest.join('\n').trim();
				if (note) c.note = note;
			}
			const native = (it.f.citationKey ?? '').trim();
			const key = native || extraKey;
			if (key) {
				if (!validKey(key)) problems.push({ source: source.label, message: 'Citekey "' + key + '" contains characters that citation syntax cannot carry.' });
				used.add(key);
				entries.push(finish(it, c, key, native ? 'native' : 'extra'));
			} else pendingGen.push({ it, c });
		}
		// Generated keys are assigned in item order so they stay stable as the library grows.
		pendingGen.sort((a, b) => a.it.id - b.it.id);
		for (const { it, c } of pendingGen) {
			const base = generateKey(c, it.key.toLowerCase());
			let key = base, i = 0;
			while (used.has(key)) { key = base + String.fromCharCode(97 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : ''); i++; }
			used.add(key);
			generated.push(finish(it, c, key, 'generated'));
		}
		for (const t of unknownTypes) problems.push({ source: source.label, message: 'Unknown Zotero item type "' + t + '" is formatted as a generic document.' });
		return { entries: [...entries, ...generated], problems };
	} catch (err) {
		return { entries: [], problems: [{ source: source.label, fatal: true, message: 'Could not read the Zotero database: ' + String((err as Error)?.message ?? err) }] };
	} finally {
		db?.close();
	}
}
