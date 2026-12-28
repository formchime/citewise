import type { Compiled } from './engine';
import { toMarkdown } from './engine';
import type { CslItem } from './model';

export function bibliographyMarkdown(c: Compiled, o: { heading?: boolean; flags?: boolean; notes?: boolean } = {}): string {
	const L: string[] = [];
	if (o.notes && c.isNote) {
		L.push('## Notes', '');
		for (const cl of c.clusters) if (cl.noteIndex) L.push(cl.noteIndex + '. ' + toMarkdown(cl.segs));
		L.push('');
	}
	if (o.heading !== false) L.push('## ' + c.style.heading, '');
	for (const b of c.bibliography) {
		let s = (b.marker ? b.marker.replace(/^\[/, '\\[') + ' ' : '') + toMarkdown(b.segs);
		if (o.flags !== false && b.missing.length) s += ' ⚠ missing ' + b.missing.join(', ');
		L.push(s, '');
	}
	return L.join('\n').trimEnd() + '\n';
}

export function cslJsonExport(c: Compiled): string {
	// Records a style leaves out of its printed list are still part of the data export.
	const items: CslItem[] = [...c.bibliography.map((b) => b.entry), ...c.omitted].map((e) => ({ ...e.csl, id: e.key, 'citation-key': e.key }));
	return JSON.stringify(items, null, 2) + '\n';
}

export function safeName(s: string): string {
	return s.replace(/[\\/:*?"<>|#^[\]]/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 120) || 'untitled';
}

/** Returns a path that does not exist yet. */
export function freePath(path: string, exists: (p: string) => boolean): string {
	if (!exists(path)) return path;
	const dot = path.lastIndexOf('.');
	const stem = dot > path.lastIndexOf('/') ? path.slice(0, dot) : path, ext = path.slice(stem.length);
	for (let i = 2; ; i++) { const p = stem + ' ' + i + ext; if (!exists(p)) return p; }
}
