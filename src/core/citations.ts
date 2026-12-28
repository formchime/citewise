export interface CiteItem {
	key: string;
	prefix?: string;
	suffix?: string;
	locator?: string;
	label?: string;
	suppressAuthor?: boolean;
	/** Offsets of the key inside the note. */
	from: number;
	to: number;
}
export interface Cluster {
	id: string;
	from: number;
	to: number;
	line: number;
	items: CiteItem[];
	narrative: boolean;
	raw: string;
}

const KEY = '[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_]|[:.#$%&\\-+?<>~/](?=[\\p{L}\\p{N}_]))*';

const LOCATORS: [string, string[]][] = [
	['page', ['pages', 'page', 'pp.', 'pp', 'p.', 'p', '頁', '页']],
	['chapter', ['chapters', 'chapter', 'chaps.', 'chap.', 'chs.', 'ch.', 'chap', 'ch']],
	['section', ['sections', 'section', 'secs.', 'sec.', '§§', '§', 'sec']],
	['paragraph', ['paragraphs', 'paragraph', 'paras.', 'para.', '¶¶', '¶', 'para']],
	['figure', ['figures', 'figure', 'figs.', 'fig.', 'fig']],
	['table', ['tables', 'table', 'tbl.', 'tab.']],
	['volume', ['volumes', 'volume', 'vols.', 'vol.', 'vol']],
	['line', ['lines', 'line', 'll.', 'l.']],
	['note', ['notes', 'note', 'nn.', 'n.']],
	['verse', ['verses', 'verse', 'vv.', 'v.']],
	['book', ['books', 'book', 'bk.']],
	['column', ['columns', 'column', 'cols.', 'col.']],
	['folio', ['folios', 'folio', 'fol.', 'ff.', 'f.']],
	['issue', ['issues', 'issue', 'nos.', 'no.']],
	['opus', ['opera', 'opus', 'opp.', 'op.']],
	['part', ['parts', 'part', 'pts.', 'pt.']],
	['sub-verbo', ['s.vv.', 's.v.']],
	['equation', ['equations', 'equation', 'eqs.', 'eq.']],
	['timestamp', ['timestamp', 'time']],
	['appendix', ['appendices', 'appendix', 'app.']],
	['article-locator', ['articles', 'article', 'art.']],
	['act', ['act']], ['scene', ['scene', 'sc.']], ['canon', ['canon']], ['rule', ['rule']], ['title-locator', ['title']],
];
const LOC_INDEX = LOCATORS.flatMap(([label, forms]) => forms.map((f) => ({ label, f }))).sort((a, b) => b.f.length - a.f.length);
const LOC_VALUE = '(?:\\{[^}]+\\}|[\\p{N}ivxlcdmIVXLCDM][\\p{L}\\p{N}.:]*(?:\\s*[-–—]\\s*[\\p{L}\\p{N}.:]+)?(?:\\s*,\\s*[\\p{N}][\\p{N}.]*(?:\\s*[-–—]\\s*[\\p{N}.]+)?)*)';

export function parseLocator(rest: string): { label?: string; locator?: string; suffix?: string } {
	let s = rest.trim();
	if (!s) return {};
	const lead = s.startsWith(',') ? '' : ' ';
	if (!lead) s = s.slice(1).trim();
	const lower = s.toLowerCase();
	for (const { label, f } of LOC_INDEX) {
		if (!lower.startsWith(f)) continue;
		const after = s.slice(f.length);
		if (/[a-z]$/.test(f) && !/^\s/.test(after)) continue;
		const m = new RegExp('^\\s*(' + LOC_VALUE + ')', 'u').exec(after);
		if (!m) continue;
		const val = m[1].replace(/^\{|\}$/g, '').replace(/\.$/, '');
		const tail = after.slice(m[0].length).trim();
		return { label, locator: val, suffix: tail || undefined };
	}
	const bare = new RegExp('^(\\p{N}[\\p{N}.]*(?:\\s*[-–—]\\s*\\p{N}+)?(?:\\s*,\\s*\\p{N}+(?:\\s*[-–—]\\s*\\p{N}+)?)*)', 'u').exec(s);
	if (bare) return { label: 'page', locator: bare[1], suffix: s.slice(bare[0].length).trim() || undefined };
	const braced = /^\{([^}]+)\}/.exec(s);
	if (braced) return { label: 'page', locator: braced[1], suffix: s.slice(braced[0].length).trim() || undefined };
	return { suffix: lead ? ' ' + s : s };
}

/** Replaces regions that must not be scanned with spaces, keeping offsets. */
export function maskIgnored(md: string): string {
	const chars = md.split('');
	const blank = (a: number, b: number) => { for (let i = a; i < b; i++) if (chars[i] !== '\n') chars[i] = ' '; };
	const fm = /^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(md);
	if (fm) blank(0, fm[0].length);
	// fenced code
	const lines = md.split('\n');
	let off = 0, fence: string | null = null, start = 0;
	for (const ln of lines) {
		const m = /^\s{0,3}(`{3,}|~{3,})/.exec(ln);
		if (!fence && m) { fence = m[1]; start = off; }
		else if (fence && m && m[1][0] === fence[0] && m[1].length >= fence.length && ln.trim() === m[1]) { blank(start, off + ln.length); fence = null; }
		off += ln.length + 1;
	}
	if (fence) blank(start, md.length);
	let s = chars.join('');
	for (const re of [/<!--[\s\S]*?-->/g, /%%[\s\S]*?%%/g, /(`+)[^\n]*?\1/g, /\$\$[\s\S]*?\$\$/g, /!?\[\[[^\]\n]*\]\]/g, /\]\([^)\n]*\)/g, /<https?:[^>\s]*>/g, /https?:\/\/[^\s)\]]+/g]) {
		s = s.replace(re, (m) => m.replace(/[^\n]/g, ' '));
	}
	return s;
}

export function frontmatter(md: string): string {
	return /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(md)?.[1] ?? '';
}

/** Keys listed under nocite in front matter. */
export function nociteKeys(md: string): string[] {
	const fm = frontmatter(md);
	const m = /^nocite\s*:([\s\S]*?)(?=^\S|(?![\s\S]))/m.exec(fm);
	if (!m) return [];
	if (/@\*/.test(m[1])) return ['*'];
	return [...m[1].matchAll(new RegExp('@(' + KEY + ')', 'gu'))].map((x) => x[1]);
}

export function noteStyle(md: string): string | undefined {
	const m = /^(?:citewise-style|csl)\s*:\s*["']?([^"'\n]+?)["']?\s*$/m.exec(frontmatter(md));
	return m?.[1];
}

export function findCitations(md: string, opts: { narrative?: boolean; known?: (k: string) => boolean } = {}): Cluster[] {
	const s = maskIgnored(md);
	const lineStarts = [0];
	for (let i = 0; i < md.length; i++) if (md.charCodeAt(i) === 10) lineStarts.push(i + 1);
	const lineAt = (o: number) => { let lo = 0, hi = lineStarts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (lineStarts[m] <= o) lo = m; else hi = m - 1; } return lo; };
	const out: Cluster[] = [];
	const taken: [number, number][] = [];
	const keyRe = new RegExp('(-?)@(' + KEY + ')', 'gu');

	for (let i = 0; i < s.length; i++) {
		if (s[i] !== '[' || s[i - 1] === '\\' || s[i - 1] === '!') continue;
		// find matching ] within the paragraph
		let j = i + 1, depth = 0;
		for (; j < s.length; j++) {
			const c = s[j];
			if (c === '[') depth++;
			else if (c === ']') { if (!depth) break; depth--; }
			else if (c === '\n' && s[j + 1] === '\n') { j = s.length; break; }
		}
		if (j >= s.length) continue;
		const inner = s.slice(i + 1, j);
		if (!inner.includes('@')) continue;
		const items: CiteItem[] = [];
		let base = i + 1, valid = true;
		for (const part of inner.split(';')) {
			keyRe.lastIndex = 0;
			let m: RegExpExecArray | null = null;
			while ((m = keyRe.exec(part))) {
				const before = part[m.index - 1];
				if (before && /[\p{L}\p{N}_.]/u.test(before)) continue;
				break;
			}
			if (!m) { if (part.trim()) valid = false; base += part.length + 1; continue; }
			const prefix = part.slice(0, m.index).trim();
			const keyFrom = base + m.index + m[1].length + 1;
			const loc = parseLocator(part.slice(m.index + m[0].length));
			items.push({ key: m[2], prefix: prefix || undefined, ...loc, suppressAuthor: m[1] === '-' || undefined, from: keyFrom, to: keyFrom + m[2].length });
			base += part.length + 1;
		}
		if (!valid || !items.length) continue;
		out.push({ id: 'c' + out.length, from: i, to: j + 1, line: lineAt(i), items, narrative: false, raw: md.slice(i, j + 1) });
		taken.push([i, j + 1]);
		i = j;
	}

	if (opts.narrative !== false) {
		const re = new RegExp('(^|[^\\p{L}\\p{N}_.@/\\\\-])@(' + KEY + ')', 'gu');
		let m: RegExpExecArray | null;
		while ((m = re.exec(s))) {
			const at = m.index + m[1].length;
			if (taken.some(([a, b]) => at >= a && at < b)) continue;
			const key = m[2];
			if (opts.known && !opts.known(key)) continue;
			let end = at + 1 + key.length;
			const item: CiteItem = { key, from: at + 1, to: end };
			const lm = /^ ?\[([^\]@\n]+)\]/.exec(s.slice(end));
			if (lm) { Object.assign(item, parseLocator(',' + lm[1])); end += lm[0].length; }
			out.push({ id: '', from: at, to: end, line: lineAt(at), items: [item], narrative: true, raw: md.slice(at, end) });
		}
		out.sort((a, b) => a.from - b.from);
		out.forEach((c, i) => (c.id = 'c' + i));
	}
	return out;
}

export function formatCite(items: { key: string; locator?: string; label?: string }[]): string {
	const lab: Record<string, string> = { page: 'p.', chapter: 'ch.', section: 'sec.', paragraph: 'para.', figure: 'fig.', table: 'tbl.', volume: 'vol.', line: 'l.', note: 'n.' };
	return '[' + items.map((i) => {
		const l = i.locator?.trim();
		if (!l) return '@' + i.key;
		const label = i.label ?? 'page';
		const tag = label === 'page' && /[-–,]/.test(l) ? 'pp.' : lab[label] ?? label;
		return '@' + i.key + ', ' + tag + ' ' + l;
	}).join('; ') + ']';
}

/** Detects an in-progress citekey before the cursor. */
export function triggerAt(lineBefore: string): { query: string; start: number; multi: boolean } | null {
	const open = lineBefore.lastIndexOf('[');
	if (open < 0) return null;
	if (lineBefore[open - 1] === '[' || lineBefore[open - 1] === '!') return null;
	const inner = lineBefore.slice(open + 1);
	if (inner.includes(']')) return null;
	const semi = inner.lastIndexOf(';');
	const seg = inner.slice(semi + 1);
	const m = /(?:^|\s)-?@([^\s,;\]@]*)$/u.exec(seg);
	if (!m) return null;
	if (semi >= 0 && !inner.slice(0, semi).includes('@')) return null;
	const query = m[1];
	return { query, start: lineBefore.length - query.length, multi: semi >= 0 };
}
