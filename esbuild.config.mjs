import esbuild from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const prod = process.argv[2] === 'production';
const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
const notices = (await readFile('THIRD_PARTY_NOTICES.md', 'utf8')).replace(/\*\//g, '* /');

const assets = {
	name: 'assets',
	setup(b) {
		// CSL styles and the locale ship as text; comments and indentation are stripped for size.
		b.onLoad({ filter: /\.(csl|xml)$/ }, async (a) => ({ contents: (await readFile(a.path, 'utf8')).replace(/<!--[\s\S]*?-->/g, '').replace(/>\s+</g, '><'), loader: 'text' }));
		// The BibTeX parser is always initialised from bundled bytes.
		b.onLoad({ filter: /bibtex_parser\.js$/ }, async (a) => ({ contents: (await readFile(a.path, 'utf8')).replace("new URL('bibtex_parser_bg.wasm', import.meta.url)", "''"), loader: 'js' }));
	},
};

const banner = `/*! Citewise ${manifest.version} - Copyright (c) 2026 FormChime - MIT License.
 * This file also contains third-party software under its own licenses (MIT, ISC, CPAL-1.0)
 * and CSL styles under CC BY-SA 3.0. The full notices are at the end of this file.
 * CPAL-1.0: the Source Code version of citeproc-js 2.4.63 (bundled unmodified) is available under the terms of
 * CPAL-1.0; where and how is described in the notices at the end of this file. */`;

await esbuild.build({
	entryPoints: ['src/main.ts'],
	bundle: true,
	format: 'cjs',
	target: 'es2021',
	platform: 'browser',
	outfile: 'main.js',
	external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*', 'fs', 'path', 'os'],
	loader: { '.wasm': 'binary' },
	plugins: [assets],
	alias: {
		'citewise-wasm/bib': fileURLToPath(new URL('./node_modules/@retorquere/bibtex-parser/dist/bibtex_parser_bg.wasm', import.meta.url)),
		'citewise-wasm/sql': fileURLToPath(new URL('./node_modules/sql.js/dist/sql-wasm-browser.wasm', import.meta.url)),
	},
	minify: prod,
	sourcemap: prod ? false : 'inline',
	treeShaking: true,
	logLevel: 'info',
	legalComments: 'eof',
	banner: { js: banner },
	footer: { js: `/*! THIRD_PARTY_NOTICES.md\n\n${notices}\n*/` },
});
