import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile } from '../paths.ts';

const SKIP_KEYS = new Set(['parent', 'loc', 'range', 'start', 'end']);

const isAstNode = (value: unknown): value is ESTree.Node =>
	typeof value === 'object' && value !== null && typeof (value as ESTree.Node).type === 'string';

// Nested function-like nodes have their own visitor; descending into them reports twice.
const FUNCTION_NODE_TYPES = new Set([
	'ArrowFunctionExpression',
	'FunctionDeclaration',
	'FunctionExpression',
	'TSDeclareFunction',
	'TSFunctionType',
	'TSMethodSignature'
]);

// Deep-scan a parameter's type annotation for a `QueryClient` reference, covering both
// `qc: QueryClient` and `args: { queryClient: QueryClient }`. Name-based (oxlint JS plugins
// get no type info); `parent` is skipped so the walk cannot cycle.
const findQueryClientRef = (node: ESTree.Node): ESTree.Node | undefined => {
	if (
		node.type === 'TSTypeReference' &&
		node.typeName?.type === 'Identifier' &&
		node.typeName.name === 'QueryClient'
	) {
		return node;
	}
	for (const [key, value] of Object.entries(node)) {
		if (SKIP_KEYS.has(key)) continue;
		const children = Array.isArray(value) ? value : [value];
		for (const child of children) {
			if (isAstNode(child) && !FUNCTION_NODE_TYPES.has(child.type)) {
				const hit = findQueryClientRef(child);
				if (hit) return hit;
			}
		}
	}
	return undefined;
};

export const noQueryClientParamRule = defineRule({
	meta: {
		type: 'problem',
		docs: {
			description:
				'Disallow passing a QueryClient as a parameter; import the queryClient singleton.'
		},
		messages: {
			imported:
				'Import the `queryClient` singleton from `@queryClient` instead of passing a QueryClient as a parameter.'
		}
	},
	create(context) {
		if (isTestFile(context.filename)) {
			return {};
		}
		const checkParams = (node: { params: ReadonlyArray<ESTree.Node> }) => {
			for (const param of node.params) {
				const hit = findQueryClientRef(param);
				if (hit) {
					context.report({ node: hit, messageId: 'imported' });
				}
			}
		};
		return {
			ArrowFunctionExpression: checkParams,
			FunctionDeclaration: checkParams,
			FunctionExpression: checkParams,
			TSDeclareFunction: checkParams,
			TSFunctionType: checkParams,
			TSMethodSignature: checkParams
		};
	}
});
