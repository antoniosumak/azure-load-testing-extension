export type TLimitSide = 'above' | 'below';

// One tracked metric. Point i sits at i on an axis running 0..span; null is a point with no data.
export interface TAlertRule {
	defaultLimit?: number;
	fmt: (v: number) => string;
	id: string;
	labels: Array<string>; // names each point in the tooltip: a moment of the run, or a run
	latest?: boolean; // only a breach that reaches the last point needs attention
	limitNote: string; // where the default limit comes from
	max?: number; // fixed y maximum, e.g. 100 for percent
	name: string;
	side: TLimitSide; // where a breach is: over a ceiling, or under a floor such as minimum throughput
	span: number;
	sub: string;
	ticks: Array<{ at: number; label: string }>;
	unit: string;
	values: Array<number | null>;
	window: number; // consecutive points past the limit before a breach fires
	windowLabel: string; // the window in words, e.g. "30s"
}

export interface TBreach {
	fires: boolean;
	first: number; // index of the first point past the limit
	from: number; // axis position where the line crosses the limit
	last: number;
	to: number;
	zone: Array<[number, number]>; // [axis position, value] outline between the limit and the line
}

export type TAlertState = 'firing' | 'recovered' | 'brief' | 'healthy' | 'muted';

export interface TAlertVerdict {
	breaches: Array<TBreach>;
	brief: number;
	fires: number;
	state: TAlertState;
}
