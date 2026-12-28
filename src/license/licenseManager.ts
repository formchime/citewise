import { EMPTY_LICENSE_CACHE } from '../core/settings';
import { Clock, HttpPost, LicenseCache, LicenseConfig } from './types';

const DAY = 24 * 60 * 60 * 1000;

export const DEFAULT_LICENSE_CONFIG: LicenseConfig = {
	// Shared FormChime Polar organization (public identifier).
	organizationId: '189678f8-c892-4af0-8586-0bf2a6873e02',
	// Citewise Pro (Polar org formchime, created 2026-12-28): one-time US$19.
	productId: '72b0e710-45fc-40ca-b160-f010f9d902b0',
	// Citewise Pro license benefit, 5 activations, key prefix CITE.
	benefitId: '71daa9af-599f-4923-ac6a-810937e97209',
	useActivations: true,
	portalUrl: 'https://polar.sh/formchime/portal',
	apiBase: 'https://api.polar.sh',
	gracePeriodMs: 604_800_000, // 7 days offline grace
	recheckIntervalMs: 86_400_000, // 1 day background recheck
};

export const DEACTIVATE_TIMEOUT_MS = 10_000;
export const CLOCK_SKEW_TOLERANCE_MS = 300_000; // 5 minutes
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * FormChime Polar license key manager (exact pattern proven in Importwise / Binderwise / Docxwise).
 * - Zero network calls when no key is entered.
 * - Strict org_id + benefit_id + status === 'granted' check.
 * - Device activation slot management (5 devices per key).
 * - Forward-only monotonic clock guards against wall-clock rewind attacks.
 * - 7-day offline grace period keeps paying users unlocked on planes/trains.
 */
export class LicenseManager {
	private lastMono: number | null = null;
	private deviceLabel = 'Obsidian';

	constructor(
		private cache: LicenseCache,
		private readonly config: LicenseConfig,
		private readonly http: HttpPost,
		private readonly now: Clock,
		private readonly save: (cache: LicenseCache) => Promise<void>,
		private readonly mono: Clock = () => (typeof performance !== 'undefined' ? performance.now() : 0),
		private readonly delay: (ms: number) => Promise<void> = () => new Promise<void>(() => {}),
	) {}

	get state(): Readonly<LicenseCache> {
		return this.cache;
	}

	isConfigured(): boolean {
		return UUID_RE.test(this.config.organizationId) && UUID_RE.test(this.config.benefitId);
	}

	isPro(): boolean {
		if (!this.isConfigured()) return false;
		const c = this.cache;
		if (!c.key || c.status !== 'valid' || c.lastValidatedAt === null) return false;
		if (this.config.useActivations && !c.activationId) return false;
		const t = this.effectiveNow();
		if (c.expiresAt !== null && t >= c.expiresAt) return false;
		return t - c.lastValidatedAt <= this.config.gracePeriodMs;
	}

	graceDaysLeft(): number {
		if (!this.isPro() || this.cache.lastValidatedAt === null) return 0;
		const left = this.cache.lastValidatedAt + this.config.gracePeriodMs - this.effectiveNow();
		return Math.max(0, Math.ceil(left / DAY));
	}

	clockRewound(): boolean {
		const seen = Math.max(this.cache.lastSeenAt ?? 0, this.cache.lastCheckedAt ?? 0, this.cache.lastValidatedAt ?? 0);
		return this.now() < seen - CLOCK_SKEW_TOLERANCE_MS;
	}

	private effectiveNow(): number {
		return Math.max(this.now(), this.cache.lastSeenAt ?? 0);
	}

	async touch(): Promise<void> {
		if (!this.cache.key || !this.isConfigured()) return;
		const m = this.mono();
		const prev = this.cache.lastSeenAt ?? 0;
		const elapsed = this.lastMono === null ? 0 : Math.max(0, m - this.lastMono);
		this.lastMono = m;
		const next = Math.max(prev + (prev ? elapsed : 0), this.now());
		if (next <= prev) return;
		await this.update({ ...this.cache, lastSeenAt: next }, true);
	}

	async onLoad(): Promise<LicenseCache> {
		const result = this.cache.key && this.isConfigured() && !this.isPro()
			? await this.validate()
			: await this.refreshIfDue();
		await this.touch();
		return result;
	}

	setDeviceLabel(label: string): void {
		if (label.trim()) this.deviceLabel = label.trim().slice(0, 100);
	}

	async activate(rawKey: string, deviceLabel: string): Promise<LicenseCache> {
		const key = rawKey.trim();
		if (!key) return this.clear();
		if (!this.isConfigured()) {
			return this.update({
				...EMPTY_LICENSE_CACHE,
				key,
				message: 'Citewise Pro checkout is opening soon. Your license key can be activated once Polar release setup completes.',
			});
		}

		const keyChanged = key !== this.cache.key;
		this.cache = keyChanged ? { ...EMPTY_LICENSE_CACHE, key } : { ...this.cache, key };
		this.setDeviceLabel(deviceLabel);

		if (this.config.useActivations && !this.cache.activationId) {
			const failed = await this.reserveActivation();
			if (failed) return failed;
		}
		return this.validate();
	}

	async refreshIfDue(): Promise<LicenseCache> {
		if (!this.cache.key || !this.isConfigured()) return this.cache;
		if (this.clockRewound()) return this.validate();
		const last = this.cache.lastCheckedAt ?? 0;
		if (this.now() - last < this.config.recheckIntervalMs) return this.cache;
		return this.validate();
	}

	async clear(): Promise<LicenseCache> {
		const { key, activationId } = this.cache;
		let message = '';
		if (key && activationId && this.isConfigured()) {
			const res = await Promise.race([
				this.post('/v1/customer-portal/license-keys/deactivate', {
					key,
					organization_id: this.config.organizationId,
					activation_id: activationId,
				}),
				this.delay(DEACTIVATE_TIMEOUT_MS).then(() => 'offline' as const),
			]);
			const released = res !== 'offline' && (res.status === 204 || res.status === 200 || res.status === 404);
			message = released
				? 'Key removed. This device slot was released.'
				: `Key removed locally. You can release the device slot at ${this.config.portalUrl}.`;
		}
		return this.update({ ...EMPTY_LICENSE_CACHE, message });
	}

	private async reserveActivation(): Promise<LicenseCache | null> {
		const res = await this.post('/v1/customer-portal/license-keys/activate', {
			key: this.cache.key,
			organization_id: this.config.organizationId,
			label: this.deviceLabel || 'Obsidian',
		});
		if (res === 'offline') return this.markOffline();
		if (res.status !== 200) {
			if (res.status === 404 || res.status === 422 || isPolarNotPermitted(res)) {
				return this.markInvalid(res.status);
			}
			return this.markOffline();
		}
		const id = (res.json as { id?: unknown }).id;
		this.cache.activationId = typeof id === 'string' ? id : null;
		return null;
	}

	private async validate(): Promise<LicenseCache> {
		if (this.config.useActivations && !this.cache.activationId) {
			return this.update({
				...this.cache,
				status: 'invalid',
				lastValidatedAt: null,
				message: 'This device is not activated. Press Activate to unlock Citewise Pro here.',
			});
		}
		const body: Record<string, unknown> = {
			key: this.cache.key,
			organization_id: this.config.organizationId,
		};
		if (this.cache.activationId) body.activation_id = this.cache.activationId;

		const res = await this.post('/v1/customer-portal/license-keys/validate', body);
		if (res === 'offline') return this.markOffline();

		if (res.status === 404 && this.cache.activationId && this.config.useActivations) {
			return this.update({
				...this.cache,
				status: 'invalid',
				activationId: null,
				lastValidatedAt: null,
				lastCheckedAt: this.now(),
				message: 'This device was released in the Polar customer portal. Press Activate to re-enable Pro.',
			});
		}
		if (res.status === 404 || res.status === 422) return this.markInvalid(res.status);
		if (res.status !== 200) return this.markOffline();

		const verdict = this.checkGrant(res.json);
		if (verdict === null) return this.markInvalid(res.status);
		const t = this.now();
		if (verdict.expiresAt !== null && t >= verdict.expiresAt) return this.markInvalid(res.status);

		return this.update({
			...this.cache,
			status: 'valid',
			lastValidatedAt: t,
			lastCheckedAt: t,
			expiresAt: verdict.expiresAt,
			lastSeenAt: t,
			message: 'License valid. Citewise Pro unlocked.',
		}, true);
	}

	private checkGrant(json: unknown): { expiresAt: number | null } | null {
		if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
		const data = json as { status?: unknown; organization_id?: unknown; benefit_id?: unknown; expires_at?: unknown };
		if (data.status !== 'granted') return null;
		if (data.organization_id !== this.config.organizationId) return null;
		if (data.benefit_id !== this.config.benefitId) return null;
		if (data.expires_at === null || data.expires_at === undefined) return { expiresAt: null };
		if (typeof data.expires_at !== 'string') return null;
		const expiresAt = Date.parse(data.expires_at);
		return Number.isNaN(expiresAt) ? null : { expiresAt };
	}

	private async post(path: string, body: Record<string, unknown>): Promise<{ status: number; json: unknown } | 'offline'> {
		if (!this.isConfigured()) return 'offline';
		try {
			return await this.http(this.config.apiBase + path, body);
		} catch {
			return 'offline';
		}
	}

	private markOffline(): Promise<LicenseCache> {
		const pro = this.isPro();
		return this.update({
			...this.cache,
			lastCheckedAt: this.effectiveNow(),
			message: pro
				? 'Could not reach the license server (offline grace active).'
				: 'Could not reach the license server. Check your connection and try again.',
		});
	}

	private markInvalid(httpStatus: number): Promise<LicenseCache> {
		if (httpStatus >= 500 || httpStatus === 429) return this.markOffline();
		const why = httpStatus === 403
			? `This key is already active on 5 devices, or it was refunded. Manage devices at ${this.config.portalUrl}.`
			: 'License key not recognized, revoked, or expired.';
		return this.update({
			...this.cache,
			status: 'invalid',
			activationId: null,
			lastValidatedAt: null,
			lastCheckedAt: this.now(),
			message: why,
		});
	}

	private async update(next: LicenseCache, reanchor = false): Promise<LicenseCache> {
		if (next.key && !reanchor) next = { ...next, lastSeenAt: Math.max(next.lastSeenAt ?? 0, this.now()) };
		this.cache = next;
		await this.save(next);
		return next;
	}
}

function isPolarNotPermitted(res: { status: number; json: unknown }): boolean {
	if (res.status !== 403 || !res.json || typeof res.json !== 'object') return false;
	return (res.json as { error?: unknown }).error === 'NotPermitted';
}
