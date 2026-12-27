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
	// checks and thresholds are optional: results converted before 0.5.0 (stored baselines) lack them.
	checks?: Array<TCheck>;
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
	server?: Array<TServerResource>; // set when the pipeline published Azure Monitor metrics (0.6.0+)
	thresholds?: Array<TThreshold>;
	timeline?: TTimeline; // set when k6 wrote a timeline.csv next to summary.json (0.6.0+)
	totals: {
		failed: number;
		peakVus?: number;
		requests: number;
		rps?: number; // achieved throughput, requests per second
		timeouts: number;
		ttfbP95?: number; // ms, k6 http_req_waiting
	};
	version: 1;
}

// A k6 threshold as the script declared it, e.g. metric "http_req_duration{name:POST Orders}", condition "p(95)<2000".
export interface TThreshold {
	condition: string;
	metric: string;
	ok: boolean;
	test?: string; // set when the run merges several tests
}

// An Azure resource (or the k6 agent) during the run, from the artifact's server/ folder.
export interface TServerResource {
	agent: boolean; // the k6 load generator itself, not an Azure resource
	kind: string; // e.g. "App Service plan"
	metrics: Array<TServerMetric>;
	name: string;
}

// A percent metric in 1-minute averages over the run; no points when Azure Monitor returned none.
export interface TServerMetric {
	avg: number;
	name: string; // e.g. "CPU"
	peak: number;
	points: Array<number>;
}

// k6 samples in fixed buckets from the run's start; a bucket with no requests has null latencies.
export interface TTimeline {
	failed: Array<number>;
	p50: Array<number | null>; // ms
	p90: Array<number | null>;
	p95: Array<number | null>;
	requests: Array<number>;
	stepS: number;
	vus: Array<number>;
}

export interface TCheck {
	fails: number;
	name: string;
	passes: number;
}

// A free-text note on one pipeline run, shared by the project.
export interface TRunNote {
	id: string; // the build id: a note belongs to the whole pipeline run
	setAt: string;
	setBy: string;
	text: string;
}

// Alert thresholds the project saved over the defaults, for one scope + profile + account + env.
export interface TAlertLimits {
	id: string;
	key: string; // resultKey
	limits: Record<string, TAlertOverride>; // by alert rule id
}

// Only what differs from the rule's defaults, so an untouched part keeps following them.
export interface TAlertOverride {
	limit?: number;
	window?: number; // seconds of a run, or runs in a row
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
	peakVus?: number;
	profile: TProfile;
	requestedBy: string;
	requests: number;
	rps?: number;
	scope: string;
	screenP95: number;
	slowest?: { name: string; p95: number };
	startedAt: string;
	status: TRunStatus;
	thresholdsFailed?: number;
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
