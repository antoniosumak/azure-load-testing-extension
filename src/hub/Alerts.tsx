import { useState } from 'react';

import { resultKey, scopeLabel } from '../../shared/contract.ts';
import type { TBaseline, TRunIndexEntry } from '../../shared/contract.types.ts';
import { AlertPanel } from '../ui/AlertPanel.tsx';
import { Button } from '../ui/controls.tsx';
import { Promote } from './Baselines.tsx';
import type { TOpen } from './HubApp.types.ts';
import {
	ACCOUNT_LABEL,
	baselineCandidates,
	baselineRows,
	entryKey,
	newestFirst,
	regressionRules
} from './logic.ts';
import { Pill } from './parts.tsx';

// Which endpoints of one load test have drifted past their baseline, run after run.
export function Alerts({
	baselines,
	open,
	runs
}: {
	baselines: Array<TBaseline>;
	open: TOpen;
	runs: Array<TRunIndexEntry>;
}) {
	const [picked, setPicked] = useState('');
	const [promoting, setPromoting] = useState(false);
	const tests = new Map(newestFirst(runs).map(r => [entryKey(r), r]));
	const key = tests.has(picked) ? picked : tests.keys().next().value;
	if (key === undefined) {
		return <p className="text-muted">No runs yet.</p>;
	}
	const own = runs.filter(r => entryKey(r) === key);
	const latest = newestFirst(own)[0];
	const baseline = baselines.find(b => resultKey(b) === key);
	const rules = regressionRules(own, baseline);
	const row = baselineRows(baselines, runs).find(r => r.key === key);
	const canPromote = row && baselineCandidates(runs, row).length > 0;
	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center gap-4">
				<Pill
					all={false}
					label="Load test"
					onChange={setPicked}
					options={[...tests].map(([k, r]) => [
						k,
						[scopeLabel(r.scope), r.profile, ACCOUNT_LABEL[r.account], r.env].join(' · ')
					])}
					value={key}
				/>
				<button
					className="text-accent text-[13px] font-semibold hover:underline"
					onClick={() => open(latest.buildId, key)}
					type="button"
				>
					Open latest run #{latest.buildNumber}
				</button>
			</div>
			{rules.length ? (
				<AlertPanel
					action={
						canPromote && (
							<Button onClick={() => setPromoting(true)} primary={!baseline}>
								{baseline ? 'Replace baseline...' : 'Set baseline...'}
							</Button>
						)
					}
					baseline={baseline}
					fallback="No baseline yet, so no endpoint has a threshold. A baseline sets them all."
					key={`${key}|${baseline?.setAt}`}
					rules={rules}
				/>
			) : (
				<p className="text-muted">These runs have no endpoint metrics.</p>
			)}
			{promoting && row && <Promote onClose={() => setPromoting(false)} row={row} runs={runs} />}
		</div>
	);
}
