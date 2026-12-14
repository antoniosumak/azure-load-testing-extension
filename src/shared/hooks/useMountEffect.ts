import { useEffect, useRef } from 'react';

/**
 * Wrapper around useEffect with an empty dependency array.
 * Makes mount-only intent explicit and prevents ad-hoc useEffect usage.
 *
 * Use for: DOM integration, third-party widget lifecycles, browser API subscriptions.
 * Do NOT use for: derived state, data fetching, event responses.
 */
export function useMountEffect(effect: () => void | (() => void)) {
	// A ref, not a dependency: the effect from the first render is the one that runs.
	const mountEffect = useRef(effect);
	useEffect(() => mountEffect.current(), []);
}
