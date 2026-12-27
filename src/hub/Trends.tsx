import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import type { TBaseline, TRunIndexEntry, TRunNote } from '../../shared/contract.types.ts';
import { generateNotesQueryKey } from '../data.queryKeys.ts';
import { listNotes } from '../data.ts';
import { fmtDelta, fmtDeltaPct } from '../ui/format.ts';
import type { TOpen } from './HubApp.types.ts';
import {
	baselineValue,
	chartGeometry,
	defaultEndpoint,
	endpointNames,
	entryKey,
	filterOptions,
	filterRuns,
	fmtMetric,
	fmtPct,
	fmtDay,
	fmtWhen,
	METRICS,
	newestFirst,
	normalRange,
	RANGE_RUNS,
	STATUS_LABEL,
	TIMEOUT_MS,
	trendSeries,
	yAxis
} from './logic.ts';
import type { TMetric, TRunFilter, TTrendPoint } from './logic.types.ts';
import { Pill } from './parts.tsx';

// Sized to the hub at ~1400 px so the 12 px labels render near 12 px; the SVG scales with the page.
const W = 1340;
const BOX = { bottom: 236, left: 80, right: W - 48, top: 20 };
const H = BOX.bottom + 104;
const epLabel = (k: string) => k.replace('|', ' · ');

function caption({
	buildNumber,
	endpoint,
	isEndpoint
}: {
	buildNumber: string | undefined;
	endpoint: string | undefined;
	isEndpoint: boolean;
}): string {
	if (isEndpoint) {
		return endpoint ? epLabel(endpoint) : 'No endpoints';
	}
	return buildNumber ? `#${buildNumber}` : 'No runs';
}

export function Trends({
	baselines,
	open,
	runs
}: {
	baselines: Array<TBaseline>;
	open: TOpen;
	runs: Array<TRunIndexEntry>;
}) {
	const notes = useQuery({ queryFn: listNotes, queryKey: generateNotesQueryKey() });
	const latest = newestFirst(runs)[0];
	const [f, setF] = useState<TRunFilter>({
		account: latest?.account,
		env: latest?.env,
		scope: latest?.scope
	});
	const [metric, setMetric] = useState<TMetric>('endpoint');
	const [picked, setPicked] = useState('');

	const opts = filterOptions(runs);
	const shown = filterRuns(runs, f);
	const names = endpointNames(shown);
	const endpoint = names.includes(picked) ? picked : defaultEndpoint(shown);
	const series = (m: TMetric) => trendSeries(shown, { endpoint, metric: m });
	const points = series(metric);
	const set = (k: keyof TRunFilter) => (v: string) => setF(p => ({ ...p, [k]: v || undefined }));

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap gap-2">
				<Pill label="Scope" onChange={set('scope')} options={opts.scope} value={f.scope ?? ''} />
				<Pill label="Environment" onChange={set('env')} options={opts.env} value={f.env ?? ''} />
				<Pill
					label="Account"
					onChange={set('account')}
					options={opts.account}
					value={f.account ?? ''}
				/>
				<Pill
					label="Profile"
					onChange={set('profile')}
					options={opts.profile}
					value={f.profile ?? ''}
				/>
			</div>
			<section className="border-line bg-card rounded-[4px] border">
				<div
					aria-label="Metric"
					className="bg-subtle border-line grid grid-cols-5 border-b"
					role="tablist"
				>
					{METRICS.map(m => {
						const last = series(m.id).at(-1);
						const on = m.id === metric;
						return (
							<button
								aria-selected={on}
								className={`-mb-px border-b-2 px-5 py-3.5 text-left ${on ? 'bg-card border-accent' : 'hover:bg-btn border-transparent'}`}
								key={m.id}
								onClick={() => setMetric(m.id)}
								role="tab"
								type="button"
							>
								<div className="text-muted text-[13px]">{m.label}</div>
								<div className={`tabular text-xl font-semibold ${on ? '' : 'text-muted'}`}>
									{last ? fmtMetric(m.id, last.value) : '-'}
								</div>
								<div className="text-muted truncate text-xs">
									{caption({
										buildNumber: last?.run.buildNumber,
										endpoint,
										isEndpoint: m.id === 'endpoint'
									})}
								</div>
							</button>
						);
					})}
				</div>
				<div className="flex flex-col gap-3 px-5 py-4" role="tabpanel">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<h2 className="m-0 text-sm font-semibold">
							{METRICS.find(m => m.id === metric)!.label} per run
							{metric === 'endpoint' && endpoint ? ` · ${epLabel(endpoint)}` : ''}
						</h2>
						{metric === 'endpoint' && names.length > 0 && (
							<Pill
								all={false}
								label="Endpoint"
								onChange={setPicked}
								options={names.map(n => [n, epLabel(n)])}
								value={endpoint ?? ''}
							/>
						)}
					</div>
					{points.length ? (
						<Chart
							baseline={baselineValue({ baselines, endpoint, metric, runs: shown })}
							metric={metric}
							notes={notes.data ?? []}
							open={open}
							points={points}
						/>
					) : (
						<p className="text-muted m-0 py-10 text-center text-[13px]">
							No runs match these filters.
						</p>
					)}
					<p className="text-muted m-0 text-xs">
						Each point is one run. Runs at different profiles are not like for like: filter by
						profile to compare. Normal range: the spread of the last {RANGE_RUNS} runs shown,
						widened for run-to-run noise.
					</p>
				</div>
			</section>
		</div>
	);
}

const POINT_LOOK = {
	failing: 'fill-risk',
	'no-baseline': 'fill-muted',
	ok: 'fill-ok',
	regressed: 'fill-risk'
} satisfies Record<TRunIndexEntry['status'], string>;

function Chart({
	baseline,
	metric,
	notes,
	open,
	points
}: {
	baseline: (TBaseline & { value: number }) | undefined;
	metric: TMetric;
	notes: Array<TRunNote>;
	open: TOpen;
	points: Array<TTrendPoint>;
}) {
	const [hover, setHover] = useState<number | null>(null);
	const values = points.map(p => p.value);
	const range = isP95Metric(metric) ? normalRange(values) : undefined;
	const axis = yAxis([...values, range?.high ?? 0, baseline?.value ?? 0], metric);
	const g = chartGeometry(values, { box: BOX, yTop: axis.top });
	const every = Math.ceil(points.length / 12);
	const go = (p: TTrendPoint) => open(p.run.buildId, entryKey(p.run));
	const noteOf = (p: TTrendPoint) => notes.find(n => n.id === String(p.run.buildId))?.text;
	const tip = hover === null ? undefined : points[hover];
	const failY = BOX.bottom + 64;

	return (
		<div className="flex flex-col gap-3">
			<div className="relative">
				<svg
					aria-label={`${METRICS.find(m => m.id === metric)!.label} per run`}
					className="tabular block text-[12px]"
					viewBox={`0 0 ${W} ${H}`}
					width="100%"
				>
					<defs>
						<linearGradient id="trend-fill" x1="0" x2="0" y1="0" y2="1">
							<stop offset="0" style={{ stopColor: 'var(--color-accent)', stopOpacity: 0.28 }} />
							<stop offset="1" style={{ stopColor: 'var(--color-accent)', stopOpacity: 0 }} />
						</linearGradient>
					</defs>
					{range && (
						<rect
							className="fill-muted"
							fillOpacity={0.14}
							height={g.y(range.low) - g.y(range.high)}
							width={BOX.right + 24 - (BOX.left - 8)}
							x={BOX.left - 8}
							y={g.y(range.high)}
						>
							<title>{`Normal range ${fmtMetric(metric, range.low)} to ${fmtMetric(metric, range.high)}`}</title>
						</rect>
					)}
					{axis.ticks.map(t => (
						<g key={t}>
							<line
								className="stroke-line"
								x1={BOX.left - 8}
								x2={BOX.right + 24}
								y1={g.y(t)}
								y2={g.y(t)}
							/>
							<text
								className="fill-muted"
								dy="0.32em"
								textAnchor="end"
								x={BOX.left - 16}
								y={g.y(t)}
							>
								{fmtMetric(metric, t)}
							</text>
						</g>
					))}
					{axis.timeout && (
						<g className="text-risk">
							<line
								stroke="currentColor"
								strokeDasharray="5 4"
								x1={BOX.left - 8}
								x2={BOX.right + 24}
								y1={g.y(TIMEOUT_MS)}
								y2={g.y(TIMEOUT_MS)}
							/>
							<text
								className="font-semibold"
								fill="currentColor"
								textAnchor="end"
								x={BOX.right + 24}
								y={g.y(TIMEOUT_MS) - 6}
							>
								30 s server timeout
							</text>
						</g>
					)}
					{baseline && (
						<line
							className="stroke-fg"
							strokeDasharray="6 4"
							strokeOpacity={0.55}
							x1={BOX.left - 8}
							x2={BOX.right + 24}
							y1={g.y(baseline.value)}
							y2={g.y(baseline.value)}
						/>
					)}
					<path d={g.area} fill="url(#trend-fill)" />
					<path
						className="stroke-accent"
						d={g.line}
						fill="none"
						strokeLinejoin="round"
						strokeWidth={2}
					/>
					{hover !== null && (
						<line
							className="stroke-line-strong"
							x1={g.xs[hover]}
							x2={g.xs[hover]}
							y1={BOX.top}
							y2={failY + 8}
						/>
					)}

					<text className="fill-muted" dy="0.32em" textAnchor="end" x={BOX.left - 16} y={failY}>
						Failed
					</text>
					{points.map((p, i) => {
						const x = g.xs[i];
						const fail = p.run.failPct;
						const on = hover === i;
						return (
							<g key={p.run.id}>
								{i % every === 0 && (
									<text className="fill-muted" textAnchor="middle" x={x} y={BOX.bottom + 22}>
										{fmtDay(p.run.startedAt)}
										<tspan className="fill-fg font-semibold" dy="1.3em" x={x}>
											{p.run.profile}
										</tspan>
									</text>
								)}
								{fail > 0 ? (
									<>
										<circle className="fill-fg" cx={x} cy={failY} r={on ? 5 : 4}>
											<title>{`#${p.run.buildNumber}: ${fmtPct(fail)} of requests failed`}</title>
										</circle>
										<text className="fill-fg font-semibold" dy="0.32em" x={x + 8} y={failY}>
											{fmtPct(fail)}
										</text>
									</>
								) : (
									<circle
										className={on ? 'stroke-fg fill-card' : 'stroke-muted fill-card'}
										cx={x}
										cy={failY}
										r={on ? 5 : 3.5}
										strokeWidth={on ? 2 : 1.5}
									>
										<title>{`#${p.run.buildNumber}: no failed requests`}</title>
									</circle>
								)}
								{noteOf(p) && (
									<path
										className="stroke-muted fill-card"
										d={`M${x - 4},${g.ys[i] + 11} h6 l2,2 v6 h-8 Z`}
										strokeWidth={1.2}
									>
										<title>{noteOf(p)}</title>
									</path>
								)}
								<g
									aria-label={`#${p.run.buildNumber}, ${fmtWhen(p.run.startedAt)}, ${p.run.profile}: ${fmtMetric(metric, p.value)}, ${STATUS_LABEL[p.run.status]}`}
									className="group cursor-pointer outline-none"
									onBlur={() => setHover(null)}
									onClick={() => go(p)}
									onFocus={() => setHover(i)}
									onKeyDown={e => {
										if (e.key === 'Enter' || e.key === ' ') {
											e.preventDefault();
											go(p);
										}
									}}
									onMouseEnter={() => setHover(i)}
									onMouseLeave={() => setHover(null)}
									role="link"
									tabIndex={0}
								>
									<rect
										fill="transparent"
										height={BOX.bottom - BOX.top}
										width={g.step}
										x={x - g.step / 2}
										y={BOX.top}
									/>
									<circle
										className={`stroke-card ${POINT_LOOK[p.run.status]} group-focus-visible:stroke-accent`}
										cx={x}
										cy={g.ys[i]}
										r={on ? 8 : 5}
										strokeWidth={on ? 3 : 2}
									/>
								</g>
							</g>
						);
					})}
				</svg>
				{tip && hover !== null && (
					<Tooltip
						baseline={baseline}
						left={(g.xs[hover] / W) * 100}
						metric={metric}
						note={noteOf(tip)}
						point={tip}
						top={(g.ys[hover] / H) * 100}
					/>
				)}
			</div>
			<Legend baseline={baseline} metric={metric} range={range} />
		</div>
	);
}

const isP95Metric = (m: TMetric) => m === 'endpoint' || m === 'screen';

function Tooltip({
	baseline,
	left,
	metric,
	note,
	point: { run, value },
	top
}: {
	baseline: (TBaseline & { value: number }) | undefined;
	left: number;
	metric: TMetric;
	note: string | undefined;
	point: TTrendPoint;
	top: number;
}) {
	const bad = run.status === 'failing' || run.status === 'regressed';
	const why = run.thresholdsFailed
		? `${run.thresholdsFailed} k6 threshold${run.thresholdsFailed === 1 ? '' : 's'} failed`
		: undefined;
	const delta = baseline && isP95Metric(metric) && (
		<>
			{fmtDelta(value, baseline.value)} · {fmtDeltaPct(value, baseline.value)} vs baseline
		</>
	);
	// Flip to the point's left in the right half so the card stays inside the chart.
	const flip = left > 55;
	let verdictLook = '';
	if (bad) {
		verdictLook = 'text-risk';
	} else if (run.status === 'ok') {
		verdictLook = 'text-ok-fg';
	}
	return (
		<div
			className={`bg-card border-line-strong tabular pointer-events-none absolute flex w-[272px] flex-col gap-1 rounded-[4px] border p-3 text-[12px] shadow-md ${flip ? '-translate-x-full' : ''}`}
			role="status"
			style={{
				left: `calc(${left}% ${flip ? '-' : '+'} 14px)`,
				top: `calc(${top}% + 14px)`
			}}
		>
			<div className={`font-semibold ${verdictLook}`}>
				{STATUS_LABEL[run.status]}
				{why && ` · ${why}`}
			</div>
			<div className="text-muted">
				{fmtWhen(run.startedAt)} · #{run.buildNumber} · {run.requestedBy}
			</div>
			<div className="flex items-baseline gap-2">
				<span className="text-[14px] font-semibold">{fmtMetric(metric, value)}</span>
				{delta && <span className="text-muted">{delta}</span>}
			</div>
			<div className="text-muted">
				{run.failPct > 0 ? `${fmtPct(run.failPct)} of requests failed` : 'No failed requests'}
			</div>
			{note && <div className="text-muted">Note: {note}</div>}
		</div>
	);
}

const dot = (look: string) => <span className={`inline-block size-2.5 rounded-full ${look}`} />;

function Legend({
	baseline,
	metric,
	range
}: {
	baseline: (TBaseline & { value: number }) | undefined;
	metric: TMetric;
	range: { high: number; low: number } | undefined;
}) {
	const item = 'flex items-center gap-1.5';
	return (
		<div className="text-muted flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px]">
			{range && (
				<span className={item}>
					<span className="bg-muted/15 inline-block h-3 w-4" />
					Normal range {fmtMetric(metric, range.low)} to {fmtMetric(metric, range.high)}
				</span>
			)}
			{baseline && (
				<span className={item}>
					<span className="border-fg/55 inline-block w-4 border-t border-dashed" />
					Baseline #{baseline.buildNumber} · {fmtMetric(metric, baseline.value)}
				</span>
			)}
			<span className={item}>
				{dot('bg-ok')}
				{STATUS_LABEL.ok}
			</span>
			<span className={item}>
				{dot('bg-risk')}
				Regressed or failing
			</span>
			<span className={item}>
				{dot('bg-muted')}
				{STATUS_LABEL['no-baseline']}
			</span>
			<span className={item}>
				<span className="border-muted inline-block size-2.5 rounded-full border-[1.5px]" />
				No failed requests
			</span>
		</div>
	);
}
