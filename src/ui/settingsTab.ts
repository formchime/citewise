import { App, Notice, Platform, PluginSettingTab, Setting } from 'obsidian';
import { DEFAULT_TEMPLATE, TEMPLATE_FIELDS } from '../core/template';
import { BuyGate } from '../license/buyGate';
import { CHECKOUT_READY, CHECKOUT_URL, CITEWISE_SITE_URL, SUPPORT_EMAIL } from '../license/checkout';
import { getDeviceLabel } from '../license/deviceLabel';
import { obsidianHttpGetJson } from '../license/obsidianHttp';
import type CitewisePlugin from '../main';
import { detectZotero } from '../sources';
import type { CiteSettings } from '../core/settings';

const KIND = { bibtex: 'BibTeX', csljson: 'CSL JSON', zotero: 'Zotero (read-only)' };

export class CiteSettingsTab extends PluginSettingTab {
	private readonly buyGate = new BuyGate(obsidianHttpGetJson);
	private keyInput = '';
	constructor(app: App, private readonly plugin: CitewisePlugin) { super(app, plugin); }
	hide(): void { this.buyGate.reset(); }

	private heading(t: string): void { new Setting(this.containerEl).setName(t).setHeading(); }
	private text(key: 'noteFolder' | 'noteName' | 'templatePath' | 'exportFolder' | 'docxFont', name: string, desc: string, ph: string): void {
		const pro = this.plugin.isPro();
		new Setting(this.containerEl).setName(name).setDesc(desc).addText((t) => t.setPlaceholder(ph).setValue(this.plugin.settings[key]).setDisabled(!pro).onChange(async (v) => { this.plugin.settings[key] = v.trim(); await this.plugin.saveSettings(); }));
	}
	private toggle(key: 'autocomplete' | 'renderInReading' | 'narrative', name: string, desc: string): void {
		new Setting(this.containerEl).setName(name).setDesc(desc).addToggle((t) => t.setValue(this.plugin.settings[key]).onChange(async (v) => { (this.plugin.settings as CiteSettings)[key] = v; await this.plugin.saveSettings(); }));
	}

	display(): void {
		const el = this.containerEl, p = this.plugin, s = p.settings, pro = p.isPro();
		el.empty();
		el.addClass('cw-settings');
		el.createEl('p', { cls: 'setting-item-description', text: 'Citewise reads your library on this computer and formats citations with the official CSL styles.' });

		this.heading('Library');
		s.sources.forEach((src, i) => {
			const n = p.library.entries.filter((e) => e.source.path === src.path).length;
			const active = pro || src === s.sources.find((x) => x.kind !== 'zotero');
			new Setting(el).setName(src.path).setDesc(KIND[src.kind] + ' · ' + (active ? n + ' references' : 'inactive without Pro'))
				.addExtraButton((b) => b.setIcon('trash-2').setTooltip('Remove').onClick(async () => { await p.removeSource(i); this.display(); }));
		});
		if (p.loadError) el.createDiv({ cls: 'cw-alert is-error', text: p.loadError });
		let path = '';
		new Setting(el).setName(pro ? 'Add library file' : 'Library file')
			.setDesc(pro ? 'Add any number of .bib, CSL JSON, or zotero.sqlite files.' : 'One .bib or CSL JSON file. Pro adds more files and Zotero.')
			.addText((t) => t.setPlaceholder('refs/library.bib').onChange((v) => (path = v)))
			.addButton((b) => b.setButtonText(pro || !s.sources.length ? 'Add' : 'Replace').setCta().onClick(async () => { await p.guard(() => p.addSource(path)); this.display(); }));
		new Setting(el).setName('Zotero library').setDesc('Reads a private copy of zotero.sqlite. Zotero does not need to be running, and nothing is written to it.')
			.addButton((b) => b.setButtonText(pro ? 'Find Zotero library' : 'Find Zotero library (Pro)').onClick(async () => {
				if (!p.requirePro('Reading a Zotero library')) return;
				const found = await detectZotero();
				if (!found) { new Notice('No Zotero library was found in the usual places. Enter the path to zotero.sqlite above.'); return; }
				await p.guard(() => p.addSource(found, 'zotero')); this.display();
			}));
		if (pro && s.sources.some((x) => x.kind === 'zotero')) new Setting(el).setName('Zotero libraries to include').addDropdown((d) => d.addOption('all', 'My library and groups').addOption('user', 'My library only').setValue(s.zoteroLibrary).onChange(async (v) => { s.zoteroLibrary = v as 'all' | 'user'; await p.saveSettings(); await p.reloadLibrary(); this.display(); }));
		const choices = Object.keys(s.choices).length;
		if (choices) new Setting(el).setName('Resolved duplicate citekeys').setDesc(choices + ' saved choice' + (choices === 1 ? '' : 's')).addButton((b) => b.setButtonText('Clear all').onClick(async () => { s.choices = {}; p.library.choices = s.choices; await p.saveSettings(); this.display(); }));

		this.heading('Citations');
		new Setting(el).setName('Citation style').setDesc('A note can override this with citewise-style in its properties.').addDropdown((d) => {
			for (const st of p.styles()) d.addOption(st.id, st.label + (st.pro && !pro ? ' (Pro)' : ''));
			d.setValue(p.styleFor().id).onChange(async (v) => {
				const st = p.styles().find((x) => x.id === v)!;
				if (st.pro && !p.requirePro(st.label)) { d.setValue(p.styleFor().id); return; }
				s.style = v; await p.saveSettings();
			});
		});
		s.customStyles.forEach((c, i) => {
			const err = p.styleErrors.find((x) => x.startsWith(c + ':'));
			new Setting(el).setName(c).setDesc(err ?? 'Custom CSL style').addExtraButton((b) => b.setIcon('trash-2').setTooltip('Remove').onClick(async () => {
				s.customStyles.splice(i, 1); p.customStyles = p.customStyles.filter((x) => x.id !== 'custom:' + c);
				if (s.style === 'custom:' + c) s.style = 'apa';
				await p.saveSettings(); this.display();
			}));
		});
		let csl = '';
		new Setting(el).setName('Custom CSL style').setDesc('Path to a .csl file.').addText((t) => t.setPlaceholder('styles/journal.csl').onChange((v) => (csl = v)))
			.addButton((b) => b.setButtonText(pro ? 'Add style' : 'Add style (Pro)').onClick(async () => { await p.guard(() => p.addCustomStyle(csl)); this.display(); }));
		this.toggle('autocomplete', 'Autocomplete citekeys', 'Suggest references when you type [@.');
		this.toggle('renderInReading', 'Format citations in reading view', 'Show (Author, 2020) instead of [@key].');
		this.toggle('narrative', 'Narrative citations', 'Also read @key outside brackets when the key is in your library.');

		this.heading(pro ? 'Literature notes' : 'Literature notes (Pro)');
		this.text('noteFolder', 'Folder', 'Where new literature notes are created. Existing notes are never overwritten.', 'Literature');
		this.text('noteName', 'File name', 'Template for the file name.', '{{citekey}}');
		this.text('templatePath', 'Template file', 'Optional vault path to a template note. Leave empty to use the template below.', 'Templates/Literature.md');
		const fields = new Setting(el).setName('Included fields').setDesc('Fields switched off are left out of the note.');
		const box = fields.controlEl.createDiv({ cls: 'cw-field-toggles' });
		for (const f of TEMPLATE_FIELDS) {
			if (f === 'citekey') continue;
			const lab = box.createEl('label');
			const cb = lab.createEl('input', { type: 'checkbox' });
			cb.checked = s.templateFields.includes(f); cb.disabled = !pro;
			lab.appendText(' ' + f);
			cb.addEventListener('change', async () => { s.templateFields = cb.checked ? [...new Set([...s.templateFields, f])] : s.templateFields.filter((x) => x !== f); await p.saveSettings(); });
		}
		const tpl = new Setting(el).setName('Template').setDesc('Use {{field}}, {{field|list}}, {{field|yaml}}, {{field|bullets}}, and {{#field}}…{{/field}}.');
		tpl.settingEl.addClass('cw-template-setting');
		tpl.addTextArea((t) => { t.setValue(s.template).setDisabled(!pro).onChange(async (v) => { s.template = v; await p.saveSettings(); }); t.inputEl.rows = 14; t.inputEl.addClass('cw-template'); });
		tpl.addExtraButton((b) => b.setIcon('rotate-ccw').setTooltip('Reset template').setDisabled(!pro).onClick(async () => { s.template = DEFAULT_TEMPLATE; await p.saveSettings(); this.display(); }));

		this.heading(pro ? 'Export' : 'Export (Pro)');
		this.text('exportFolder', 'Export folder', 'Exports never replace existing files.', 'Citewise exports');
		this.text('docxFont', 'DOCX font', 'Font used in Word exports.', 'Times New Roman');

		this.heading('Citewise Pro');
		new Setting(el).setName('License status').setDesc(pro ? 'Active (' + p.license.graceDaysLeft() + ' offline grace days remaining).' : (p.license.state.message || 'Free edition. Pro is a one-time US$19 purchase.'));
		new Setting(el).setName('License key').setDesc('One-time purchase, no subscription. Activates up to 5 devices.')
			.addText((t) => { t.setPlaceholder('CITE-XXXX-XXXX-XXXX').setValue(this.keyInput || p.license.state.key).onChange((v) => (this.keyInput = v)); })
			.addButton((b) => b.setButtonText('Activate').setCta().onClick(async () => {
				const label = getDeviceLabel({
					load: (k) => { try { return window.localStorage.getItem(k); } catch { return null; } },
					save: (k, v) => { try { window.localStorage.setItem(k, v); } catch { /* ignore */ } },
				}, Platform.isMacOS ? 'macOS' : Platform.isWin ? 'Windows' : 'Desktop');
				const res = await p.license.activate(this.keyInput || p.license.state.key, label);
				new Notice(res.message || 'License updated.');
				await p.reloadLibrary(); this.display();
			}))
			.addButton((b) => b.setButtonText('Remove').onClick(async () => {
				const res = await p.license.clear(); this.keyInput = '';
				new Notice(res.message || 'License removed.');
				await p.reloadLibrary(); this.display();
			}));
		if (CHECKOUT_READY) void this.buyGate.ensure(() => { if (this.containerEl.isConnected) this.display(); });
		const links = el.createDiv({ cls: 'cw-links' });
		if (CHECKOUT_READY && this.buyGate.visible()) links.createEl('a', { text: 'Buy Citewise Pro — US$19 one-time', href: CHECKOUT_URL, attr: { target: '_blank', rel: 'noopener' } });
		if (CHECKOUT_READY) links.createEl('a', { text: 'Citewise website', href: CITEWISE_SITE_URL, attr: { target: '_blank', rel: 'noopener' } });
		links.createEl('a', { text: 'Manage devices (Polar)', href: 'https://polar.sh/formchime/portal', attr: { target: '_blank', rel: 'noopener' } });
		links.createEl('a', { text: SUPPORT_EMAIL, href: 'mailto:' + SUPPORT_EMAIL });
	}
}
