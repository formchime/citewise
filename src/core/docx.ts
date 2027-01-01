import { strToU8, zipSync } from 'fflate';
import type { Compiled, Seg } from './engine';

const stripInvalidXml = (s: string): string => { let out = ''; for (const ch of s) { const c = ch.charCodeAt(0); if (c < 32 && c !== 9 && c !== 10 && c !== 13) continue; out += ch; } return out; };
const esc = (s: string) => stripInvalidXml(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function runs(segs: Seg[]): string {
	return segs.map((s) => {
		const p: string[] = [];
		if (s.b) p.push('<w:b/><w:bCs/>');
		if (s.i) p.push('<w:i/><w:iCs/>');
		if (s.sc) p.push('<w:smallCaps/>');
		if (s.u) p.push('<w:u w:val="single"/>');
		if (s.sup) p.push('<w:vertAlign w:val="superscript"/>');
		else if (s.sub) p.push('<w:vertAlign w:val="subscript"/>');
		const rpr = p.length ? '<w:rPr>' + p.join('') + '</w:rPr>' : '';
		return s.text.split('\t').map((t, i) => '<w:r>' + rpr + (i ? '<w:tab/>' : '') + '<w:t xml:space="preserve">' + esc(t) + '</w:t></w:r>').join('');
	}).join('');
}

export interface DocxOptions { title?: string; font?: string; includeNotes?: boolean; flagMissing?: boolean }

export function buildDocx(c: Compiled, o: DocxOptions = {}): Uint8Array {
	const font = esc(o.font || 'Times New Roman');
	const line = Math.round(240 * Math.max(1, Math.min(3, c.layout.lineSpacing)));
	const after = Math.round(240 * Math.max(0, Math.min(3, c.layout.entrySpacing)));
	const body: string[] = [];
	if (o.title) body.push('<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>' + runs([{ text: o.title }]) + '</w:p>');
	if (o.includeNotes && c.isNote && c.clusters.length) {
		body.push('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' + runs([{ text: 'Notes' }]) + '</w:p>');
		for (const cl of c.clusters) if (cl.noteIndex) body.push('<w:p><w:pPr><w:pStyle w:val="Bibliography"/></w:pPr>' + runs([{ text: cl.noteIndex + '. ' }, ...cl.segs]) + '</w:p>');
	}
	body.push('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' + runs([{ text: c.style.heading }]) + '</w:p>');
	for (const b of c.bibliography) {
		const segs: Seg[] = b.marker ? [{ text: b.marker + '\t' }, ...b.segs] : [...b.segs];
		if (o.flagMissing && b.missing.length) segs.push({ text: ' [Missing ' + b.missing.join(', ') + ']', b: true });
		body.push('<w:p><w:pPr><w:pStyle w:val="Bibliography"/></w:pPr>' + runs(segs) + '</w:p>');
	}
	const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
	const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
	const indent = c.layout.hanging || c.layout.secondField ? '<w:ind w:left="720" w:hanging="720"/>' : '';
	const files: Record<string, string> = {
		'[Content_Types].xml': head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>',
		'_rels/.rels': head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>',
		'word/_rels/document.xml.rels': head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>',
		'word/document.xml': head + '<w:document ' + W + '><w:body>' + body.join('') + '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>',
		'word/styles.xml': head + '<w:styles ' + W + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="' + font + '" w:hAnsi="' + font + '" w:eastAsia="Noto Serif CJK TC" w:cs="' + font + '"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-TW"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
			+ '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
			+ '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>'
			+ '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="240"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:bCs/></w:rPr></w:style>'
			+ '<w:style w:type="paragraph" w:styleId="Bibliography"><w:name w:val="Bibliography"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="' + after + '" w:line="' + line + '" w:lineRule="auto"/>' + indent + '</w:pPr></w:style></w:styles>',
		'word/settings.xml': head + '<w:settings ' + W + '><w:defaultTabStop w:val="720"/></w:settings>',
		'docProps/core.xml': head + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + esc(o.title || c.style.heading) + '</dc:title><dc:creator>Citewise</dc:creator></cp:coreProperties>',
		'docProps/app.xml': head + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Citewise</Application></Properties>',
	};
	const z: Record<string, Uint8Array> = {};
	for (const [k, v] of Object.entries(files)) z[k] = strToU8(v);
	return zipSync(z, { level: 6 });
}
