import type { ButtonHTMLAttributes } from 'react';

import type { TRowStatus, TRunStatus } from '../../shared/contract.types.ts';

export function Button({
	className = '',
	primary,
	...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
	const look = primary
		? 'bg-accent text-white border-accent hover:brightness-110'
		: 'bg-btn text-fg border-transparent hover:bg-line';
	return (
		<button
			type="button"
			{...p}
			className={`h-8 rounded-[2px] border px-3 text-[13px] font-semibold disabled:pointer-events-none disabled:opacity-40 ${look} ${className}`}
		/>
	);
}

const CHIP = {
	failing: ['Failing', 'text-risk bg-risk-bg'],
	new: ['New', 'text-muted bg-btn'],
	'no-baseline': ['No baseline', 'text-muted bg-btn'],
	ok: ['Within baseline', 'text-ok-fg bg-ok-bg'],
	regressed: ['Regressed', 'text-risk bg-risk-bg']
} satisfies Record<TRowStatus | TRunStatus, [string, string]>;

export function StatusChip({ status }: { status: TRowStatus | TRunStatus }) {
	const [label, look] = CHIP[status];
	return (
		<span className={`inline-block rounded-[2px] px-2 py-0.5 text-xs font-semibold ${look}`}>
			{label}
		</span>
	);
}
