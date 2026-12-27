import { useState } from 'react';

import { axisTop, fmtWindow, lineSegments, nudgeLimit, snapLimit, Y_INTERVALS } from './alerts.ts';
import type { TAlertRule, TBreach } from './alerts.types.ts';

const VIEW_W = 1000; // svg x units; the plot stretches to its box
const HEIGHT = 240;
const KEY_STEPS = new Map([
	['ArrowDown', -1],
	['ArrowUp', 1],
	['PageDown', -10],
	['PageUp', 10]
]);

interface TDrag {
	limit: number;
	top: number;
	y: number;
}

export function AlertChart({
	breaches,
	limit,
	onLimit,
	rule,
	saved,
	window
}: {
	breaches: Array<TBreach>;
	limit: number | undefined;
	onLimit: (limit: number) => void;
	rule: TAlertRule;
	saved: number | undefined;
	window: number;
}) {
	const [hover, setHover] = useState<number>();
	// Holds the scale still while dragging, so the line stays under the pointer.
	const [drag, setDrag] = useState<TDrag>();
	const top = drag?.top ?? axisTop(rule, { limit, saved });
	const y = (v: number) => HEIGHT * (1 - Math.min(v, top) / top);
	const share = (at: number) => Math.min(1, at / rule.span);
	const path = (points: Array<[number, number]>) =>
		points.map(([at, v], i) => `${i ? 'L' : 'M'}${share(at) * VIEW_W} ${y(v)}`).join('');
	const rows = Array.from({ length: Y_INTERVALS + 1 }, (_, k) => k / Y_INTERVALS);
	const shorter = `Shorter than ${fmtWindow(rule, window)}`;
	const spans = breaches
		.filter(b => b.fires)
		.map(b => `${rule.labels[b.first]} to ${rule.labels[b.last]}`);
	return (
		<div className="tabular text-[12px]">
			<div className="flex pt-2">
				<div className="text-muted relative w-16 shrink-0">
					{rows.map(k => (
						<span
							className="absolute right-3 -translate-y-1/2 whitespace-nowrap"
							key={k}
							style={{ top: k * HEIGHT }}
						>
							{rule.fmt(top * (1 - k))}
						</span>
					))}
				</div>
				<div className="relative min-w-0 flex-1" style={{ height: HEIGHT }}>
					<div
						className="absolute inset-0"
						onPointerLeave={() => setHover(undefined)}
						onPointerMove={e => {
							const box = e.currentTarget.getBoundingClientRect();
							const at = Math.round(((e.clientX - box.left) / box.width) * rule.span);
							setHover(Math.max(0, Math.min(rule.values.length - 1, at)));
						}}
					>
						<svg
							aria-label={`${rule.name}. ${spans.length ? `Breaches: ${spans.join('; ')}` : 'No breaches'}`}
							className="absolute inset-0 h-full w-full overflow-visible"
							preserveAspectRatio="none"
							role="img"
							viewBox={`0 0 ${VIEW_W} ${HEIGHT}`}
						>
							{rows.map(k => (
								<line
									className={k === 1 ? 'stroke-line-strong' : 'stroke-line'}
									key={k}
									strokeDasharray={k === 1 ? undefined : '3 4'}
									vectorEffect="non-scaling-stroke"
									x1={0}
									x2={VIEW_W}
									y1={k * HEIGHT}
									y2={k * HEIGHT}
								/>
							))}
							{breaches.map(b => (
								<path className="fill-risk/20" d={`${path(b.zone)}Z`} key={b.first} />
							))}
							{lineSegments(rule).map(points => (
								<path
									className="stroke-fg/75"
									d={path(points)}
									fill="none"
									key={points[0][0]}
									strokeLinejoin="round"
									strokeWidth={1.5}
									vectorEffect="non-scaling-stroke"
								/>
							))}
							{limit !== undefined && (
								<line
									className="stroke-risk"
									strokeDasharray="6 4"
									strokeWidth={1.5}
									vectorEffect="non-scaling-stroke"
									x1={0}
									x2={VIEW_W}
									y1={y(limit)}
									y2={y(limit)}
								/>
							)}
						</svg>
						{breaches.map(b => (
							<span
								className={`absolute bottom-0 h-2 min-w-1.5 rounded-[1px] ${b.fires ? 'bg-risk' : HOLLOW}`}
								key={b.first}
								style={{
									left: `min(${share(b.from) * 100}%, 100% - 6px)`,
									width: `${(share(b.to) - share(b.from)) * 100}%`
								}}
								title={`${b.fires ? 'Would fire' : shorter}: ${rule.labels[b.first]}`}
							/>
						))}
						{hover !== undefined && !drag && (
							<Crosshair left={share(hover)} point={hover} rule={rule} y={y} />
						)}
					</div>
					{rule.ticks.map(t => (
						<span
							className="text-muted absolute top-full"
							key={t.at}
							style={{ left: `${share(t.at) * 100}%` }}
						>
							<span className="bg-line-strong absolute top-0 left-0 h-1.5 w-px" />
							<span
								className={`absolute top-2 whitespace-nowrap ${t.at ? '-translate-x-1/2' : ''}`}
							>
								{t.label}
							</span>
						</span>
					))}
				</div>
				<div className="relative w-24 shrink-0">
					{limit !== undefined && (
						<div
							aria-label={`${rule.name} threshold`}
							aria-orientation="vertical"
							aria-valuemax={top}
							aria-valuemin={0}
							aria-valuenow={limit}
							aria-valuetext={rule.fmt(limit)}
							className={`border-risk bg-card text-risk focus-visible:outline-accent absolute left-0 flex h-6 -translate-y-1/2 touch-none items-center gap-1 rounded-full border pr-1.5 pl-2.5 font-semibold whitespace-nowrap shadow-sm select-none focus-visible:outline-2 focus-visible:outline-offset-2 ${drag ? 'cursor-grabbing' : 'cursor-ns-resize'}`}
							onKeyDown={e => {
								const steps = KEY_STEPS.get(e.key);
								if (steps) {
									e.preventDefault();
									onLimit(nudgeLimit(limit, { steps, top }));
								}
							}}
							onLostPointerCapture={() => setDrag(undefined)}
							onPointerDown={e => {
								e.currentTarget.setPointerCapture(e.pointerId);
								setDrag({ limit, top, y: e.clientY });
							}}
							onPointerMove={e => {
								if (drag) {
									const moved = ((drag.y - e.clientY) / HEIGHT) * drag.top;
									onLimit(snapLimit(drag.limit + moved, drag.top));
								}
							}}
							role="slider"
							style={{ top: y(limit) }}
							tabIndex={0}
						>
							{rule.fmt(limit)}
							<svg
								aria-hidden
								fill="none"
								height={12}
								stroke="currentColor"
								strokeWidth={1.5}
								viewBox="0 0 8 12"
								width={8}
							>
								<path d="M1.5 4.5L4 2l2.5 2.5M1.5 7.5L4 10l2.5-2.5" />
							</svg>
						</div>
					)}
				</div>
			</div>
			<div className="text-muted mt-9 mr-24 flex justify-end gap-5">
				<span className="flex items-center gap-1.5">
					<span className="bg-risk inline-block h-2 w-4 rounded-[1px]" />
					Would fire
				</span>
				<span className="flex items-center gap-1.5">
					<span className={`inline-block h-2 w-4 rounded-[1px] ${HOLLOW}`} />
					{shorter}
				</span>
			</div>
		</div>
	);
}

const HOLLOW = 'border-muted bg-card border border-dashed';

function Crosshair({
	left,
	point,
	rule,
	y
}: {
	left: number;
	point: number;
	rule: TAlertRule;
	y: (v: number) => number;
}) {
	const value = rule.values[point];
	const at = value === null ? HEIGHT / 2 : y(value);
	return (
		<>
			<span
				className="border-muted pointer-events-none absolute inset-y-0 border-l border-dashed"
				style={{ left: `${left * 100}%` }}
			/>
			{value !== null && (
				<span
					className="bg-fg border-card pointer-events-none absolute size-2.5 -translate-1/2 rounded-full border-2"
					style={{ left: `${left * 100}%`, top: at }}
				/>
			)}
			<div
				className={`bg-card border-line pointer-events-none absolute z-10 rounded-[4px] border px-3 py-2 whitespace-nowrap shadow-lg ${left > 0.6 ? '-translate-x-full' : ''}`}
				style={{
					left: `calc(${left * 100}% ${left > 0.6 ? '-' : '+'} 12px)`,
					top: Math.max(0, Math.min(HEIGHT - 72, at - 60))
				}}
			>
				<div className="text-[14px] font-semibold">
					{value === null ? 'No data' : rule.fmt(value)}
				</div>
				<div className="text-muted">{rule.labels[point]}</div>
			</div>
		</>
	);
}
