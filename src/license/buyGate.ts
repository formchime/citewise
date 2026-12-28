import { HttpGetJson, checkRegion } from './checkout';

export type BuyState = 'unknown' | 'show' | 'hide' | 'error';

export class BuyGate {
	private state: BuyState = 'unknown';
	private inflight: Promise<void> | null = null;

	constructor(
		private readonly get: HttpGetJson,
		private readonly delay?: (ms: number) => Promise<void>,
	) {}

	get current(): BuyState {
		return this.state;
	}

	visible(): boolean {
		return this.state === 'show';
	}

	failed(): boolean {
		return this.state === 'error';
	}

	ensure(onSettled: () => void): Promise<void> {
		if (this.state !== 'unknown') return Promise.resolve();
		if (!this.inflight) {
			this.inflight = checkRegion(this.get, undefined, this.delay).then((r) => {
				this.state = r === 'allowed' ? 'show' : r === 'blocked' ? 'hide' : 'error';
				onSettled();
			});
		}
		return this.inflight;
	}

	reset(): void {
		this.state = 'unknown';
		this.inflight = null;
	}
}
