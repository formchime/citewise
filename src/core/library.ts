import { Entry, SourceProblem, fold, normalizeDoi, stripMarkup, yearOf } from './model';

export type Resolution =
	| { status: 'ok'; entry: Entry }
	| { status: 'missing' }
	| { status: 'conflict'; candidates: Entry[] };

/** citekey -> chosen entry uid. Only filled by an explicit user choice. */
export type Choices = Record<string, string>;

export class Library {
	readonly entries: Entry[];
	readonly problems: SourceProblem[];
	private byKey = new Map<string, Entry[]>();
	private byUid = new Map<string, Entry>();

	constructor(entries: Entry[], problems: SourceProblem[] = [], public choices: Choices = {}) {
		this.entries = entries;
		this.problems = problems;
		for (const e of entries) {
			const l = this.byKey.get(e.key);
			if (l) l.push(e); else this.byKey.set(e.key, [e]);
			this.byUid.set(e.uid, e);
		}
	}

	get size(): number { return this.entries.length; }
	keys(): string[] { return [...this.byKey.keys()]; }
	candidates(key: string): Entry[] { return this.byKey.get(key) ?? []; }
	uid(uid: string): Entry | undefined { return this.byUid.get(uid); }

	resolve(key: string): Resolution {
		const c = this.byKey.get(key);
		if (!c || !c.length) return { status: 'missing' };
		if (c.length === 1) return { status: 'ok', entry: c[0] };
		const chosen = this.choices[key];
		const hit = chosen ? c.find((e) => e.uid === chosen) : undefined;
		return hit ? { status: 'ok', entry: hit } : { status: 'conflict', candidates: c };
	}

	conflicts(): { key: string; candidates: Entry[]; chosen?: Entry }[] {
		const out: { key: string; candidates: Entry[]; chosen?: Entry }[] = [];
		for (const [key, c] of this.byKey) if (c.length > 1) out.push({ key, candidates: c, chosen: c.find((e) => e.uid === this.choices[key]) });
		return out;
	}

	duplicateDois(): { doi: string; entries: Entry[] }[] {
		const m = new Map<string, Entry[]>();
		for (const e of this.entries) {
			const d = normalizeDoi(e.csl.DOI);
			if (!d) continue;
			const l = m.get(d);
			if (l) l.push(e); else m.set(d, [e]);
		}
		return [...m].filter(([, l]) => l.length > 1).map(([doi, entries]) => ({ doi, entries }));
	}

	search(query: string, limit = 50): Entry[] {
		const q = fold(query.trim());
		if (!q) return this.entries.slice(0, limit);
		const terms = q.split(/\s+/).filter(Boolean);
		const scored: { e: Entry; s: number }[] = [];
		for (const e of this.entries) {
			let s = 0, ok = true;
			const key = fold(e.key);
			for (const t of terms) {
				const i = e.search.indexOf(t);
				if (i < 0) { ok = false; break; }
				s += 10;
				if (key.startsWith(t)) s += 40;
				else if (key.includes(t)) s += 15;
				if (i === 0 || /[^\p{L}\p{N}]/u.test(e.search[i - 1])) s += 5;
			}
			if (!ok) continue;
			if (key === q) s += 100;
			scored.push({ e, s });
		}
		scored.sort((a, b) => b.s - a.s || a.e.key.localeCompare(b.e.key));
		return scored.slice(0, limit).map((x) => x.e);
	}

	/** Closest keys for a mistyped citekey. */
	suggestFor(key: string, n = 3): Entry[] {
		const k = fold(key);
		const out: { e: Entry; d: number }[] = [];
		for (const e of this.entries) {
			const ek = fold(e.key);
			if (Math.abs(ek.length - k.length) > 4) continue;
			const d = distance(k, ek);
			if (d <= Math.max(2, Math.floor(k.length / 4))) out.push({ e, d });
		}
		return out.sort((a, b) => a.d - b.d).slice(0, n).map((x) => x.e);
	}
}

function distance(a: string, b: string): number {
	let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		prev = cur;
	}
	return prev[b.length];
}

export function describe(e: Entry): string {
	return [stripMarkup(e.csl.title) || '(no title)', yearOf(e.csl)].filter(Boolean).join(' · ');
}
