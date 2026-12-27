import type { TBaseline, TLoadTestResult, TProfile } from '../../shared/contract.types.ts';

export interface TBuildInfo {
	buildNumber: string; // e.g. 20261211.2
	definitionId: number;
	finishedAt?: string;
	heavy: boolean; // has HEAVY_TAG
	id: number;
	requestedBy: string; // display name; "Scheduled" for schedule-triggered runs
	result?: string; // ADO build result
	startedAt: string;
	status: string; // ADO build status
	webUrl: string; // the pipeline run page
}

export interface TAdoBuild {
	_links: { web: { href: string } };
	buildNumber: string;
	definition: { id: number };
	finishTime?: string;
	id: number;
	queueTime: string;
	reason: string;
	requestedFor?: { displayName: string };
	result?: string;
	startTime?: string;
	status: string;
	tags?: Array<string>;
}

// The parts of a raw k6 summary.json (handleSummary data plus the meta the loadtests write) that are read here.
type TValues = Record<string, number>;
export interface TK6Summary {
	meta: {
		env: string;
		params: {
			maxVus?: number;
			rate?: number;
			role: string;
			skipPrivileges?: boolean;
			vus?: number;
		};
		profile: TProfile;
		runId: string; // 2026-12-11-10-15-36, UTC
		scope?: string; // absent in summaries written before the pipeline passed SCOPE
		test: string;
	};
	metrics: Record<string, { thresholds?: Record<string, { ok: boolean }>; values: TValues }>;
	root_group?: TK6Group;
	state: { testRunDurationMs: number };
}

export interface TK6Group {
	checks: Array<{ fails: number; name: string; passes: number }>;
	groups: Array<TK6Group>;
}

export interface TK6Run {
	dir: string;
	hasReport: boolean;
	samples?: TTimelineSamples;
	summary: TK6Summary;
}

export interface TIndexInput {
	baselines: Map<string, TBaseline>;
	build: TBuildInfo;
	results: Array<TLoadTestResult>;
}

// What the extension data service rejects with: a plain object deserialized from the host frame, not an Error.
export interface TDocError {
	serverError?: { typeKey?: string };
	status?: number;
}

// The k6 tests in the repo that Start run can target, by the loadtests package's folder convention.
export interface TTestCatalog {
	screens: Array<string>;
	workflows: Array<string>;
}

// `az monitor metrics list -o json` output, as the pipeline saves it under server/ in the results artifact.
export interface TAzMetrics {
	value?: Array<{
		id: string; // .../providers/<namespace>/<type>/<name>/providers/Microsoft.Insights/metrics/<metric>
		name: { localizedValue: string; value: string };
		timeseries?: Array<{ data?: Array<{ average?: number; timeStamp: string }> }>;
		unit?: string;
	}>;
}

// One metric's raw points (ms epoch, percent) before they are cut to a result's time window.
export interface TServerSeries {
	agent: boolean;
	kind: string;
	metric: string;
	name: string;
	points: Array<{ t: number; v: number }>;
}

// The rows of a k6 `--out csv` file the Metrics tab charts, timestamps in ms epoch.
export interface TTimelineSamples {
	durations: Array<{ ms: number; t: number }>;
	failed: Array<number>;
	vus: Array<{ t: number; v: number }>;
}
