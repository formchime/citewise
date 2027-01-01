import type { CslDate } from './model';
import { primitiveText } from './model';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function monthNumber(v: unknown): number | undefined {
	if (v === undefined || v === null) return undefined;
	const s = primitiveText(v).trim().toLowerCase();
	if (/^\d{1,2}$/.test(s)) { const n = +s; return n >= 1 && n <= 12 ? n : undefined; }
	const i = MONTHS.indexOf(s.slice(0, 3));
	return i >= 0 ? i + 1 : undefined;
}

function part(s: string): { parts: number[]; circa: boolean } | null {
	const m = /^(-?\d{1,4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?([~?%]?)$/.exec(s.trim());
	if (!m) return null;
	const parts = [parseInt(m[1], 10)];
	if (m[2] !== undefined) {
		const mo = +m[2];
		if (mo >= 1 && mo <= 12) {
			parts.push(mo);
			if (m[3] !== undefined && +m[3] >= 1 && +m[3] <= 31) parts.push(+m[3]);
		}
	}
	return { parts, circa: m[4] === '~' || m[4] === '%' };
}

/** ISO / EDTF-style date, including ranges such as 2020-03/2021-04. */
export function isoDate(raw: string): CslDate | undefined {
	const s = raw.trim();
	if (!s) return undefined;
	const [a, b] = s.split('/');
	const p1 = part(a);
	if (!p1) return undefined;
	const out: CslDate = { 'date-parts': [p1.parts] };
	if (b !== undefined) {
		const p2 = part(b);
		if (p2) out['date-parts']!.push(p2.parts);
		else if (b === '' || b === '..') out['date-parts']!.push([0]);
	}
	if (p1.circa) out.circa = true;
	return out;
}

export function anyDate(raw: string): CslDate | undefined {
	const s = raw.trim();
	if (!s) return undefined;
	const iso = isoDate(s);
	if (iso) return iso;
	const y = /(?:^|\D)(\d{4})(?:\D|$)/.exec(s);
	if (y) {
		const parts: number[] = [+y[1]];
		const mw = /[A-Za-z]{3,}/.exec(s);
		const mo = mw ? monthNumber(mw[0]) : undefined;
		if (mo) {
			parts.push(mo);
			const d = /(?:^|\D)(\d{1,2})(?:\D|$)/.exec(s.replace(y[1], ''));
			if (d && +d[1] >= 1 && +d[1] <= 31) parts.push(+d[1]);
		}
		return { 'date-parts': [parts] };
	}
	return { literal: s };
}
