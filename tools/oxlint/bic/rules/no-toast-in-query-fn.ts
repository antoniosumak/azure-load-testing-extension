import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

const promiseChain = new Set(['catch', 'finally', 'then']);

const isFunction = (node: ESTree.Node) =>
	node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression';

const isToastCall = (callee: ESTree.Node) =>
	(callee.type === 'Identifier' && callee.name === 'toast') ||
	(callee.type === 'MemberExpression' &&
		callee.object.type === 'Identifier' &&
		callee.object.name === 'toast');

const isPromiseCallback = (parent: ESTree.Node | undefined) =>
	parent?.type === 'CallExpression' &&
	parent.callee.type === 'MemberExpression' &&
	parent.callee.property.type === 'Identifier' &&
	promiseChain.has(parent.callee.property.name);

// `useMemo` or `React.useMemo`.
const isUseMemo = (callee: ESTree.Node) =>
	(callee.type === 'Identifier' && callee.name === 'useMemo') ||
	(callee.type === 'MemberExpression' &&
		callee.property.type === 'Identifier' &&
		callee.property.name === 'useMemo');

/** Where the toast runs: the innermost function, looking through .then/.catch/.finally callbacks. */
const reRunningOwner = (ancestors: ReadonlyArray<ESTree.Node>) => {
	for (let index = ancestors.length - 1; index > 0; index--) {
		if (!isFunction(ancestors[index])) continue;
		const parent = ancestors[index - 1];
		if (isPromiseCallback(parent)) continue;
		if (
			parent.type === 'Property' &&
			parent.key.type === 'Identifier' &&
			parent.key.name === 'queryFn'
		) {
			return 'queryFn';
		}
		if (parent.type === 'CallExpression' && isUseMemo(parent.callee)) {
			return 'useMemo';
		}
		return undefined;
	}
	return undefined;
};

/** queryFn and useMemo re-run on their own, so a toast there fires again on every re-run. */
export const noToastInQueryFnRule = defineRule({
	meta: {
		type: 'problem',
		docs: { description: 'Disallow toasts inside queryFn and useMemo callbacks.' },
		messages: {
			reRuns:
				'`{{owner}}` re-runs (retries, refetch on focus, re-render) and toasts each time. Toast once from an event handler or mutation callback, or render the query error state.'
		}
	},
	create(context) {
		return {
			CallExpression(node) {
				if (!isToastCall(node.callee)) return;
				const owner = reRunningOwner(context.sourceCode.getAncestors(node));
				if (owner) context.report({ node, messageId: 'reRuns', data: { owner } });
			}
		};
	}
});
