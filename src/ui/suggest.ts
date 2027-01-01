import { Editor, EditorPosition, EditorSuggest, EditorSuggestContext, EditorSuggestTriggerInfo, TFile } from 'obsidian';
import { triggerAt } from '../core/citations';
import type { Entry } from '../core/model';
import type CitewisePlugin from '../main';
import { entryLine } from './dom';

export class CiteSuggest extends EditorSuggest<Entry> {
	constructor(private plugin: CitewisePlugin) {
		super(plugin.app);
		this.limit = 40;
		this.setInstructions([{ command: '↑↓', purpose: 'navigate' }, { command: '↵', purpose: 'insert' }, { command: 'esc', purpose: 'dismiss' }]);
	}

	onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile | null): EditorSuggestTriggerInfo | null {
		if (!this.plugin.settings.autocomplete || !this.plugin.library.size) return null;
		const before = editor.getLine(cursor.line).slice(0, cursor.ch);
		const t = triggerAt(before);
		if (!t) return null;
		if (t.multi && !this.plugin.isPro()) return null;
		return { start: { line: cursor.line, ch: t.start }, end: cursor, query: t.query };
	}

	getSuggestions(ctx: EditorSuggestContext): Entry[] { return this.plugin.library.search(ctx.query, 40); }

	renderSuggestion(e: Entry, el: HTMLElement): void {
		el.addClass('cw-suggest');
		el.closest('.suggestion-container')?.addClass('cw-suggest-popup');
		entryLine(el, e, this.plugin.library.candidates(e.key).length > 1);
	}

	selectSuggestion(e: Entry): void {
		const ctx = this.context;
		if (!ctx) return;
		this.close();
		void this.plugin.choose(e, () => {
			const ed = ctx.editor;
			const line = ed.getLine(ctx.end.line);
			let endCh = ctx.end.ch;
			while (endCh < line.length && /[\p{L}\p{N}_:-]/u.test(line[endCh])) endCh++;
			const rest = line.slice(endCh);
			const closed = /^[^[\]]*\]/.test(rest);
			ed.replaceRange(e.key + (closed ? '' : ']'), ctx.start, { line: ctx.end.line, ch: endCh });
			ed.setCursor({ line: ctx.end.line, ch: ctx.start.ch + e.key.length + (closed ? 0 : 1) });
		});
	}
}
