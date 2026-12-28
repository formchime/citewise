/**
 * All checkout traffic goes through the FormChime checkout gate on formchime.com.
 * The gate verifies region eligibility (Japan is excluded) and creates the Polar session server-side.
 */
export const CITEWISE_SITE_URL = 'https://formchime.com/citewise/';
export const CHECKOUT_URL = 'https://formchime.com/api/checkout?product=citewise-pro';
export const REGION_URL = 'https://formchime.com/api/region';
export const SUPPORT_EMAIL = 'support@formchime.com';
/** Citewise Pro is live in Polar and the formchime.com checkout gate (2026-12-28). */
export const CHECKOUT_READY = true;

export type HttpGetJson = (url: string) => Promise<{ status: number; json: unknown }>;
export type RegionResult = 'allowed' | 'blocked' | 'error';

export const REGION_TIMEOUT_MS = 10_000;

const defaultDelay = (ms: number) =>
	new Promise<void>((resolve) => {
		if (typeof window !== 'undefined') window.setTimeout(resolve, ms);
	});

/** Fail-closed region check before rendering any paid checkout link. */
export async function checkRegion(
	get: HttpGetJson,
	timeoutMs: number = REGION_TIMEOUT_MS,
	delay: (ms: number) => Promise<void> = defaultDelay,
): Promise<RegionResult> {
	try {
		const res = await Promise.race([
			get(REGION_URL),
			delay(timeoutMs).then(() => null),
		]);
		if (!res || res.status !== 200 || !res.json || typeof res.json !== 'object') {
			return 'error';
		}
		const blocked = (res.json as { blocked?: unknown }).blocked;
		if (typeof blocked !== 'boolean') return 'error';
		return blocked ? 'blocked' : 'allowed';
	} catch {
		return 'error';
	}
}
