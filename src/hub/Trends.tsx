import { useState } from 'react';

import type { TRunIndexEntry } from '../../shared/contract.types.ts';
import type { TOpen } from './HubApp.types.ts';
import {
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

export function Trends({ open, runs }: { open: TOpen; runs: Array<TRunIndexEntry> }) {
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
					className="bg-subtle border-line grid grid-cols-4 border-b"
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
						<Chart metric={metric} open={open} points={points} />
					) : (
						<p className="text-muted m-0 py-10 text-center text-[13px]">
							No runs match these filters.
						</p>
					)}
					<p className="text-muted m-0 text-xs">
						Each point is one run. Runs at different profiles are not like for like: filter by
						profile to compare.
					</p>
				</div>
			</section>
		</div>
	);
}

function Chart({
	metric,
	open,
	points
}: {
	metric: TMetric;
	open: TOpen;
	points: Array<TTrendPoint>;
}) {
	const [hover, setHover] = useState<number | null>(null);
	const axis = yAxis(
		points.map(p => p.value),
		metric
	);
	const g = chartGeometry(
		points.map(p => p.value),
		{ box: BOX, yTop: axis.top }
	);
	const every = Math.ceil(points.length / 12);
	const cell = Math.min(40, g.step * 0.7);
	const go = (p: TTrendPoint) => open(p.run.buildId, entryKey(p.run));
	const tip = hover === null ? undefined : points[hover];

	return (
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
				{axis.ticks.map(t => (
					<g key={t}>
						<line
							className="stroke-line"
							x1={BOX.left - 8}
							x2={BOX.right + 24}
							y1={g.y(t)}
							y2={g.y(t)}
						/>
						<text className="fill-muted" dy="0.32em" textAnchor="end" x={BOX.left - 16} y={g.y(t)}>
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
						strokeDasharray="3 3"
						x1={g.xs[hover]}
						x2={g.xs[hover]}
						y1={BOX.top}
						y2={BOX.bottom}
					/>
				)}

				<text className="fill-muted" textAnchor="end" x={BOX.left - 16} y={BOX.bottom + 64}>
					Failed
				</text>
				{points.map((p, i) => {
					const x = g.xs[i];
					const fail = p.run.failPct;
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
							<rect
								className={fail > 0 ? 'fill-risk' : 'fill-btn'}
								fillOpacity={fail > 0 ? 0.25 + (0.75 * Math.min(fail, 100)) / 100 : 1}
								height={22}
								rx={2}
								width={cell}
								x={x - cell / 2}
								y={BOX.bottom + 50}
							>
								<title>{`#${p.run.buildNumber}: ${fmtPct(fail)} failed`}</title>
							</rect>
							{(fail > 0 || i % every === 0) && (
								<text
									className={fail > 0 ? 'fill-risk font-semibold' : 'fill-muted'}
									textAnchor="middle"
									x={x}
									y={BOX.bottom + 88}
								>
									{fmtPct(fail)}
								</text>
							)}
							<g
								aria-label={`#${p.run.buildNumber}, ${fmtWhen(p.run.startedAt)}, ${p.run.profile}: ${fmtMetric(metric, p.value)}`}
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
									className="stroke-accent fill-card group-focus-visible:fill-accent"
									cx={x}
									cy={g.ys[i]}
									r={hover === i ? 6 : 4}
									strokeWidth={2}
								/>
							</g>
						</g>
					);
				})}
			</svg>
			{tip && hover !== null && (
				<div
					className="bg-card border-line tabular pointer-events-none absolute -mt-3 -translate-x-1/2 -translate-y-full rounded-[4px] border px-3 py-2 text-[13px] whitespace-nowrap shadow-md"
					role="status"
					style={{ left: `${(g.xs[hover] / W) * 100}%`, top: `${(g.ys[hover] / H) * 100}%` }}
				>
					<div className="font-semibold">#{tip.run.buildNumber}</div>
					<div className="text-muted">
						{fmtWhen(tip.run.startedAt)} · {tip.run.profile}
					</div>
					<div className="text-base font-semibold">{fmtMetric(metric, tip.value)}</div>
				</div>
			)}
		</div>
	);
}
