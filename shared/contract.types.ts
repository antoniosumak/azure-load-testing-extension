export type TProfile = 'smoke' | 'rate' | 'load';

export type TAccount = 'admin' | 'agent' | 'processor';

export type TScopeKind = 'screen' | 'workflow' | 'all-screens' | 'everything';

export interface TEndpointMetrics {
	count: number;
	failPct: number; // 0-100
	method: string;
	name: string; // k6 request name, e.g. "POST Orders"
	p50: number; // ms
	p95: number; // ms
	screen?: string; // set when the run covers several screens
}

export interface TScreenMetrics {
	count: number;
	failPct: number;
	name: string;
	p50: number;
	p95: number;
}

export interface TLoadTestResult {
	endpoints: Array<TEndpointMetrics>;
	meta: {
		account: TAccount;
		durationS: number;
		env: string; // e.g. uat
		params: { maxVus?: number; rate?: number; vus?: number };
		profile: TProfile;
		reports: Array<string>; // artifact paths of the k6 report.html files, e.g. "dashboard.rate.2026-12-11-10-15-36/report.html"; empty for smoke
		role: string; // Administrator | Agent | Processor
		scope: string; // '<kind>:<target>' for screen/workflow, else the kind
		startedAt: string; // ISO
	};
	screens: Array<TScreenMetrics>;
	totals: { failed: number; requests: number; timeouts: number };
	version: 1;
}

export type TRowStatus = 'ok' | 'regressed' | 'failing' | 'new';

export type TRunStatus = 'ok' | 'regressed' | 'failing' | 'no-baseline';

export interface TRunCheck {
	error?: string;
	heavy: boolean;
}

export interface TStartRunRequest {
	accounts: Array<TAccount>;
	env: string; // a value of the pipeline's env parameter
	profile: TProfile;
	rate: number;
	scope: string;
	vus: number;
	windowAgreed: boolean;
}

// One row of the hub's Runs table. Survives when retention deletes the build's artifact.
export interface TRunIndexEntry {
	account: TAccount;
	buildId: number;
	buildNumber: string;
	// per-endpoint p95 / fail% so Trends works after the artifact is gone
	endpoints: Record<string, { failPct: number; p95: number }>;
	env: string;
	failPct: number;
	heavy: boolean;
	id: string; // `${buildId}.${resultKey}`
	profile: TProfile;
	requestedBy: string;
	requests: number;
	scope: string;
	screenP95: number;
	slowest?: { name: string; p95: number };
	startedAt: string;
	status: TRunStatus;
}

export interface TBaselineRef {
	buildId: number;
	buildNumber: string;
	setAt: string;
	setBy: string;
}

// id = resultKey(...): a baseline belongs to one scope + profile + account + env.
export interface TBaseline extends TBaselineRef {
	account: TAccount;
	endpoints: Array<TEndpointMetrics>;
	env: string;
	history: Array<TBaselineRef>; // earlier baselines, newest first
	id: string;
	profile: TProfile;
	scope: string;
	screens: Array<TScreenMetrics>;
}
