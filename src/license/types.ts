import { LicenseCache } from '../core/settings';

export type { LicenseCache };

export type HttpPost = (url: string, body: Record<string, unknown>) => Promise<{ status: number; json: unknown }>;
export type Clock = () => number;

export interface LicenseConfig {
	/** FormChime Polar organization id (public, safe to ship). */
	organizationId: string;
	/** Polar product id for Citewise Pro (informational; checkout goes through formchime.com gate). */
	productId: string;
	/** Polar license-key benefit id. A key without exactly this benefit never unlocks Pro. */
	benefitId: string;
	/** Enable device activation slots (5 devices per key, matches FormChime standard). */
	useActivations: boolean;
	/** Polar customer portal URL for managing active devices. */
	portalUrl: string;
	/** Polar API base URL. */
	apiBase: string;
	/** Offline grace period before re-validation is required. */
	gracePeriodMs: number;
	/** Minimum interval between automatic background checks. */
	recheckIntervalMs: number;
}
