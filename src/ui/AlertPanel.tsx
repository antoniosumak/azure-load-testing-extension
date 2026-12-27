import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';

import { generateAlertLimitsQueryKey } from '../data.queryKeys.ts';
import { listAlertLimits, setAlertLimit } from '../data.ts';
import { AlertChart } from './AlertChart.tsx';
import { fmtWindow, judge, overrideOf, sameSetting, settingOf, startingLimit } from './alerts.ts';
import type { TAlertRule, TAlertSetting, TAlertState, TAlertVerdict } from './alerts.types.ts';
import { Button } from './controls.tsx';
import { plural } from './format.ts';

const STATES = ['firing', 'recovered', 'brief', 'healthy', 'muted'] satisfies Array<TAlertState>;
const STATE_LABEL = {
	firing: 'Firing',
	healthy: 'Healthy',
	muted: 'No threshold',
	recovered: 'Recovered'
} satisfies Record<Exclude<TAlertState, 'brief'>, string>;
const DOT = {
	brief: 'bg-ok',
	firing: 'bg-risk',
	healthy: 'bg-ok',
	muted: 'bg-line-strong',
	recovered: 'bg-ok'
} satisfies Record<TAlertState, string>;
const PILL = 'shrink-0 rounded-full px-2 py-0.5 text-[12px] font-semibold';
const UNSAVED = `${PILL} bg-accent/12 text-accent`;

interface TWatched {
	draft: TAlertSetting | undefined; // the what-if threshold and window, until saved or reset
	now: TAlertVerdict;
	rule: TAlertRule;
	saved: TAlertSetting;
	savedVerdict: TAlertVerdict;
}

const fmtBreaches = (n: number) => `${n} ${n === 1 ? 'breach' : 'breaches'}`;
const needsAttention = (v: TAlertVerdict) => v.state === 'firing';

// Every tracked metric on the left, the picked one's chart on the right. Changing a threshold or its window is a what-if:
// nothing is stored until Save.
export function AlertPanel({ limitsKey, rules }: { limitsKey: string; rules: Array<TAlertRule> }) {
	const [pickedId, setPickedId] = useState<string>();
	const [drafts, setDrafts] = useState<ReadonlyMap<string, TAlertSetting>>(new Map());
	const limits = useQuery({
		queryFn: listAlertLimits,
		queryKey: generateAlertLimitsQueryKey(),
		select: all => all.find(l => l.key === limitsKey)?.limits
	});
	if (limits.isPending) {
		return <p className="text-muted">Loading thresholds...</p>;
	}
	const watched = rules
		.map((rule): TWatched => {
			const saved = settingOf(rule, limits.data?.[rule.id]);
			const draft = drafts.get(rule.id);
			const savedVerdict = judge(rule, saved);
			return {
				draft,
				now: draft === undefined ? savedVerdict : judge(rule, draft),
				rule,
				saved,
				savedVerdict
			};
		})
		.sort((a, b) => STATES.indexOf(a.savedVerdict.state) - STATES.indexOf(b.savedVerdict.state));
	const picked = watched.find(w => w.rule.id === pickedId) ?? watched[0];
	const attention = watched.filter(w => needsAttention(w.now)).length;
	const savedAttention = watched.filter(w => needsAttention(w.savedVerdict)).length;
	const setDraft = (id: string, setting: TAlertSetting | undefined) =>
		setDrafts(prev => {
			const next = new Map(prev);
			if (setting === undefined) {
				next.delete(id);
			} else {
				next.set(id, setting);
			}
			return next;
		});
	return (
		<section className="border-line bg-card rounded-[4px] border">
			<header className="border-line flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-3">
				<span className={`size-2.5 rounded-full ${attention ? 'bg-risk' : 'bg-ok'}`} />
				<h2 className="m-0 text-[15px] font-semibold">
					{attention
						? `${plural(attention, 'metric')} ${attention === 1 ? 'needs' : 'need'} attention`
						: 'Nothing needs attention'}
				</h2>
				<span className="text-muted text-[13px]">
					of {watched.length} tracked
					{drafts.size > 0 && ` · Saved thresholds: ${savedAttention}`}
				</span>
				<span className="text-muted ml-auto text-[12px]">
					Alert thresholds do not change the run&apos;s result
				</span>
			</header>
			{limits.isError && (
				<p className="border-line text-risk m-0 border-b px-4 py-2 text-[13px]">
					Couldn&apos;t load the saved thresholds, so these are the defaults: {limits.error.message}
				</p>
			)}
			<div className="grid grid-cols-[352px_minmax(0,1fr)]">
				<FadingScroller>
					<ul className="m-0 list-none p-0">
						{watched.map(w => (
							<li className="border-line border-b last:border-b-0" key={w.rule.id}>
								<RuleRow
									onPick={() => setPickedId(w.rule.id)}
									selected={w === picked}
									watched={w}
								/>
							</li>
						))}
					</ul>
				</FadingScroller>
				<RuleDetail
					customised={limits.data?.[picked.rule.id] !== undefined}
					key={picked.rule.id}
					limitsKey={limitsKey}
					onDraft={draft =>
						setDraft(picked.rule.id, draft && sameSetting(draft, picked.saved) ? undefined : draft)
					}
					onSave={() => setPickedId(picked.rule.id)}
					watched={picked}
				/>
			</div>
		</section>
	);
}

const FADE =
	'from-card pointer-events-none absolute inset-x-0 h-14 to-transparent transition-opacity duration-150';

// A list that fades at an edge while more of it is hidden past that edge.
function FadingScroller({ children }: { children: ReactNode }) {
	const [more, setMore] = useState({ above: false, below: false });
	const watchEdges = useCallback((scroller: HTMLDivElement) => {
		const observer = new IntersectionObserver(
			entries => {
				for (const { isIntersecting, target } of entries) {
					const edge = target === scroller.firstElementChild ? 'above' : 'below';
					setMore(prev => ({ ...prev, [edge]: !isIntersecting }));
				}
			},
			{ root: scroller, rootMargin: '2px' }
		);
		observer.observe(scroller.firstElementChild!);
		observer.observe(scroller.lastElementChild!);
		return () => observer.disconnect();
	}, []);
	return (
		<div className="border-line relative border-r">
			<div className="max-h-[550px] scroll-py-14 overflow-y-auto" ref={watchEdges}>
				<div />
				{children}
				<div />
			</div>
			<div className={`${FADE} top-0 bg-linear-to-b ${more.above ? '' : 'opacity-0'}`} />
			<div className={`${FADE} bottom-0 bg-linear-to-t ${more.below ? '' : 'opacity-0'}`} />
		</div>
	);
}

const blip = (rule: TAlertRule) => (rule.side === 'above' ? 'spike' : 'dip');
const condition = (rule: TAlertRule, { limit, window }: TAlertSetting) =>
	limit === undefined
		? undefined
		: `${rule.side} ${rule.fmt(limit)} for ${fmtWindow(rule, window)}`;

function RuleRow({
	onPick,
	selected,
	watched: { draft, now, rule, saved }
}: {
	onPick: () => void;
	selected: boolean;
	watched: TWatched;
}) {
	const firing = needsAttention(now);
	const stateLabel = now.state === 'brief' ? `Brief ${blip(rule)}` : STATE_LABEL[now.state];
	return (
		<button
			aria-current={selected}
			className={`flex w-full items-center gap-3 px-4 py-2.5 text-left ${selected ? 'bg-btn' : 'hover:bg-subtle'}`}
			onClick={onPick}
			type="button"
		>
			<span className={`size-2 shrink-0 rounded-full ${DOT[now.state]}`} />
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[14px] font-semibold" title={rule.name}>
					{rule.name}
				</span>
				<span className="text-muted tabular block truncate text-[12px]">
					{condition(rule, draft ?? saved) ?? rule.sub}
				</span>
			</span>
			{draft !== undefined && <span className={UNSAVED}>Unsaved</span>}
			<span className={`${PILL} ${firing ? 'bg-risk-bg text-risk' : 'bg-btn text-muted'}`}>
				{firing ? fmtBreaches(now.fires) : stateLabel}
			</span>
		</button>
	);
}

function RuleDetail({
	customised,
	limitsKey,
	onDraft,
	onSave,
	watched: { draft, now, rule, saved, savedVerdict }
}: {
	customised: boolean;
	limitsKey: string;
	onDraft: (setting: TAlertSetting | undefined) => void;
	onSave: () => void; // keeps this metric picked when its new verdict re-sorts the list
	watched: TWatched;
}) {
	const queryClient = useQueryClient();
	const save = useMutation({
		mutationFn: (setting: TAlertSetting | undefined) =>
			setAlertLimit({
				key: limitsKey,
				override: setting && overrideOf(rule, setting),
				ruleId: rule.id
			}),
		onMutate: onSave,
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: generateAlertLimitsQueryKey() });
			onDraft(undefined);
		}
	});
	const setting = draft ?? saved;
	const { limit, window } = setting;
	const setLimit = (next: number) => onDraft({ ...setting, limit: next });
	return (
		<div className="flex min-w-0 flex-col gap-4 p-5">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0">
					<h3 className="m-0 truncate text-[15px] font-semibold" title={rule.name}>
						{rule.name}
					</h3>
					<p className="text-muted m-0 mt-0.5 text-[12px]">
						{rule.sub} · {customised ? 'Saved for this load test.' : rule.limitNote}
					</p>
				</div>
				{limit !== undefined && (
					<div className="text-muted flex items-center gap-2 text-[13px]">
						Fires {rule.side}
						<NumberField
							label={`Threshold in ${rule.unit}`}
							max={rule.max}
							min={0}
							onChange={setLimit}
							unit={rule.unit}
							value={limit}
						/>
						for
						<NumberField
							label={rule.windowUnit === 's' ? 'Window in seconds' : 'Window in runs'}
							max={rule.maxWindow}
							min={rule.step}
							onChange={next => onDraft({ ...setting, window: next })}
							step={rule.step}
							unit={rule.windowUnit === 'runs' && window === 1 ? 'run' : rule.windowUnit}
							value={window}
							whole
						/>
					</div>
				)}
			</div>
			<div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
				{limit === undefined ? (
					<>
						<span className="text-muted">No threshold on this metric.</span>
						<Button onClick={() => setLimit(startingLimit(rule))}>Test a threshold</Button>
					</>
				) : (
					<span aria-live="polite" className="flex items-baseline gap-3">
						<b
							className={`tabular text-[20px] leading-tight font-semibold ${now.fires ? 'text-risk' : ''}`}
						>
							{fmtBreaches(now.fires)}
						</b>
						{draft !== undefined && (
							<span className="text-muted tabular">
								Saved threshold: {saved.limit === undefined ? 'none' : savedVerdict.fires}
							</span>
						)}
						{now.brief > 0 && (
							<span className="text-muted">{plural(now.brief, `brief ${blip(rule)}`)}</span>
						)}
					</span>
				)}
				<span className="ml-auto flex items-center gap-2">
					{save.isError && (
						<span className="text-risk">Couldn&apos;t save: {save.error.message}</span>
					)}
					{draft !== undefined && (
						<>
							<span className={UNSAVED}>Unsaved</span>
							<Button disabled={save.isPending} onClick={() => onDraft(undefined)}>
								Reset
							</Button>
							<Button disabled={save.isPending} onClick={() => save.mutate(draft)} primary>
								{save.isPending ? 'Saving...' : 'Save threshold'}
							</Button>
						</>
					)}
					{draft === undefined && customised && (
						<Button disabled={save.isPending} onClick={() => save.mutate(undefined)}>
							{rule.defaultLimit === undefined
								? 'Remove threshold'
								: `Use default (${condition(rule, settingOf(rule, undefined))})`}
						</Button>
					)}
				</span>
			</div>
			<AlertChart
				breaches={now.breaches}
				limit={limit}
				onLimit={setLimit}
				rule={rule}
				saved={saved.limit}
				window={window}
			/>
		</div>
	);
}

// Applies each valid value as it is typed. Leaving the field pulls an out-of-range one to the nearest bound and
// an emptied one back to where it started.
function NumberField({
	label,
	max = Infinity,
	min,
	onChange,
	step = 'any',
	unit,
	value,
	whole
}: {
	label: string;
	max?: number;
	min: number;
	onChange: (value: number) => void;
	step?: number | 'any';
	unit: string;
	value: number;
	whole?: boolean;
}) {
	const [edit, setEdit] = useState<{ from: number; text: string }>();
	const finish = (input: HTMLInputElement) => {
		if (!edit) {
			return;
		}
		const typed = input.valueAsNumber;
		const rounded = whole ? Math.round(typed) : typed;
		onChange(Number.isNaN(typed) ? edit.from : Math.max(min, Math.min(max, rounded)));
		setEdit(undefined);
	};
	return (
		<label className="border-line-strong bg-card text-fg focus-within:outline-accent inline-flex h-8 items-center gap-1 rounded-[2px] border px-2 focus-within:outline-2">
			<input
				aria-label={label}
				className={`tabular bg-transparent text-right font-semibold outline-none ${whole ? 'w-12' : 'w-16'}`}
				max={max === Infinity ? undefined : max}
				min={min}
				onBlur={e => finish(e.currentTarget)}
				onChange={e => {
					const typed = e.currentTarget.valueAsNumber;
					setEdit({ from: edit?.from ?? value, text: e.currentTarget.value });
					if (typed >= min && typed <= max && (!whole || Number.isInteger(typed))) {
						onChange(typed);
					}
				}}
				onKeyDown={e => {
					if (e.key === 'Enter') {
						finish(e.currentTarget);
					}
				}}
				step={step}
				type="number"
				value={edit?.text ?? value}
			/>
			<span className="text-muted">{unit}</span>
		</label>
	);
}
