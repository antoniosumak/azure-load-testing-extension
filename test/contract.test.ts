import { checkRun, rowStatus, runStatus } from '../shared/contract.ts';
import type {
	TBaseline,
	TEndpointMetrics,
	TLoadTestResult,
	TStartRunRequest
} from '../shared/contract.types.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

test('rowStatus: p95 may grow 25% before it regresses', () => {
	const base = { failPct: 0, p95: 1000 };
	assert.equal(rowStatus({ failPct: 0, p95: 1250 }, base), 'ok');
	assert.equal(rowStatus({ failPct: 0, p95: 1250.1 }, base), 'regressed');
	assert.equal(rowStatus({ failPct: 0, p95: 400 }, base), 'ok');
});

test('rowStatus: fail% may grow 1 point before it fails, and failing beats regressed', () => {
	const base = { failPct: 2, p95: 1000 };
	assert.equal(rowStatus({ failPct: 3, p95: 1000 }, base), 'ok');
	assert.equal(rowStatus({ failPct: 3.01, p95: 1000 }, base), 'failing');
	assert.equal(rowStatus({ failPct: 3.01, p95: 5000 }, base), 'failing');
});

test('rowStatus without a baseline row: new, unless it fails more than 1%', () => {
	assert.equal(rowStatus({ failPct: 1, p95: 9999 }, undefined), 'new');
	assert.equal(rowStatus({ failPct: 1.5, p95: 10 }, undefined), 'failing');
});

const ep = (name: string, p95: number): TEndpointMetrics => ({
	count: 10,
	failPct: 0,
	method: 'GET',
	name,
	p50: p95 / 2,
	p95
});
const result = (endpoints: Array<TEndpointMetrics>): TLoadTestResult => ({
	endpoints,
	meta: {
		account: 'admin',
		durationS: 60,
		env: 'staging',
		params: {},
		profile: 'rate',
		reports: [],
		role: 'Administrator',
		scope: 'screen:dashboard',
		startedAt: '2026-12-11T10:00:00Z'
	},
	screens: [],
	totals: { failed: 0, requests: 100, timeouts: 0 },
	version: 1
});
const baseline = (endpoints: Array<TEndpointMetrics>): TBaseline => ({
	account: 'admin',
	buildId: 1,
	buildNumber: '1',
	endpoints,
	env: 'staging',
	history: [],
	id: 'screen:dashboard.rate.admin.staging',
	profile: 'rate',
	scope: 'screen:dashboard',
	screens: [],
	setAt: 't',
	setBy: 'Ana'
});

test('runStatus: no baseline is no-baseline unless a row fails', () => {
	assert.equal(runStatus(result([ep('a', 100)]), undefined), 'no-baseline');
	assert.equal(runStatus(result([{ ...ep('a', 100), failPct: 5 }]), undefined), 'failing');
});

test('runStatus against a baseline: worst row wins, new rows do not count', () => {
	const base = baseline([ep('a', 100), ep('b', 100)]);
	assert.equal(runStatus(result([ep('a', 120), ep('b', 100), ep('new', 5000)]), base), 'ok');
	assert.equal(runStatus(result([ep('a', 130), ep('b', 100)]), base), 'regressed');
	assert.equal(runStatus(result([ep('a', 130), { ...ep('b', 100), failPct: 2 }]), base), 'failing');
});

test('runStatus matches rows by screen and name', () => {
	const base = baseline([{ ...ep('a', 100), screen: 's1' }]);
	assert.equal(runStatus(result([{ ...ep('a', 1000), screen: 's2' }]), base), 'ok');
	assert.equal(runStatus(result([{ ...ep('a', 1000), screen: 's1' }]), base), 'regressed');
});

const req = (r: Partial<TStartRunRequest>): TStartRunRequest => ({
	accounts: ['admin'],
	env: 'uat',
	profile: 'rate',
	rate: 12,
	scope: 'all-screens',
	vus: 25,
	windowAgreed: false,
	...r
});

test('checkRun: up to 12/min on rate is a free run, whatever the VUs; smoke ignores the rate', () => {
	assert.deepEqual(checkRun(req({})), { heavy: false });
	assert.deepEqual(checkRun(req({ vus: 200 })), { heavy: false });
	assert.deepEqual(checkRun(req({ profile: 'smoke', rate: 60 })), { heavy: false });
});

test('checkRun: above 12/min on rate, or the load profile, is heavy and needs the window confirmed', () => {
	for (const r of [req({ rate: 13 }), req({ profile: 'load', rate: 1, vus: 1 })]) {
		assert.equal(checkRun(r).heavy, true);
		assert.match(checkRun(r).error ?? '', /window/);
		assert.deepEqual(checkRun({ ...r, windowAgreed: true }), { heavy: true });
	}
});

test('checkRun: caps of 120/min and 200 VUs, at least 1 of each, and at least one account', () => {
	assert.equal(checkRun(req({ rate: 120, windowAgreed: true })).error, undefined);
	assert.match(checkRun(req({ rate: 121, windowAgreed: true })).error ?? '', /Rate/);
	assert.match(checkRun(req({ rate: 0 })).error ?? '', /Rate/);
	assert.equal(checkRun(req({ vus: 200, windowAgreed: true })).error, undefined);
	assert.match(checkRun(req({ vus: 201, windowAgreed: true })).error ?? '', /VUs/);
	assert.match(checkRun(req({ vus: 0 })).error ?? '', /VUs/);
	assert.match(checkRun(req({ accounts: [] })).error ?? '', /account/);
	assert.match(checkRun(req({ env: '' })).error ?? '', /environment/);
});
