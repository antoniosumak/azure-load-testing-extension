import type { TBaseline, TRunIndexEntry } from '../shared/contract.types.ts';
import {
	baselineCandidates,
	baselineValue,
	normalRange,
	baselineRows,
	baselineSummary,
	changeNote,
	chartGeometry,
	defaultChecked,
	defaultEndpoint,
	endpointNames,
	filterOptions,
	heavyReasons,
	runStats,
	filterRuns,
	fmtMs,
	fmtPct,
	trendSeries,
	yAxis
} from '../src/hub/logic.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const UP = 'POST Orders';
const run = (
	o: Partial<TRunIndexEntry> & Pick<TRunIndexEntry, 'buildId' | 'startedAt'>
): TRunIndexEntry => ({
	account: 'admin',
	buildNumber: `2026120${o.buildId}`,
	endpoints: {},
	env: 'uat',
	failPct: 0,
	heavy: false,
	id: `${o.buildId}.screen:dashboard.${o.profile ?? 'load'}.${o.account ?? 'admin'}.${o.env ?? 'uat'}`,
	profile: 'load',
	requestedBy: 'Antonio Šumak',
	requests: 0,
	scope: 'screen:dashboard',
	screenP95: 0,
	status: 'no-baseline',
	...o
});

const vu50 = run({
	buildId: 2,
	endpoints: { [UP]: { failPct: 0, p95: 14_700 } },
	heavy: true,
	requests: 15_790,
	slowest: { name: UP, p95: 14_700 },
	startedAt: '2026-12-07T17:40:00Z'
});
const vu100 = run({
	buildId: 5,
	endpoints: { [UP]: { failPct: 26, p95: 30_200 } },
	failPct: 26,
	heavy: true,
	slowest: { name: UP, p95: 30_200 },
	startedAt: '2026-12-07T18:30:00Z',
	status: 'failing'
});
const rate = run({
	buildId: 9,
	endpoints: { 'GET releaseNote': { failPct: 0, p95: 1172 }, [UP]: { failPct: 0, p95: 553 } },
	profile: 'rate',
	requests: 3740,
	screenP95: 4930,
	slowest: { name: 'GET releaseNote', p95: 1172 },
	startedAt: '2026-12-11T10:15:00Z',
	status: 'ok'
});
const smokeAgent = run({
	account: 'agent',
	buildId: 8,
	endpoints: { 'GET KeyDates': { failPct: 0, p95: 1093 } },
	profile: 'smoke',
	requests: 53,
	startedAt: '2026-12-11T10:10:00Z'
});
const runs = [rate, vu100, smokeAgent, vu50];

test('formats: ms under a second, 3 significant digits above, fail percent', () => {
	assert.deepEqual([553, 1172, 4930, 14_700, 30_200].map(fmtMs), [
		'553 ms',
		'1.17 s',
		'4.93 s',
		'14.7 s',
		'30.2 s'
	]);
	assert.deepEqual([0, 5, 26, 90.4].map(fmtPct), ['0%', '5.0%', '26%', '90%']);
});

test('filterRuns: every set filter must match', () => {
	assert.deepEqual(
		filterRuns(runs, { profile: 'load' }).map(r => r.buildId),
		[5, 2]
	);
	assert.deepEqual(
		filterRuns(runs, { account: 'admin', status: 'failing' }).map(r => r.buildId),
		[5]
	);
	assert.equal(filterRuns(runs, {}).length, 4);
	assert.equal(filterRuns(runs, { env: 'staging' }).length, 0);
});

test('filterOptions: only values present, in contract order', () => {
	const o = filterOptions(runs);
	assert.deepEqual(
		o.profile.map(([p]) => p),
		['smoke', 'rate', 'load']
	);
	assert.deepEqual(o.account, [
		['admin', 'Administrator'],
		['agent', 'Agent']
	]);
	assert.deepEqual(o.scope, [['screen:dashboard', 'Dashboard']]);
	assert.deepEqual(o.env, [['uat', 'uat']]);
	assert.deepEqual(
		o.status.map(([s]) => s),
		['ok', 'failing', 'no-baseline']
	);
});

test('trendSeries: oldest first, runs without the endpoint left out', () => {
	assert.deepEqual(
		trendSeries(runs, { endpoint: UP, metric: 'endpoint' }).map(p => [p.run.buildId, p.value]),
		[
			[2, 14_700],
			[5, 30_200],
			[9, 553]
		]
	);
	assert.deepEqual(
		trendSeries(runs, { metric: 'fail' }).map(p => p.value),
		[0, 26, 0, 0]
	);
	assert.deepEqual(
		trendSeries(runs, { metric: 'requests' }).map(p => p.value),
		[15_790, 0, 53, 3740]
	);
});

test("endpoints: union of keys; default is the newest run's slowest", () => {
	assert.deepEqual(endpointNames(runs), ['GET KeyDates', 'GET releaseNote', UP]);
	assert.equal(defaultEndpoint(runs), 'GET releaseNote');
	assert.equal(defaultEndpoint([vu50, vu100]), UP);
});

test('yAxis: timeout joins the axis once p95 reaches half of it', () => {
	assert.deepEqual(yAxis([14_700, 30_200, 553], 'endpoint'), {
		ticks: [0, 10_000, 20_000, 30_000, 40_000],
		timeout: true,
		top: 40_000
	});
	assert.deepEqual(yAxis([8400, 14_700], 'endpoint'), {
		ticks: [0, 5000, 10_000, 15_000],
		timeout: false,
		top: 15_000
	});
	assert.deepEqual(yAxis([553, 1172], 'endpoint'), {
		ticks: [0, 500, 1000, 1500],
		timeout: false,
		top: 1500
	});
	assert.deepEqual(yAxis([0, 26, 0], 'fail'), { ticks: [0, 10, 20, 30], timeout: false, top: 30 });
	assert.equal(yAxis([0], 'fail').top, 1);
});

test('chartGeometry: points spread across the box, area closes on the baseline', () => {
	const g = chartGeometry([0, 15_000, 30_000], {
		box: { bottom: 100, left: 0, right: 200, top: 0 },
		yTop: 30_000
	});
	assert.deepEqual(g.xs, [0, 100, 200]);
	assert.deepEqual(g.ys, [100, 50, 0]);
	assert.equal(g.line, 'M0.0,100.0 L100.0,50.0 L200.0,0.0');
	assert.equal(g.area, 'M0.0,100.0 L100.0,50.0 L200.0,0.0 L200.0,100 L0.0,100 Z');
	assert.deepEqual(
		chartGeometry([553], { box: { bottom: 100, left: 0, right: 200, top: 0 }, yTop: 1000 }).xs,
		[100]
	);
});

const base = (o: Partial<TBaseline>): TBaseline => ({
	account: 'admin',
	buildId: 4,
	buildNumber: '20261207.4',
	endpoints: [],
	env: 'uat',
	history: [],
	id: 'screen:dashboard.load.admin.uat',
	profile: 'load',
	scope: 'screen:dashboard',
	screens: [],
	setAt: '2026-12-07T19:00:00Z',
	setBy: 'Antonio Šumak',
	...o
});

test('baselineRows: baselines plus keys with runs but no baseline, sorted', () => {
	const rows = baselineRows([base({})], runs);
	assert.deepEqual(
		rows.map(r => [r.key, !!r.baseline]),
		[
			['screen:dashboard.smoke.agent.uat', false],
			['screen:dashboard.rate.admin.uat', false],
			['screen:dashboard.load.admin.uat', true]
		]
	);
});

test('baselineRows: the same scope, profile and account in two envs are two rows', () => {
	const staging = run({ buildId: 3, env: 'staging', startedAt: '2026-12-08T10:00:00Z' });
	const rows = baselineRows([base({})], [vu50, staging]);
	assert.deepEqual(
		rows.map(r => [r.env, r.key, r.baseline?.buildId]),
		[
			['staging', 'screen:dashboard.load.admin.staging', undefined],
			['uat', 'screen:dashboard.load.admin.uat', 4]
		]
	);
	assert.deepEqual(
		baselineCandidates([vu50, staging], rows[0]).map(r => r.buildId),
		[3]
	);
});

test('baselineCandidates: same key, not the current baseline, newest first', () => {
	const [, , load] = baselineRows([base({ buildId: 2 })], runs);
	assert.deepEqual(
		baselineCandidates(runs, load).map(r => r.buildId),
		[5]
	);
	const [, rateRow] = baselineRows([], runs);
	assert.deepEqual(
		baselineCandidates(runs, rateRow).map(r => r.buildId),
		[9]
	);
});

test('baselineSummary: slowest endpoint and screen p95', () => {
	const s = baselineSummary(
		base({
			endpoints: [
				{ count: 67, failPct: 0, method: 'POST', name: UP, p50: 397, p95: 553 },
				{
					count: 67,
					failPct: 0,
					method: 'GET',
					name: 'GET releaseNote',
					p50: 288,
					p95: 1172
				}
			],
			screens: [{ count: 67, failPct: 0, name: 'Dashboard', p50: 3790, p95: 4930 }]
		})
	);
	assert.equal(s.slowest?.name, 'GET releaseNote');
	assert.equal(s.screenP95, 4930);
});

test("heavyReasons: matches checkRun's heavy rule", () => {
	assert.deepEqual(heavyReasons({ profile: 'rate', rate: 12, vus: 10 }), []);
	assert.deepEqual(heavyReasons({ profile: 'smoke', rate: 60, vus: 10 }), []);
	assert.deepEqual(heavyReasons({ profile: 'rate', rate: 60, vus: 10 }), [
		'60/min is above the 12/min limit.'
	]);
	assert.deepEqual(heavyReasons({ profile: 'load', rate: 12, vus: 50 }), [
		'The load profile is always heavy.'
	]);
});

test('runStats counts builds per key and keeps the newest start', () => {
	const stats = runStats(
		[
			run({ buildId: 1, startedAt: '2026-12-01T10:00:00Z' }),
			run({ account: 'agent', buildId: 1, startedAt: '2026-12-01T10:00:00Z' }),
			run({ buildId: 2, startedAt: '2026-12-11T10:00:00Z' }),
			run({ buildId: 3, env: 'staging', startedAt: '2026-11-27T10:00:00Z' })
		],
		r => r.env
	);
	assert.deepEqual(stats.get('uat'), { count: 2, last: '2026-12-11T10:00:00Z' });
	assert.deepEqual(stats.get('staging'), { count: 1, last: '2026-11-27T10:00:00Z' });
	assert.equal(stats.get('prod'), undefined);
});

test('settings check the saved environments still in the YAML, else all of them', () => {
	assert.deepEqual(defaultChecked(['uat', 'gone'], ['uat', 'staging']), ['uat']);
	assert.deepEqual(defaultChecked(undefined, ['uat', 'staging']), ['uat', 'staging']);
	assert.deepEqual(defaultChecked([], ['uat']), ['uat']);
});

test('changeNote names one change, counts several, and leads with a pipeline switch', () => {
	assert.equal(
		changeNote({ current: ['uat'], saved: ['uat', 'prod'] }),
		'prod will no longer be offered'
	);
	assert.equal(changeNote({ current: ['uat', 'qa'], saved: ['uat'] }), 'qa will be offered');
	assert.equal(changeNote({ current: ['qa'], saved: ['uat'] }), '2 changes not saved');
	assert.equal(changeNote({ current: ['uat'], saved: ['uat'] }), undefined);
	assert.equal(
		changeNote({ current: ['uat'], pipeline: 'nightly', saved: ['uat'] }),
		'Switches the hub to nightly'
	);
});

test('normalRange: middle half of the last 10 values widened by one IQR; none below 5 runs', () => {
	assert.equal(normalRange([1, 2, 3, 4]), undefined);
	// Last 10 of 0..19 are 10..19: q1 12.25, q3 16.75, IQR 4.5.
	assert.deepEqual(normalRange(Array.from({ length: 20 }, (_, i) => i)), {
		high: 21.25,
		low: 7.75
	});
	assert.equal(normalRange([1, 1, 1, 50, 50])?.low, 0);
});

test('baselineValue: only for one scope/profile/account/env and a p95 metric', () => {
	const b: TBaseline = {
		account: 'admin',
		buildId: 9,
		buildNumber: '20261209',
		endpoints: [{ count: 1, failPct: 0, method: 'POST', name: UP, p50: 1, p95: 500 }],
		env: 'uat',
		history: [],
		id: 'screen:dashboard.rate.admin.uat',
		profile: 'rate',
		scope: 'screen:dashboard',
		screens: [{ count: 1, failPct: 0, name: 'dashboard', p50: 1, p95: 4000 }],
		setAt: '',
		setBy: ''
	};
	const of = { baselines: [b], endpoint: UP, runs: [rate] };
	assert.equal(baselineValue({ ...of, metric: 'endpoint' })?.value, 500);
	assert.equal(baselineValue({ ...of, metric: 'screen' })?.value, 4000);
	assert.equal(baselineValue({ ...of, metric: 'fail' }), undefined);
	assert.equal(baselineValue({ ...of, metric: 'endpoint', runs: [rate, vu50] }), undefined);
});
