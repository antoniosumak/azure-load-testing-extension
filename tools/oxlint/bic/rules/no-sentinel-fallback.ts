import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile } from '../paths.ts';

// `id`, `aipCode`, `ReinsuranceYear` — not `paid` or `valid`.
const identityName =
	/^(id|key|code|year|policyNumber|producerName)$|(Id|ID|Key|Code|Year|PolicyNumber|ProducerName)$/;

// Coercions keep the fallback flowing to wherever their result goes.
const coercions = new Set(['Boolean', 'Number', 'String', 'parseFloat', 'parseInt']);

// A missing key in a local lookup or query-key getter just misses; nothing is sent.
const localCalls = new Set([
	'add',
	'decodeURIComponent',
	'delete',
	'get',
	'has',
	'includes',
	'indexOf',
	'lastIndexOf',
	'localeCompare',
	'set'
]);

// `axios.get(url ?? '')` / `api.delete(id ?? 0)` send the fallback; local-call names do not exempt them.
const httpReceivers = /^(axios|api|http|instance|client|.*(Api|Client|Instance))$/;

const unwrap = (node: ESTree.Node): ESTree.Node =>
	node.type === 'ChainExpression' ||
	node.type === 'TSNonNullExpression' ||
	node.type === 'TSAsExpression'
		? unwrap(node.expression)
		: node;

const finalName = (node: ESTree.Node) => {
	const inner = unwrap(node);
	if (inner.type === 'Identifier') return inner.name;
	if (
		inner.type === 'MemberExpression' &&
		!inner.computed &&
		inner.property.type === 'Identifier'
	) {
		return inner.property.name;
	}
	return undefined;
};

const isHttpReceiver = (callee: ESTree.Node) => {
	const inner = unwrap(callee);
	if (inner.type !== 'MemberExpression') return false;
	const receiver = finalName(inner.object);
	return receiver !== undefined && httpReceivers.test(receiver);
};

const isSentinel = (node: ESTree.Node) =>
	node.type === 'Literal' && (node.value === 0 || node.value === '');

const gateKeys = new Set(['disabled', 'enabled']);

const isGateKey = (key: ESTree.Node) =>
	(key.type === 'Identifier' && gateKeys.has(key.name)) ||
	(key.type === 'Literal' && gateKeys.has(String(key.value)));

// `useX(params, { query: { enabled: !!id } })` already keeps the fallback from being sent.
const hasGate = (node: ESTree.Node): boolean =>
	node.type === 'ObjectExpression' &&
	node.properties.some(
		property => property.type === 'Property' && (isGateKey(property.key) || hasGate(property.value))
	);

const isFunction = (node: ESTree.Node) =>
	node.type === 'ArrowFunctionExpression' ||
	node.type === 'FunctionExpression' ||
	node.type === 'FunctionDeclaration';

// A template or `+` string keeps the fallback in the URL or route it builds.
const passThrough = new Set([
	'Property',
	'ObjectExpression',
	'TemplateLiteral',
	'TSAsExpression',
	'TSSatisfiesExpression'
]);

const isString = (node: ESTree.Node): boolean => {
	if (node.type === 'TemplateLiteral') return true;
	if (node.type === 'Literal') return typeof node.value === 'string';
	if (node.type === 'LogicalExpression') return isString(node.right);
	return (
		node.type === 'BinaryExpression' &&
		node.operator === '+' &&
		(isString(node.left) || isString(node.right))
	);
};

// `(year ?? 0) + 1` is arithmetic: the fallback becomes a different number, not part of a URL.
const passesThrough = (parent: ESTree.Node, child: ESTree.Node) =>
	passThrough.has(parent.type) ||
	(parent.type === 'BinaryExpression' &&
		parent.operator === '+' &&
		(isString(child) || isString(parent.left === child ? parent.right : parent.left)));

// `label={format(year ?? 0)}` is display; a handler function in between makes it a real call again.
const insideJsxExpression = (ancestors: ReadonlyArray<ESTree.Node>) => {
	for (let index = ancestors.length - 1; index >= 0; index--) {
		if (ancestors[index].type === 'JSXExpressionContainer') return true;
		if (isFunction(ancestors[index])) return false;
	}
	return false;
};

/** The call the fallback is an argument of, directly or through object literals and coercions. */
const sendsToCall = (node: ESTree.Node, ancestors: ReadonlyArray<ESTree.Node>) => {
	let child = node;
	for (let index = ancestors.length - 1; index >= 0; index--) {
		const parent = ancestors[index];
		if (parent.type === 'CallExpression' && parent.arguments.includes(child as ESTree.Argument)) {
			const name = finalName(parent.callee) ?? '';
			if (!coercions.has(name)) {
				return (
					(!localCalls.has(name) || isHttpReceiver(parent.callee)) &&
					!name.endsWith('QueryKey') &&
					!parent.arguments.some(hasGate) &&
					!insideJsxExpression(ancestors.slice(0, index))
				);
			}
		} else if (!passesThrough(parent, child)) {
			return false;
		}
		child = parent;
	}
	return false;
};

// `Number(id ?? '')` is reported by bic/no-unsafe-number-coercion.
const isNumberOfEmptyString = (node: ESTree.LogicalExpression, parent: ESTree.Node | undefined) =>
	node.right.type === 'Literal' &&
	node.right.value === '' &&
	parent?.type === 'CallExpression' &&
	parent.callee.type === 'Identifier' &&
	parent.callee.name === 'Number';

/** `id ?? 0` / `code ?? ''` turns a missing value into a real-looking one that an API or route accepts. */
export const noSentinelFallbackRule = defineRule({
	meta: {
		type: 'problem',
		docs: {
			description:
				"Disallow `?? 0` / `?? ''` fallbacks on ids, keys, codes and years passed to calls."
		},
		messages: {
			sentinel:
				'`{{name}} {{operator}} {{fallback}}` sends a real-looking {{fallback}} to the API or route when `{{name}}` is missing (e.g. `reinsuranceYear: 0`, `DELETE /items/`). Guard before the call or disable the query (`enabled`) until the value exists.'
		}
	},
	create(context) {
		if (isTestFile(context.filename)) return {};

		return {
			LogicalExpression(node) {
				if (node.operator !== '??' && node.operator !== '||') return;
				if (!isSentinel(node.right)) return;
				const name = finalName(node.left);
				if (!name || !identityName.test(name)) return;
				const ancestors = context.sourceCode.getAncestors(node);
				if (isNumberOfEmptyString(node, ancestors.at(-1))) return;
				if (!sendsToCall(node, ancestors)) return;
				context.report({
					node,
					messageId: 'sentinel',
					data: {
						name,
						operator: node.operator,
						fallback: node.right.type === 'Literal' && node.right.value === 0 ? '0' : "''"
					}
				});
			}
		};
	}
});
