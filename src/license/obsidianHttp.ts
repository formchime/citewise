import { requestUrl } from 'obsidian';
import { HttpPost } from './types';
import { HttpGetJson } from './checkout';

/** Obsidian requestUrl adapter (works on desktop & mobile, zero CORS issues). */
export const obsidianHttpPost: HttpPost = async (url, body) => {
	const res = await requestUrl({
		url,
		method: 'POST',
		contentType: 'application/json',
		body: JSON.stringify(body),
		throw: false,
	});
	let json: unknown = null;
	try { json = res.json; } catch { json = null; }
	return { status: res.status, json };
};

export const obsidianHttpGetJson: HttpGetJson = async (url) => {
	const res = await requestUrl({ url, method: 'GET', throw: false });
	let json: unknown = null;
	try { json = res.json; } catch { json = null; }
	return { status: res.status, json };
};
