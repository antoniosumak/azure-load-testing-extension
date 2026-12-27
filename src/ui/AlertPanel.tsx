import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { generateAlertLimitsQueryKey } from '../data.queryKeys.ts';
import { listAlertLimits, setAlertLimit } from '../data.ts';
import { AlertChart } from './AlertChart.tsx';
import { judge, startingLimit } from './alerts.ts';
import type { TAlertRule, TAlertState, TAlertVerdict } from './alerts.types.ts';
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
	draft: number | undefined; // the what-if threshold, until it is saved or reset
	now: TAlertVerdict;
	rule: TAlertRule;
	saved: number | undefined;
	savedVerdict: TAlertVerdict;
}

const fmtBreaches = (n: number) => `${n} ${n === 1 ? 'breach' : 'breaches'}`;
const needsAttention = (v: TAlertVerdict) => v.state === 'firing';

// Every tracked metric on the left, the picked one's chart on the right. Dragging a threshold is a what-if:
// nothing is stored until Save.
export function AlertPanel({ limitsKey, rules }: { limitsKey: string; rules: Array<TAlertRule> }) {
	const [pickedId, setPickedId] = useState<string>();
	const [drafts, setDrafts] = useState<ReadonlyMap<string, number>>(new Map());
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
			const saved = limits.data?.[rule.id] ?? rule.defaultLimit;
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
	const setDraft = (id: string, limit: number | undefined) =>
		setDrafts(prev => {
			const next = new Map(prev);
			if (limit === undefined) {
				next.delete(id);
			} else {
				next.set(id, limit);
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
			<div className="grid grid-cols-[320px_minmax(0,1fr)]">
				<ul className="border-line m-0 max-h-[480px] list-none overflow-y-auto border-r p-0">
					{watched.map(w => (
						<li className="border-line border-b last:border-b-0" key={w.rule.id}>
							<RuleRow onPick={() => setPickedId(w.rule.id)} selected={w === picked} watched={w} />
						</li>
					))}
				</ul>
				<RuleDetail
					customised={limits.data?.[picked.rule.id] !== undefined}
					key={picked.rule.id}
					limitsKey={limitsKey}
					onDraft={limit => setDraft(picked.rule.id, limit === picked.saved ? undefined : limit)}
					watched={picked}
				/>
			</div>
		</section>
	);
}

const blip = (rule: TAlertRule) => (rule.side === 'above' ? 'spike' : 'dip');
const condition = (rule: TAlertRule, limit: number) =>
	`${rule.side} ${rule.fmt(limit)} for ${rule.windowLabel}`;

function RuleRow({
	onPick,
	selected,
	watched: { draft, now, rule, saved }
}: {
	onPick: () => void;
	selected: boolean;
	watched: TWatched;
}) {
	const limit = draft ?? saved;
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
					{limit === undefined ? rule.sub : condition(rule, limit)}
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
	watched: { draft, now, rule, saved, savedVerdict }
}: {
	customised: boolean;
	limitsKey: string;
	onDraft: (limit: number | undefined) => void;
	watched: TWatched;
}) {
	const queryClient = useQueryClient();
	const save = useMutation({
		mutationFn: (limit: number | undefined) =>
			setAlertLimit({ key: limitsKey, limit, ruleId: rule.id }),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: generateAlertLimitsQueryKey() });
			onDraft(undefined);
		}
	});
	const limit = draft ?? saved;
	return (
		<div className="flex min-w-0 flex-col gap-4 p-5">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0">
					<h3 className="m-0 truncate text-[15px] font-semibold" title={rule.name}>
						{rule.name}
					</h3>
					<p className="text-muted m-0 mt-0.5 text-[12px]">
						{rule.sub} · {customised ? 'Threshold saved for this load test.' : rule.limitNote}
					</p>
				</div>
				{limit !== undefined && <LimitInput limit={limit} onChange={onDraft} rule={rule} />}
			</div>
			<div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
				{limit === undefined ? (
					<>
						<span className="text-muted">No threshold on this metric.</span>
						<Button onClick={() => onDraft(startingLimit(rule))}>Test a threshold</Button>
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
								Saved threshold: {saved === undefined ? 'none' : savedVerdict.fires}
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
								: `Use default (${rule.fmt(rule.defaultLimit)})`}
						</Button>
					)}
				</span>
			</div>
			<AlertChart
				breaches={now.breaches}
				limit={limit}
				onLimit={onDraft}
				rule={rule}
				saved={saved}
			/>
		</div>
	);
}

function LimitInput({
	limit,
	onChange,
	rule
}: {
	limit: number;
	onChange: (limit: number) => void;
	rule: TAlertRule;
}) {
	const commit = (input: HTMLInputElement) => {
		const typed = input.valueAsNumber;
		if (typed >= 0 && typed <= (rule.max ?? Infinity)) {
			onChange(typed);
		} else {
			input.value = String(limit);
		}
	};
	return (
		<label className="text-muted flex items-center gap-2 text-[13px]">
			Fires {rule.side}
			<span className="border-line-strong bg-card text-fg focus-within:outline-accent inline-flex h-8 items-center gap-1 rounded-[2px] border px-2 focus-within:outline-2">
				<input
					aria-label={`Threshold in ${rule.unit}`}
					className="tabular w-16 bg-transparent text-right font-semibold outline-none"
					defaultValue={limit}
					key={limit}
					min={0}
					onBlur={e => commit(e.currentTarget)}
					onKeyDown={e => {
						if (e.key === 'Enter') {
							commit(e.currentTarget);
						}
					}}
					step="any"
					type="number"
				/>
				<span className="text-muted">{rule.unit}</span>
			</span>
			for {rule.windowLabel}
		</label>
	);
}
