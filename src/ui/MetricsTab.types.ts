export type TSeriesTone = 'accent' | 'risk' | 'series';

// One line, band, bar or step series on a run's time axis: value i covers [i * stepS, (i + 1) * stepS).
export interface TSeries {
	kind: 'band' | 'bars' | 'line' | 'step';
	label: string;
	lo?: Array<number | null>; // a band's lower edge; `values` is its upper edge
	markers?: boolean; // dot each point, for sparse data such as 1-minute averages
	stepS: number;
	tone: TSeriesTone;
	values: Array<number | null>;
}

// The shared time axis: every chart of the tab reads and sets the moment under the pointer.
export interface TTimeAxis {
	at: number | undefined; // seconds from the run's start
	durationS: number;
	setAt: (at: number | undefined) => void;
	ticks: Array<number>;
}

export interface TChartProps {
	axis: TTimeAxis;
	axisFmt?: (v: number) => string; // y axis labels, when `fmt` is too long for them
	fmt: (v: number) => string; // value format for the header, legend and y axis
	height: number;
	intervals: number; // gridline gaps on the y axis
	legend?: boolean;
	limit?: { label: string; value: number };
	max?: number; // fixed y maximum, e.g. 100 for percent; otherwise from the data
	note: string; // header note when not hovering
	readout?: string; // what the header value is when hovering, e.g. "p95"
	risk?: boolean; // header value in the risk colour when not hovering
	riskAt?: number; // when hovering, the header turns risk at or above this value
	series: Array<TSeries>;
	stat: string; // header value when not hovering
	sub: string;
	title: string;
}
