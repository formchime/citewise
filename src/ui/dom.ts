import { setIcon } from 'obsidian';
import type { BibEntry, Seg } from '../core/engine';
import { Entry, shortAuthors, stripMarkup, yearOf } from '../core/model';

export function segsInto(el: HTMLElement, segs: Seg[]): void {
	for (const s of segs) {
		if (!s.i && !s.b && !s.sc && !s.sup && !s.sub && !s.u) { el.appendText(s.text); continue; }
		const sp = el.createSpan({ text: s.text });
		if (s.i) sp.addClass('cw-i');
		if (s.b) sp.addClass('cw-b');
		if (s.sc) sp.addClass('cw-sc');
		if (s.sup) sp.addClass('cw-sup');
		if (s.sub) sp.addClass('cw-sub');
		if (s.u) sp.addClass('cw-u');
	}
}

export function flags(el: HTMLElement, missing: string[]): void {
	if (!missing.length) return;
	const f = el.createSpan({ cls: 'cw-flag', text: 'Missing ' + missing.join(', ') });
	f.setAttr('aria-label', 'This record has no ' + missing.join(', '));
}

export function bibRow(parent: HTMLElement, b: BibEntry, hanging: boolean, onClick?: () => void): HTMLElement {
	const row = parent.createDiv({ cls: 'cw-bib-entry' + (hanging ? ' is-hanging' : '') + (b.marker ? ' has-marker' : '') + (b.missing.length ? ' is-incomplete' : '') });
	row.dataset.key = b.key;
	if (b.marker) row.createSpan({ cls: 'cw-marker', text: b.marker });
	const body = row.createSpan({ cls: 'cw-bib-body' });
	segsInto(body, b.segs);
	flags(body, b.missing);
	if (onClick) clickable(row, onClick);
	return row;
}

export function clickable(el: HTMLElement, fn: () => void): void {
	el.addClass('cw-click');
	el.tabIndex = 0;
	el.setAttr('role', 'button');
	el.addEventListener('click', (ev) => { ev.stopPropagation(); fn(); });
	el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); fn(); } });
}

export function entryLine(el: HTMLElement, e: Entry, conflict = false): void {
	el.addClass('cw-entry');
	const top = el.createDiv({ cls: 'cw-entry-top' });
	top.createSpan({ cls: 'cw-key', text: '@' + e.key });
	const meta = [shortAuthors(e.csl), yearOf(e.csl)].filter(Boolean).join(' · ');
	if (meta) top.createSpan({ cls: 'cw-meta', text: meta });
	el.createDiv({ cls: 'cw-title', text: stripMarkup(e.csl.title) || '(no title)' });
	const c = stripMarkup(e.csl['container-title']);
	if (c || e.missing.length || conflict) {
		const sub = el.createDiv({ cls: 'cw-sub-line' });
		if (c) sub.createSpan({ text: c });
		flags(sub, e.missing);
		if (conflict) sub.createSpan({ cls: 'cw-flag is-error', text: 'Duplicate key · ' + e.source.label + (e.line ? ':' + e.line : '') });
	}
}

export function iconButton(parent: HTMLElement, icon: string, label: string, fn: () => void): HTMLElement {
	const b = parent.createEl('button', { cls: 'clickable-icon cw-icon-btn', attr: { 'aria-label': label } });
	setIcon(b, icon);
	b.addEventListener('click', (ev) => { ev.stopPropagation(); fn(); });
	return b;
}

export function button(parent: HTMLElement, text: string, fn: () => void, cta = false): HTMLButtonElement {
	const b = parent.createEl('button', { text, cls: cta ? 'mod-cta' : '' });
	b.addEventListener('click', (ev) => { ev.stopPropagation(); fn(); });
	return b;
}
