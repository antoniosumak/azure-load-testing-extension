import type { TLoadTestResult } from '../shared/contract.types.ts';
import {
	attempt,
	isMissingDoc,
	latestResults,
	pool,
	promote,
	reportLink,
	resultsFromZip,
	runParameters,
	docId,
	testCatalog,
	toBuildInfo,
	toIndexEntries,
	toResults,
	envValues,
	withAlertOverride,
	yamlDir
} from '../src/ado/map.ts';
import type { TAdoBuild, TBuildInfo, TK6Summary } from '../src/ado/map.types.ts';
import { unzip } from '../src/ado/zip.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';

const fixture = (name: string) =>
	readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const rate: TLoadTestResult = JSON.parse(fixture('dashboard.rate.admin.json'));
const smoke: TLoadTestResult = JSON.parse(fixture('dashboard.smoke.admin.json'));
const RATE_DIR = 'dashboard.rate.2026-12-11-10-15-36',
	SMOKE_DIR = 'dashboard.smoke.2026-12-11-10-15-24';
const rateSummary: TK6Summary = JSON.parse(fixture(`k6/${RATE_DIR}/summary.json`));
const smokeSummary: TK6Summary = JSON.parse(fixture(`k6/${SMOKE_DIR}/summary.json`));

// A zip with the given files; method 8 (deflate) unless `stored` lists the name. CRCs are left 0: unzip does not check them.
function zip(files: Record<string, string | Uint8Array>, stored: Array<string> = []): Uint8Array {
	const local: Array<Buffer> = [],
		central: Array<Buffer> = [];
	let offset = 0;
	for (const [name, text] of Object.entries(files)) {
		const raw = Buffer.from(text),
			method = stored.includes(name) ? 0 : 8;
		const data = method ? deflateRawSync(raw) : raw,
			nameBuf = Buffer.from(name);
		const lh = Buffer.alloc(30);
		lh.writeUInt32LE(0x04_03_4b_50, 0);
		lh.writeUInt16LE(method, 8);
		lh.writeUInt32LE(data.length, 18);
		lh.writeUInt32LE(raw.length, 22);
		lh.writeUInt16LE(nameBuf.length, 26);
		const ch = Buffer.alloc(46);
		ch.writeUInt32LE(0x02_01_4b_50, 0);
		ch.writeUInt16LE(method, 10);
		ch.writeUInt32LE(data.length, 20);
		ch.writeUInt32LE(raw.length, 24);
		ch.writeUInt16LE(nameBuf.length, 28);
		ch.writeUInt32LE(offset, 42);
		local.push(lh, nameBuf, data);
		central.push(ch, nameBuf);
		offset += 30 + nameBuf.length + data.length;
	}
	const cd = Buffer.concat(central),
		end = Buffer.alloc(22);
	end.writeUInt32LE(0x06_05_4b_50, 0);
	end.writeUInt16LE(central.length / 2, 8);
	end.writeUInt16LE(central.length / 2, 10);
	end.writeUInt32LE(cd.length, 12);
	end.writeUInt32LE(offset, 16);
	return new Uint8Array(Buffer.concat([...local, cd, end]));
}

const adoBuild: TAdoBuild = {
	_links: { web: { href: 'https://dev.azure.com/contoso/Shop/_build/results?buildId=4321' } },
	buildNumber: '20261211.2',
	definition: { id: 77 },
	finishTime: '2026-12-11T10:25:00Z',
	id: 4321,
	queueTime: '2026-12-11T10:14:00Z',
	reason: 'manual',
	requestedFor: { displayName: 'Ana Kovač' },
	result: 'succeeded',
	startTime: '2026-12-11T10:15:00Z',
	status: 'completed',
	tags: ['loadtest-heavy']
};
const build: TBuildInfo = toBuildInfo(adoBuild);

test('an ADO build maps to BuildInfo', () => {
	assert.deepEqual(build, {
		buildNumber: '20261211.2',
		definitionId: 77,
		finishedAt: '2026-12-11T10:25:00Z',
		heavy: true,
		id: 4321,
		requestedBy: 'Ana Kovač',
		result: 'succeeded',
		startedAt: '2026-12-11T10:15:00Z',
		status: 'completed',
		webUrl: 'https://dev.azure.com/contoso/Shop/_build/results?buildId=4321'
	});
});

test('scheduled builds are requested by Scheduled; a queued build falls back to queueTime and has no heavy tag', () => {
	const b = toBuildInfo({
		...adoBuild,
		finishTime: undefined,
		reason: 'schedule',
		result: undefined,
		startTime: undefined,
		status: 'notStarted',
		tags: []
	});
	assert.equal(b.requestedBy, 'Scheduled');
	assert.equal(b.startedAt, '2026-12-11T10:14:00Z');
	assert.equal(b.heavy, false);
});

test('unzip reads stored and deflated entries', async () => {
	const entries = unzip(
		zip({ 'a/deflated.txt': 'squeezed '.repeat(100), 'a/stored.txt': 'plain' }, ['a/stored.txt'])
	);
	assert.deepEqual(
		entries.map(e => e.name),
		['a/deflated.txt', 'a/stored.txt']
	);
	const text = async (i: number) => new TextDecoder().decode(await entries[i].read());
	assert.equal(await text(0), 'squeezed '.repeat(100));
	assert.equal(await text(1), 'plain');
	assert.throws(() => unzip(new Uint8Array(40)), /Not a zip/);
});

test('the Dec 11 k6 summaries convert to the fixture results', () => {
	const [r] = toResults([{ dir: RATE_DIR, hasReport: true, summary: rateSummary }]);
	assert.deepEqual(r, rate);
	assert.deepEqual(toResults([{ dir: SMOKE_DIR, hasReport: false, summary: smokeSummary }]), [
		smoke
	]);
});

test('a summary without meta.scope is the screen named by its test; roles map to accounts, unknown roles are skipped', () => {
	assert.equal(rateSummary.meta.scope, undefined);
	const agent = {
		...rateSummary,
		meta: {
			...rateSummary.meta,
			params: { ...rateSummary.meta.params, role: 'Agent' },
			scope: 'screen:dashboard'
		}
	};
	const processor = {
		...agent,
		meta: { ...agent.meta, params: { ...rateSummary.meta.params, role: 'Processor' } }
	};
	const other = {
		...rateSummary,
		meta: { ...rateSummary.meta, params: { ...rateSummary.meta.params, role: 'Guest' } }
	};
	const out = toResults([
		{ dir: 'x', hasReport: false, summary: agent },
		{ dir: 'z', hasReport: false, summary: processor },
		{ dir: 'y', hasReport: false, summary: other }
	]);
	assert.deepEqual(
		out.map(r => [r.meta.scope, r.meta.account, r.meta.reports]),
		[
			['screen:dashboard', 'agent', []],
			['screen:dashboard', 'processor', []]
		]
	);
});

test('a multi-test scope merges its tests into one result', () => {
	const as = ({ ms, name, runId }: { ms: number; name: string; runId: string }): TK6Summary => ({
		...rateSummary,
		meta: { ...rateSummary.meta, runId, scope: 'all-screens', test: name },
		state: { testRunDurationMs: ms }
	});
	const [r, ...rest] = toResults([
		{
			dir: 'a.rate.2026-12-11-10-15-36',
			hasReport: true,
			summary: as({ ms: 100_000, name: 'a', runId: '2026-12-11-10-15-36' })
		},
		{
			dir: 'b.rate.2026-12-11-10-15-36',
			hasReport: true,
			summary: as({ ms: 300_000, name: 'b', runId: '2026-12-11-10-15-36' })
		}
	]);
	assert.equal(rest.length, 0);
	assert.equal(r.meta.scope, 'all-screens');
	assert.equal(r.meta.durationS, 300);
	assert.equal(r.meta.startedAt, '2026-12-11T10:15:36Z');
	assert.deepEqual(r.meta.reports, [
		'a.rate.2026-12-11-10-15-36/report.html',
		'b.rate.2026-12-11-10-15-36/report.html'
	]);
	assert.deepEqual(r.totals, {
		failed: 0,
		peakVus: 48,
		requests: 7480,
		rps: 17.81,
		timeouts: 0,
		ttfbP95: 604.5
	});
	// Each test keeps its own thresholds, tagged with the test; same-named checks add up.
	assert.equal(r.thresholds?.length, 8);
	assert.deepEqual(new Set(r.thresholds?.map(t => t.test)), new Set(['a', 'b']));
	assert.equal(r.checks?.length, 31);
	assert.equal(r.checks?.[0].passes, rate.checks![0].passes * 2);
	assert.equal(r.endpoints.length, 64);
	assert.deepEqual(new Set(r.endpoints.map(e => e.screen)), new Set(['a', 'b']));
	assert.equal(r.screens.length, 2);
	assert.ok(r.endpoints.every((e, i) => i === 0 || r.endpoints[i - 1].p95 >= e.p95));
});

test('resultsFromZip reads every summary in the artifact and notes which have a report', async () => {
	const results = await resultsFromZip(
		zip({
			[`loadtest-results-1/${RATE_DIR}/report.html`]: '<html></html>',
			[`loadtest-results-1/${RATE_DIR}/summary.json`]: JSON.stringify(rateSummary),
			[`loadtest-results-1/${SMOKE_DIR}/summary.json`]: JSON.stringify(smokeSummary),
			'loadtest-results-1/broken.rate.x/summary.json': '{not json',
			'loadtest-results-1/latest.txt': `results/${RATE_DIR}\n`
		})
	);
	assert.deepEqual(
		results.sort((a, b) => a.meta.profile.localeCompare(b.meta.profile)),
		[rate, smoke]
	);
});

const azMetric = ({
	data,
	id,
	metric,
	unit = 'Percent'
}: {
	data: Array<[string, number]>;
	id: string;
	metric: string;
	unit?: string;
}) => ({
	id: `/subscriptions/s/resourceGroups/rg/providers/${id}/providers/Microsoft.Insights/metrics/${metric}`,
	name: { localizedValue: metric, value: metric },
	timeseries: [
		{ data: data.map(([t, average]) => ({ average, timeStamp: `2026-12-11T${t}:00Z` })) }
	],
	unit
});
const epochS = (t: string) => Date.parse(`2026-12-11T${t}Z`) / 1000;
const PLAN = 'Microsoft.Web/serverfarms/plan-uat';

test('server metrics: Azure Monitor and agent samples are cut to the run in 1-minute averages', async () => {
	const [result] = await resultsFromZip(
		zip({
			[`loadtest-results-1/${RATE_DIR}/summary.json`]: JSON.stringify(rateSummary),
			'loadtest-results-1/server/agent-cpu.tsv': `${epochS('10:15:40')} 20\n${epochS('10:15:50')} 30\nnot a sample\n${epochS('10:16:10')} 92\n`,
			'loadtest-results-1/server/plan.json': JSON.stringify({
				value: [
					azMetric({
						data: [
							['10:14', 99],
							['10:15', 40],
							['10:16', 95],
							['10:22', 50],
							['10:23', 99]
						],
						id: PLAN,
						metric: 'CpuPercentage'
					}),
					azMetric({ data: [['10:15', 1200]], id: PLAN, metric: 'Requests', unit: 'Count' })
				]
			}),
			'loadtest-results-1/server/sql.json': JSON.stringify({
				value: [
					{
						...azMetric({
							data: [],
							id: 'Microsoft.Sql/servers/sql-uat/databases/bic',
							metric: 'dtu_consumption_percent'
						}),
						timeseries: []
					}
				]
			})
		})
	);
	assert.deepEqual(result.server, [
		{
			agent: false,
			kind: 'App Service plan',
			metrics: [{ avg: 61.7, name: 'CPU', peak: 95, points: [40, 95, 50] }],
			name: 'plan-uat'
		},
		{
			agent: false,
			kind: 'Azure SQL database',
			metrics: [{ avg: 0, name: 'DTU', peak: 0, points: [] }],
			name: 'sql-uat / bic'
		},
		{
			agent: true,
			kind: 'Measured on the pipeline agent',
			metrics: [{ avg: 58.5, name: 'CPU', peak: 92, points: [25, 92] }],
			name: 'k6 agent'
		}
	]);
});

test('timeline: k6 csv rows become 10-second buckets from the run start, gzip or plain', async () => {
	const row = ([metric, t, v]: [string, string, number]) =>
		`${metric},${epochS(t)},${v},,,,true,,GET,x`;
	const csv = [
		'metric_name,timestamp,metric_value,check,error,error_code,expected_response,group,method,name',
		row(['http_req_duration', '10:15:30', 9999]),
		row(['http_req_duration', '10:15:37', 300]),
		row(['http_req_duration', '10:15:38', 100]),
		row(['http_req_duration', '10:15:39', 200]),
		row(['vus', '10:15:37', 2]),
		row(['vus', '10:15:40', 3]),
		row(['http_req_duration', '10:15:47', 1000]),
		row(['http_req_failed', '10:15:48', 1]),
		row(['http_req_failed', '10:15:49', 0]),
		row(['vus', '10:15:47', 5]),
		'not,a,row'
	].join('\n');
	const gz = new Uint8Array(
		await new Response(
			new Blob([csv]).stream().pipeThrough(new CompressionStream('gzip'))
		).arrayBuffer()
	);
	for (const timeline of [
		(
			await resultsFromZip(
				zip({
					[`r/${RATE_DIR}/summary.json`]: JSON.stringify(rateSummary),
					[`r/${RATE_DIR}/timeline.csv`]: csv
				})
			)
		)[0].timeline!,
		(
			await resultsFromZip(
				zip({
					[`r/${RATE_DIR}/summary.json`]: JSON.stringify(rateSummary),
					[`r/${RATE_DIR}/timeline.csv.gz`]: gz
				})
			)
		)[0].timeline!
	]) {
		assert.equal(timeline.stepS, 10);
		assert.equal(timeline.p50.length, Math.ceil(rateSummary.state.testRunDurationMs / 10_000));
		assert.deepEqual(timeline.p50.slice(0, 3), [200, 1000, null]);
		assert.deepEqual(timeline.p90.slice(0, 2), [280, 1000]);
		assert.deepEqual(timeline.p95.slice(0, 2), [290, 1000]);
		assert.deepEqual(timeline.requests.slice(0, 3), [3, 1, 0]);
		assert.deepEqual(timeline.failed.slice(0, 3), [0, 1, 0]);
		assert.deepEqual(timeline.vus.slice(0, 3), [3, 5, 0]);
	}
	assert.equal(
		(await resultsFromZip(zip({ [`r/${RATE_DIR}/summary.json`]: JSON.stringify(rateSummary) })))[0]
			.timeline,
		undefined
	);
});

test('latestResults keeps the newest result per key', () => {
	const retry: TLoadTestResult = {
		...rate,
		meta: { ...rate.meta, startedAt: '2026-12-11T11:00:00Z' }
	};
	const out = latestResults([rate, smoke, retry]);
	assert.equal(out.length, 2);
	assert.equal(out.find(r => r.meta.profile === 'rate')!.meta.startedAt, '2026-12-11T11:00:00Z');
});

test('results become index rows; status is against the current baseline', () => {
	const baseline = promote({
		build,
		existing: undefined,
		result: rate,
		setAt: '2026-12-11T12:00:00Z',
		setBy: 'Ana'
	});
	const [r, s] = toIndexEntries({
		baselines: new Map([[baseline.id, baseline]]),
		build,
		results: [rate, smoke]
	});
	assert.equal(r.id, '4321.screen:dashboard.rate.admin.staging');
	assert.equal(r.env, 'staging');
	assert.equal(r.status, 'ok');
	assert.equal(s.status, 'no-baseline');
	assert.deepEqual(r.slowest, { name: 'GET releaseNote', p95: 1172.3 });
	assert.equal(r.screenP95, 4929.3);
	assert.equal(r.requests, 3740);
	assert.equal(r.failPct, 0);
	assert.equal(r.heavy, true);
	assert.equal(r.requestedBy, 'Ana Kovač');
	assert.equal(r.startedAt, rate.meta.startedAt);
	assert.equal(Object.keys(r.endpoints).length, 32);
	assert.deepEqual(r.endpoints['GET releaseNote'], { failPct: 0, p95: 1172.3 });
});

test('a slower run against the baseline is regressed', () => {
	const baseline = promote({ build, existing: undefined, result: rate, setAt: 't', setBy: 'Ana' });
	const slow: TLoadTestResult = {
		...rate,
		endpoints: rate.endpoints.map((e, i) => (i ? e : { ...e, p95: e.p95 * 1.3 }))
	};
	assert.equal(
		toIndexEntries({ baselines: new Map([[baseline.id, baseline]]), build, results: [slow] })[0]
			.status,
		'regressed'
	);
});

test('promoting moves the old baseline into history, newest first', () => {
	const first = promote({
		build: { ...build, buildNumber: '20261201.1', id: 1 },
		existing: undefined,
		result: rate,
		setAt: '2026-12-01T00:00:00Z',
		setBy: 'Ana'
	});
	assert.deepEqual(first.history, []);
	const second = promote({
		build: { ...build, buildNumber: '20261205.1', id: 2 },
		existing: first,
		result: rate,
		setAt: '2026-12-05T00:00:00Z',
		setBy: 'Ivo'
	});
	const third = promote({
		build,
		existing: second,
		result: rate,
		setAt: '2026-12-11T00:00:00Z',
		setBy: 'Mia'
	});
	assert.equal(third.id, 'screen:dashboard.rate.admin.staging');
	assert.equal(third.env, 'staging');
	assert.deepEqual(
		[third.buildId, third.setBy, third.setAt],
		[4321, 'Mia', '2026-12-11T00:00:00Z']
	);
	assert.deepEqual(third.history, [
		{ buildId: 2, buildNumber: '20261205.1', setAt: '2026-12-05T00:00:00Z', setBy: 'Ivo' },
		{ buildId: 1, buildNumber: '20261201.1', setAt: '2026-12-01T00:00:00Z', setBy: 'Ana' }
	]);
	assert.equal(third.endpoints, rate.endpoints);
	assert.equal(third.screens, rate.screens);
});

test('promoting the same build again does not duplicate history', () => {
	const first = promote({
		build: { ...build, id: 1 },
		existing: undefined,
		result: rate,
		setAt: 'a',
		setBy: 'Ana'
	});
	const second = promote({ build, existing: first, result: rate, setAt: 'b', setBy: 'Ivo' });
	assert.deepEqual(
		promote({ build, existing: second, result: rate, setAt: 'c', setBy: 'Mia' }).history,
		second.history
	);
});

test("run parameters split scope into the pipeline's kind + target, all strings", () => {
	assert.deepEqual(
		runParameters({
			heavy: false,
			request: {
				accounts: ['admin', 'agent'],
				env: 'uat',
				profile: 'rate',
				rate: 12,
				scope: 'all-screens',
				vus: 25,
				windowAgreed: false
			}
		}),
		{
			accounts: '["admin","agent"]',
			env: 'uat',
			heavyConfirmed: 'false',
			profile: 'rate',
			rate: '12',
			scope: 'all-screens',
			vus: '25'
		}
	);
	assert.deepEqual(
		runParameters({
			heavy: false,
			request: {
				accounts: ['agent'],
				env: 'uat',
				profile: 'smoke',
				rate: 1,
				scope: 'everything',
				vus: 1,
				windowAgreed: true
			}
		}).scope,
		'everything'
	);
	const p = runParameters({
		heavy: true,
		request: {
			accounts: ['admin'],
			env: 'uat',
			profile: 'load',
			rate: 12,
			scope: 'screen:dashboard',
			vus: 50,
			windowAgreed: true
		}
	});
	assert.deepEqual([p.scope, p.target, p.heavyConfirmed], ['screen', 'dashboard', 'true']);
	const w = runParameters({
		heavy: false,
		request: {
			accounts: ['admin'],
			env: 'uat',
			profile: 'rate',
			rate: 12,
			scope: 'workflow:quote-to-save',
			vus: 1,
			windowAgreed: false
		}
	});
	assert.deepEqual([w.scope, w.target], ['workflow', 'quote-to-save']);
});

test('run parameters pass the environment to the pipeline', () => {
	const p = runParameters({
		heavy: false,
		request: {
			accounts: ['processor'],
			env: 'staging',
			profile: 'smoke',
			rate: 1,
			scope: 'everything',
			vus: 1,
			windowAgreed: false
		}
	});
	assert.equal(p.env, 'staging');
	assert.equal(p.accounts, '["processor"]');
});

test('document ids stay within 50 chars, stable and distinct', () => {
	assert.equal(docId('123.screen:dashboard.rate.admin'), '123.screen:dashboard.rate.admin');
	const a = docId('20261211.screen:quote-to-save-with-endorsements.rate.admin');
	assert.equal(a.length, 50);
	assert.equal(a, docId('20261211.screen:quote-to-save-with-endorsements.rate.admin'));
	assert.notEqual(a, docId('20261211.screen:quote-to-save-with-endorsements.rate.agent'));
});

test('report link points at report.html inside the newest results artifact', () => {
	assert.equal(
		reportLink(
			'https://artprodcus3.artifacts.visualstudio.com/A1/P2/_apis/artifact/abc/content?format=zip',
			`/${rate.meta.reports[0]}`
		),
		'https://artprodcus3.artifacts.visualstudio.com/A1/P2/_apis/artifact/abc/content?format=file&subPath=%2Fdashboard.rate.2026-12-11-10-15-36%2Freport.html'
	);
	assert.deepEqual(
		['loadtest-results-1', 'loadtest-results-12', 'loadtest-results-3'].sort(
			(a, b) => attempt(b) - attempt(a)
		),
		['loadtest-results-12', 'loadtest-results-3', 'loadtest-results-1']
	);
});

test('isMissingDoc recognises only a missing document', () => {
	assert.equal(isMissingDoc({ status: 404 }), true);
	assert.equal(isMissingDoc({ serverError: { typeKey: 'DocumentDoesNotExistException' } }), true);
	assert.equal(isMissingDoc({ status: 409 }), false);
	assert.equal(isMissingDoc({ serverError: { typeKey: 'VersionConflictException' } }), false);
});

test('pool keeps order and runs at most `limit` at once', async () => {
	let running = 0,
		peak = 0;
	const out = await pool({
		fn: async n => {
			running++;
			peak = Math.max(peak, running);
			await new Promise(r => setTimeout(r, 10 - n));
			running--;
			return n * 2;
		},
		items: [1, 2, 3, 4, 5, 6, 7, 8, 9],
		limit: 4
	});
	assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14, 16, 18]);
	assert.equal(peak, 4);
});

test('the repo tests folder splits into screens and workflows by the run.mjs convention', () => {
	assert.equal(yamlDir('loadtests/azure-pipelines.yml'), '/loadtests');
	assert.equal(yamlDir('/azure-pipelines.yml'), '');
	assert.deepEqual(
		testCatalog('/loadtests/tests', [
			'/loadtests/tests/quotes.k6.ts',
			'/loadtests/tests/dashboard.k6.ts',
			'/loadtests/tests/workflows/quote-to-save.k6.ts',
			'/loadtests/tests/helpers.ts',
			'/loadtests/tests/workflows/deep/x.k6.ts',
			'/other/tests/nope.k6.ts'
		]),
		{ screens: ['dashboard', 'quotes'], workflows: ['quote-to-save'] }
	);
});

test('envValues reads the env parameter values from the pipeline YAML', () => {
	const block = [
		'trigger: none',
		'parameters:',
		'  - name: scope',
		'    values: [dashboard]',
		"  - name: 'env' # where to run",
		'    type: string',
		'    values:',
		'      - uat',
		'      - "staging" # shared',
		'  - name: profile',
		'    values: [smoke]',
		'jobs:',
		'  - job: run',
		'    variables:',
		'      - name: env',
		'        values: [nope]'
	].join('\r\n');
	assert.deepEqual(envValues(block), ['uat', 'staging']);
	assert.deepEqual(envValues('parameters:\n- name: env\n  values: [ uat, "prod" ]\n'), [
		'uat',
		'prod'
	]);
	assert.deepEqual(envValues('parameters:\n- name: env\n  values:\n  - uat\n  default: uat\n'), [
		'uat'
	]);
	assert.deepEqual(envValues('parameters:\n- name: env\n  type: string\n'), []);
	assert.deepEqual(envValues('jobs: []\n'), []);
});

test('saving one alert override keeps the others, and saving none drops it', () => {
	const doc = { id: 'a', key: 'k', limits: { p90: { limit: 5 }, p95: { limit: 1, window: 60 } } };
	assert.deepEqual(withAlertOverride(doc, { override: { window: 20 }, ruleId: 'p95' }), {
		...doc,
		limits: { p90: { limit: 5 }, p95: { window: 20 } }
	});
	assert.deepEqual(withAlertOverride(doc, { override: undefined, ruleId: 'p95' }).limits, {
		p90: { limit: 5 }
	});
});

test('placeholder thresholds (max>=0, rate>=0) are dropped; a failed one fails the run', () => {
	const [r] = toResults([{ dir: RATE_DIR, hasReport: true, summary: rateSummary }]);
	assert.ok(r.thresholds?.every(t => !/>=0$/.test(t.condition)));
	const failing = structuredClone(rateSummary);
	failing.metrics.http_req_duration.thresholds = { 'p(95)<2000': { ok: false } };
	const [f] = toResults([{ dir: RATE_DIR, hasReport: true, summary: failing }]);
	const info: TBuildInfo = {
		buildNumber: '1',
		definitionId: 1,
		heavy: false,
		id: 1,
		requestedBy: 'x',
		startedAt: '',
		status: 'completed',
		webUrl: ''
	};
	const [entry] = toIndexEntries({ baselines: new Map(), build: info, results: [f] });
	assert.equal(entry.status, 'failing');
	assert.equal(entry.thresholdsFailed, 1);
	assert.equal(
		toIndexEntries({ baselines: new Map(), build: info, results: [r] })[0].status,
		'no-baseline'
	);
});
