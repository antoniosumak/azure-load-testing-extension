// Pure mapping between ADO payloads, results and stored documents. Kept apart from data.ts because the SDK needs a window.
import {
	epKey,
	failedThresholds,
	failPct,
	HEAVY_TAG,
	resultKey,
	runStatus,
	screenP95,
	slowest
} from '../../shared/contract.ts';
import type {
	TAccount,
	TAlertLimits,
	TAlertOverride,
	TBaseline,
	TBaselineRef,
	TEndpointMetrics,
	TCheck,
	TLoadTestResult,
	TRunIndexEntry,
	TScreenMetrics,
	TServerResource,
	TStartRunRequest,
	TThreshold
} from '../../shared/contract.types.ts';
import type {
	TAdoBuild,
	TAzMetrics,
	TBuildInfo,
	TDocError,
	TIndexInput,
	TK6Group,
	TK6Run,
	TK6Summary,
	TServerSeries,
	TTestCatalog,
	TTimelineSamples
} from './map.types.ts';
import { unzip } from './zip.ts';

export const toBuildInfo = (b: TAdoBuild): TBuildInfo => ({
	buildNumber: b.buildNumber,
	definitionId: b.definition.id,
	finishedAt: b.finishTime,
	heavy: (b.tags ?? []).includes(HEAVY_TAG),
	id: b.id,
	requestedBy: b.reason === 'schedule' ? 'Scheduled' : (b.requestedFor?.displayName ?? ''),
	result: b.result,
	startedAt: b.startTime ?? b.queueTime,
	status: b.status,
	webUrl: b._links.web.href
});

const r1 = (n = 0) => Math.round(n * 10) / 10;
const r2 = (n = 0) => Math.round(n * 100) / 100;
const ACCOUNT_BY_ROLE = new Map<string, TAccount>([
	['Administrator', 'admin'],
	['Agent', 'agent'],
	['Processor', 'processor']
]);
const runIdToIso = (id: string) =>
	id.replace(/^(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})-(\d{2})$/, '$1T$2:$3:$4Z');

// The loadtests declare `max>=0` / `rate>=0` on every tagged submetric only so k6 puts it in the summary: not a real pass mark.
const PLACEHOLDER_THRESHOLD = /^(max|min|avg|med|count|rate|value)>=0$/;

function thresholdsOf(s: TK6Summary, test: string | undefined): Array<TThreshold> {
	return Object.entries(s.metrics).flatMap(([metric, { thresholds }]) =>
		Object.entries(thresholds ?? {})
			.filter(([condition]) => !PLACEHOLDER_THRESHOLD.test(condition))
			.map(([condition, { ok }]) => ({ condition, metric, ok, ...(test && { test }) }))
	);
}

const checksOf = (g: TK6Group | undefined): Array<TCheck> =>
	g
		? [
				...g.checks.map(({ fails, name, passes }) => ({ fails, name, passes })),
				...g.groups.flatMap(checksOf)
			]
		: [];

// Same-named checks from several tests or groups add up.
function mergeChecks(checks: Array<TCheck>): Array<TCheck> {
	const byName = new Map<string, TCheck>();
	for (const c of checks) {
		const prev = byName.get(c.name);
		byName.set(
			c.name,
			prev ? { ...prev, fails: prev.fails + c.fails, passes: prev.passes + c.passes } : c
		);
	}
	return [...byName.values()].sort((a, b) => b.fails - a.fails || a.name.localeCompare(b.name));
}

function convertOne(s: TK6Summary, screen: string | undefined) {
	const m = s.metrics,
		failed = m.http_req_failed?.values;
	const endpoints: Array<TEndpointMetrics> = [];
	const screens: Array<TScreenMetrics> = [];
	for (const [key, { values }] of Object.entries(m)) {
		const name = key.match(/^http_req_duration\{name:(.+)\}$/)?.[1];
		const screenName = key.match(/^screen_duration\{screen:(.+)\}$/)?.[1];
		if (name) {
			// k6 rate metrics count true samples as passes: for http_req_failed a pass is a failed request.
			const f = m[`http_req_failed{name:${name}}`]?.values;
			const endpoint: TEndpointMetrics = {
				count: f ? f.passes + f.fails : 0,
				failPct: r2((f?.rate ?? 0) * 100),
				method: name.split(' ')[0],
				name,
				p50: r1(values.med),
				p95: r1(values['p(95)'])
			};
			if (screen) {
				endpoint.screen = screen;
			}
			endpoints.push(endpoint);
		} else if (screenName) {
			// A screen loads once per iteration, and the summary has no per-screen failure rate, so the test's is used.
			screens.push({
				count: m.iterations?.values.count ?? 0,
				failPct: r2((failed?.rate ?? 0) * 100),
				name: screenName,
				p50: r1(values.med),
				p95: r1(values['p(95)'])
			});
		}
	}
	return {
		checks: checksOf(s.root_group),
		endpoints,
		failed: failed?.passes ?? 0,
		peakVus: m.vus_max?.values.max ?? 0,
		requests: m.http_reqs?.values.count ?? 0,
		rps: m.http_reqs?.values.rate ?? 0,
		screens,
		thresholds: thresholdsOf(s, screen),
		ttfbP95: m.http_req_waiting?.values['p(95)'] ?? 0
	};
}

// Raw k6 runs -> one result per scope/profile/account/env. A multi-test scope (all-screens, everything) merges its tests,
// tagging each endpoint with the test it came from.
export function toResults(runs: Array<TK6Run>): Array<TLoadTestResult> {
	const groups = new Map<string, { account: TAccount; runs: Array<TK6Run> }>();
	for (const run of runs) {
		const { meta } = run.summary;
		const account = ACCOUNT_BY_ROLE.get(meta.params.role);
		if (!account) {
			continue;
		}
		const key = [
			meta.scope ?? `screen:${meta.test}`,
			meta.profile,
			meta.params.role,
			meta.env,
			meta.runId
		].join('|');
		const group = groups.get(key) ?? { account, runs: [] };
		group.runs.push(run);
		groups.set(key, group);
	}
	return latestResults(
		[...groups.values()].map(({ account, runs: group }) => {
			const first = group[0].summary.meta;
			const parts = group.map(run =>
				convertOne(run.summary, group.length > 1 ? run.summary.meta.test : undefined)
			);
			const { maxVus, rate, vus } = first.params;
			const sum = (pick: (p: (typeof parts)[number]) => number) =>
				parts.reduce((n, p) => n + pick(p), 0);
			return {
				checks: mergeChecks(parts.flatMap(p => p.checks)),
				endpoints: parts.flatMap(p => p.endpoints).sort((a, b) => b.p95 - a.p95),
				meta: {
					account,
					durationS: Math.max(
						...group.map(run => Math.round(run.summary.state.testRunDurationMs / 1000))
					),
					env: first.env,
					params: {
						...(rate !== undefined && { rate }),
						...(vus !== undefined && { vus }),
						...(maxVus !== undefined && { maxVus })
					},
					profile: first.profile,
					reports: group.filter(run => run.hasReport).map(run => `${run.dir}/report.html`),
					role: first.params.role,
					scope: first.scope ?? `screen:${first.test}`,
					startedAt: group.map(run => runIdToIso(run.summary.meta.runId)).sort()[0]
				},
				screens: parts.flatMap(p => p.screens),
				thresholds: parts.flatMap(p => p.thresholds),
				...timelineOf(group),
				// ponytail: a merged scope's tests are taken to run side by side (durationS is their max), so rates and VUs add up.
				totals: {
					failed: sum(p => p.failed),
					peakVus: sum(p => p.peakVus),
					requests: sum(p => p.requests),
					rps: r2(sum(p => p.rps)),
					timeouts: 0,
					ttfbP95: r1(Math.max(...parts.map(p => p.ttfbP95)))
				},
				version: 1 as const
			};
		})
	);
}

// Every <dir>/summary.json in the artifact zip, wherever the zip roots the artifact's folders.
export async function resultsFromZip(bytes: Uint8Array): Promise<Array<TLoadTestResult>> {
	const entries = unzip(bytes);
	const names = new Set(entries.map(e => e.name));
	const decoder = new TextDecoder();
	const runs = await Promise.all(
		entries
			.filter(e => /(^|\/)[^/]+\/summary\.json$/.test(e.name))
			.map(async (e): Promise<TK6Run | undefined> => {
				const folder = e.name.slice(0, -'/summary.json'.length);
				try {
					// SAFETY: k6's handleSummary writes this file; the meta.runId check below drops anything else.
					const summary = JSON.parse(decoder.decode(await e.read())) as TK6Summary;
					if (!summary?.meta?.runId) {
						return undefined;
					}
					const csv = entries.find(
						x => x.name === `${folder}/timeline.csv` || x.name === `${folder}/timeline.csv.gz`
					);
					return {
						dir: folder.split('/').pop()!,
						hasReport: names.has(`${folder}/report.html`),
						...(csv && {
							samples: timelineSamples(
								decoder.decode(
									csv.name.endsWith('.gz') ? await gunzip(await csv.read()) : await csv.read()
								)
							)
						}),
						summary
					};
				} catch {
					return undefined;
				}
			})
	);
	const series = (
		await Promise.all(
			entries
				.filter(e => /(^|\/)server\/[^/]+\.(json|tsv)$/.test(e.name))
				.map(async e => {
					const text = decoder.decode(await e.read());
					try {
						// SAFETY: the pipeline's Azure Monitor step writes `az monitor metrics list -o json` here; azSeries reads only what it finds.
						return e.name.endsWith('.tsv')
							? [agentSeries(text)]
							: azSeries(JSON.parse(text) as TAzMetrics);
					} catch {
						return [];
					}
				})
		)
	).flat();
	return toResults(runs.filter(r => r !== undefined)).map(r => {
		const server = serverFor({ result: r, series });
		return server ? { ...r, server } : r;
	});
}

const gunzip = async (data: Uint8Array) =>
	new Uint8Array(
		await new Response(
			new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('gzip'))
		).arrayBuffer()
	);

// ponytail: the whole CSV is decoded and split in memory, fine for the filtered file overview.md asks for; stream it if soak runs get too big.
export function timelineSamples(csv: string): TTimelineSamples {
	const samples: TTimelineSamples = { durations: [], failed: [], vus: [] };
	const lines = csv.split('\n');
	const head = lines[0].split(',');
	const [mi, ti, vi] = ['metric_name', 'timestamp', 'metric_value'].map(h => head.indexOf(h));
	if (mi < 0 || ti < 0 || vi < 0) {
		return samples;
	}
	const width = Math.max(mi, ti, vi) + 1;
	for (const line of lines.slice(1)) {
		const f = line.split(',', width);
		const raw = Number(f[ti]);
		// k6 writes unix seconds by default; unix_milli and rfc3339 are its other time formats.
		const t = Number.isNaN(raw) ? Date.parse(f[ti]) : raw * (raw > 1e11 ? 1 : 1000);
		const v = Number(f[vi]);
		if (Number.isNaN(t) || Number.isNaN(v)) {
			continue;
		}
		if (f[mi] === 'http_req_duration') {
			samples.durations.push({ ms: v, t });
		} else if (f[mi] === 'http_req_failed' && v === 1) {
			samples.failed.push(t);
		} else if (f[mi] === 'vus') {
			samples.vus.push({ t, v });
		}
	}
	return samples;
}

export const TIMELINE_STEP_S = 10;

// Linear interpolation between closest ranks, as k6 computes p(N).
function percentile(sorted: Array<number>, p: number) {
	const pos = (sorted.length - 1) * p;
	const lo = Math.floor(pos);
	return r1(sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (pos - lo));
}

// A merged scope's tests run side by side, so their samples share buckets and their VUs add up.
function timelineOf(group: Array<TK6Run>): Pick<TLoadTestResult, 'timeline'> {
	const runs = group.filter(run => run.samples?.durations.length);
	if (!runs.length) {
		return {};
	}
	const start = Math.min(...group.map(run => Date.parse(runIdToIso(run.summary.meta.runId))));
	const durationS = Math.max(...group.map(run => run.summary.state.testRunDurationMs / 1000));
	const n = Math.max(1, Math.ceil(durationS / TIMELINE_STEP_S));
	const bucket = (t: number) => Math.floor((t - start) / 1000 / TIMELINE_STEP_S);
	const inRange = (b: number) => b >= 0 && b < n;
	const durations = Array.from({ length: n }, (): Array<number> => []);
	const failed = Array.from({ length: n }, () => 0);
	const vus = Array.from({ length: n }, () => 0);
	for (const { samples } of runs) {
		if (!samples) {
			continue;
		}
		for (const d of samples.durations) {
			const b = bucket(d.t);
			if (inRange(b)) {
				durations[b].push(d.ms);
			}
		}
		for (const t of samples.failed) {
			const b = bucket(t);
			if (inRange(b)) {
				failed[b]++;
			}
		}
		const peak = Array.from({ length: n }, () => 0);
		for (const s of samples.vus) {
			const b = bucket(s.t);
			if (inRange(b)) {
				peak[b] = Math.max(peak[b], s.v);
			}
		}
		peak.forEach((v, b) => (vus[b] += v));
	}
	const sorted = durations.map(d => d.sort((a, b) => a - b));
	const pick = (p: number) => sorted.map(d => (d.length ? percentile(d, p) : null));
	return {
		timeline: {
			failed,
			p50: pick(0.5),
			p90: pick(0.9),
			p95: pick(0.95),
			requests: durations.map(d => d.length),
			stepS: TIMELINE_STEP_S,
			vus
		}
	};
}

const METRIC_LABEL = new Map([
	['cpupercentage', 'CPU'],
	['cpu_percent', 'CPU'],
	['dtu_consumption_percent', 'DTU'],
	['memorypercentage', 'Memory'],
	['node_cpu_usage_percentage', 'Node CPU'],
	['node_memory_working_set_percentage', 'Node memory'],
	['normalizedruconsumption', 'Normalized RU'],
	['percentprocessortime', 'CPU'],
	['usedmemorypercentage', 'Memory']
]);
const RESOURCE_KIND = new Map([
	['microsoft.cache/redis', 'Azure Cache for Redis'],
	['microsoft.containerservice/managedclusters', 'AKS cluster'],
	['microsoft.documentdb/databaseaccounts', 'Azure Cosmos DB account'],
	['microsoft.sql/servers/databases', 'Azure SQL database'],
	['microsoft.web/serverfarms', 'App Service plan'],
	['microsoft.web/sites', 'App Service']
]);

// ".../providers/Microsoft.Sql/servers/s1/databases/db/providers/Microsoft.Insights/metrics/x" -> "s1 / db", "Azure SQL database".
export function azResource(id: string) {
	const [ns = '', ...rest] = (
		id.split(/\/providers\/microsoft\.insights\//i)[0].split('/providers/')[1] ?? ''
	).split('/');
	const type = [ns, ...rest.filter((_, i) => i % 2 === 0)].join('/');
	return {
		kind: RESOURCE_KIND.get(type.toLowerCase()) ?? type,
		name: rest.filter((_, i) => i % 2 === 1).join(' / ')
	};
}

// Percent metrics only: the panel draws every metric on one 0-100% scale.
export const azSeries = (file: TAzMetrics): Array<TServerSeries> =>
	(file.value ?? [])
		.filter(m => (m.unit ?? 'Percent') === 'Percent')
		.map(m => ({
			...azResource(m.id),
			agent: false,
			metric: METRIC_LABEL.get(m.name.value.toLowerCase()) ?? m.name.localizedValue,
			points: (m.timeseries ?? [])
				.flatMap(s => s.data ?? [])
				.flatMap(d =>
					d.average === undefined ? [] : [{ t: Date.parse(d.timeStamp), v: d.average }]
				)
		}));

// The agent CPU sampler's lines: "<epoch seconds> <percent busy>".
export const agentSeries = (tsv: string): TServerSeries => ({
	agent: true,
	kind: 'Measured on the pipeline agent',
	metric: 'CPU',
	name: 'k6 agent',
	points: tsv
		.split('\n')
		.map(line => line.trim().split(/\s+/))
		.filter(([t, v]) => /^\d+$/.test(t ?? '') && /^\d+(\.\d+)?$/.test(v ?? ''))
		.map(([t, v]) => ({ t: Number.parseInt(t, 10) * 1000, v: Number.parseFloat(v) }))
});

// The series cut to the result's run, in 1-minute averages from the minute it started; the agent sorts last.
// ponytail: a minute with no point is skipped, so a gap shifts later points left; Azure Monitor rarely leaves gaps at PT1M.
export function serverFor({
	result,
	series
}: {
	result: TLoadTestResult;
	series: Array<TServerSeries>;
}): Array<TServerResource> | undefined {
	if (!series.length) {
		return undefined;
	}
	const start = Date.parse(result.meta.startedAt);
	const from = start - (start % 60_000),
		to = start + result.meta.durationS * 1000;
	const byName = new Map<string, TServerResource>();
	for (const s of series) {
		const minutes = new Map<number, Array<number>>();
		for (const p of s.points.filter(q => q.t >= from && q.t <= to)) {
			const m = Math.floor((p.t - from) / 60_000);
			minutes.set(m, [...(minutes.get(m) ?? []), p.v]);
		}
		const points = [...minutes.entries()]
			.sort((a, b) => a[0] - b[0])
			.map(([, vs]) => r1(vs.reduce((a, b) => a + b, 0) / vs.length));
		const res = byName.get(s.name) ?? { agent: s.agent, kind: s.kind, metrics: [], name: s.name };
		res.metrics.push({
			avg: points.length ? r1(points.reduce((a, b) => a + b, 0) / points.length) : 0,
			name: s.metric,
			peak: points.length ? Math.max(...points) : 0,
			points
		});
		byName.set(s.name, res);
	}
	return [...byName.values()].sort((a, b) => Number(a.agent) - Number(b.agent));
}

// A rerun or a second run of the same scope/profile/account/env in one job: keep the newest.
export function latestResults(results: Array<TLoadTestResult>): Array<TLoadTestResult> {
	const byKey = new Map<string, TLoadTestResult>();
	for (const r of results) {
		const prev = byKey.get(resultKey(r.meta));
		if (!prev || r.meta.startedAt > prev.meta.startedAt) {
			byKey.set(resultKey(r.meta), r);
		}
	}
	return [...byKey.values()];
}

export const toIndexEntries = ({ baselines, build, results }: TIndexInput): Array<TRunIndexEntry> =>
	results.map(r => {
		const top = slowest(r);
		return {
			account: r.meta.account,
			buildId: build.id,
			buildNumber: build.buildNumber,
			endpoints: Object.fromEntries(
				r.endpoints.map(e => [epKey(e), { failPct: e.failPct, p95: e.p95 }])
			),
			env: r.meta.env,
			failPct: failPct(r),
			heavy: build.heavy,
			id: docId(`${build.id}.${resultKey(r.meta)}`),
			peakVus: r.totals.peakVus,
			profile: r.meta.profile,
			requestedBy: build.requestedBy,
			requests: r.totals.requests,
			rps: r.totals.rps,
			scope: r.meta.scope,
			screenP95: screenP95(r),
			slowest: top && { name: top.name, p95: top.p95 },
			startedAt: r.meta.startedAt,
			status: runStatus(r, baselines.get(resultKey(r.meta))),
			thresholdsFailed: failedThresholds(r).length
		};
	});

export const newestFirst = (a: TRunIndexEntry, b: TRunIndexEntry) =>
	b.startedAt.localeCompare(a.startedAt) || b.buildId - a.buildId;

const baselineRef = (b: TBaselineRef): TBaselineRef => ({
	buildId: b.buildId,
	buildNumber: b.buildNumber,
	setAt: b.setAt,
	setBy: b.setBy
});

export function promote({
	build,
	existing,
	result: r,
	setAt,
	setBy
}: {
	build: TBuildInfo;
	existing: TBaseline | undefined;
	result: TLoadTestResult;
	setAt: string;
	setBy: string;
}): TBaseline {
	let history: Array<TBaselineRef> = [];
	if (existing?.buildId === build.id) {
		history = existing.history;
	} else if (existing) {
		history = [baselineRef(existing), ...existing.history];
	}
	return {
		account: r.meta.account,
		buildId: build.id,
		buildNumber: build.buildNumber,
		endpoints: r.endpoints,
		env: r.meta.env,
		history,
		id: docId(resultKey(r.meta)),
		profile: r.meta.profile,
		scope: r.meta.scope,
		screens: r.screens,
		setAt,
		setBy
	};
}

// Template parameter values are strings; the pipeline declares accounts as `type: object`, which parses the JSON.
// The pipeline's scope is the kind (screen | workflow | all-screens | everything) and target the screen or workflow name.
export function runParameters({
	heavy,
	request: r
}: {
	heavy: boolean;
	request: TStartRunRequest;
}) {
	const [kind, target] = r.scope.split(':');
	return {
		accounts: JSON.stringify(r.accounts),
		env: r.env,
		heavyConfirmed: String(heavy && r.windowAgreed),
		profile: r.profile,
		rate: String(r.rate),
		scope: kind,
		...(target && { target }),
		vus: String(r.vus)
	};
}

// The alert limits document with one rule's override replaced, or dropped when it is undefined.
export function withAlertOverride(
	doc: TAlertLimits,
	{ override, ruleId }: { override: TAlertOverride | undefined; ruleId: string }
): TAlertLimits {
	const { [ruleId]: _old, ...limits } = doc.limits;
	if (override) {
		limits[ruleId] = override;
	}
	return { ...doc, limits };
}

// Extension Data Service document ids are capped at 50 chars; longer keys keep a readable prefix plus a hash.
export function docId(key: string): string {
	if (key.length <= 50) {
		return key;
	}
	let h = 0x81_1c_9d_c5;
	for (const c of key) {
		h = Math.imul(h ^ c.charCodeAt(0), 0x01_00_01_93);
	}
	return `${key.slice(0, 41)}~${(h >>> 0).toString(16).padStart(8, '0')}`;
}

// A PipelineArtifact's downloadUrl ends in content?format=zip; format=file&subPath= serves one file (as dotnet/arcade's ArtifactUrlHelper does).
export function reportLink(downloadUrl: string, path: string): string {
	const u = new URL(downloadUrl);
	u.search = `?format=file&subPath=${encodeURIComponent(path)}`;
	return u.toString();
}

export const attempt = (artifactName: string) => Number(artifactName.split('-').pop()) || 0;

export const isMissingDoc = (e: TDocError) =>
	e.status === 404 || e.serverError?.typeKey === 'DocumentDoesNotExistException';

export async function pool<T, R>({
	fn,
	items,
	limit
}: {
	fn: (t: T) => Promise<R>;
	items: Array<T>;
	limit: number;
}): Promise<Array<R>> {
	const out: Array<R> = new Array(items.length);
	let next = 0;
	const worker = async () => {
		for (let i = next++; i < items.length; i = next++) {
			out[i] = await fn(items[i]);
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
	return out;
}

// Screens are <dir>/tests/<name>.k6.ts and workflows <dir>/tests/workflows/<name>.k6.ts, as in the loadtests package's run.mjs.
export function testCatalog(testsDir: string, paths: Array<string>): TTestCatalog {
	const screens: Array<string> = [];
	const workflows: Array<string> = [];
	for (const path of paths) {
		const rest = path.startsWith(`${testsDir}/`) ? path.slice(testsDir.length + 1) : '';
		const match = /^(workflows\/)?([^/]+)\.k6\.ts$/.exec(rest);
		if (match?.[2]) {
			(match[1] ? workflows : screens).push(match[2]);
		}
	}
	return { screens: screens.sort(), workflows: workflows.sort() };
}

// The folder holding the pipeline YAML, as a repo path: 'loadtests/azure-pipelines.yml' -> '/loadtests'.
export const yamlDir = (yamlFilename: string): string =>
	`/${yamlFilename.replace(/^\/+/, '')}`.replace(/\/[^/]*$/, '');

const clean = (s: string) =>
	s
		.replace(/\s+#.*$/, '')
		.trim()
		.replace(/^(['"])(.*)\1$/, '$2');
const indent = (line: string) => line.search(/\S/);
const until = (xs: Array<string>, stop: (line: string) => boolean) => {
	const i = xs.findIndex(stop);
	return i < 0 ? xs : xs.slice(0, i);
};

// The values listed for the pipeline YAML's top-level `env` parameter (block or flow list); empty when it lists none.
// ponytail: a line scan, not a YAML parser; parameters from templates or anchors are not followed.
export function envValues(yaml: string): Array<string> {
	const lines = yaml.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#'));
	const start = lines.findIndex(l => /^parameters:\s*$/.test(l));
	if (start < 0) {
		return [];
	}
	const params = until(lines.slice(start + 1), l => indent(l) === 0 && !l.startsWith('-'));
	const item = params.findIndex(l => clean(/^\s*-\s+name:(.*)$/.exec(l)?.[1] ?? '') === 'env');
	if (item < 0) {
		return [];
	}
	const itemIndent = indent(params[item]);
	const fields = until(params.slice(item + 1), l => indent(l) <= itemIndent);
	const at = fields.findIndex(l => /^\s*values:/.test(l));
	if (at < 0) {
		return [];
	}
	const inline = clean(fields[at].replace(/^\s*values:/, ''));
	if (inline.startsWith('[')) {
		return inline
			.replaceAll(/^\[|\]$/g, '')
			.split(',')
			.map(clean)
			.filter(Boolean);
	}
	const values: Array<string> = [];
	for (const line of fields.slice(at + 1)) {
		const match = /^\s*-\s+(.*)$/.exec(line);
		if (!match || indent(line) < indent(fields[at])) {
			break;
		}
		values.push(clean(match[1]));
	}
	return values.filter(Boolean);
}
