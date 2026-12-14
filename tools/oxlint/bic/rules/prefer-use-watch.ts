import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

const isFunction = (
	node: ESTree.Node | undefined
): node is ESTree.Function | ESTree.ArrowFunctionExpression =>
	node?.type === 'ArrowFunctionExpression' ||
	node?.type === 'FunctionExpression' ||
	node?.type === 'FunctionDeclaration';

const handlerName = /^(on|handle)[A-Z]/;

const deferredCallees = new Set([
	'addEventListener',
	'catch',
	'finally',
	'handleSubmit',
	'queueMicrotask',
	'requestAnimationFrame',
	'setInterval',
	'setTimeout',
	'subscribe',
	'then',
	'useEffect',
	'useInsertionEffect',
	'useLayoutEffect',
	'watch'
]);

const calleeName = (callee: ESTree.Node) => {
	if (callee.type === 'Identifier') return callee.name;
	if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') {
		return callee.property.name;
	}
	return undefined;
};

// No type info: `map`/`filter` callbacks, cell renderers and `useMemo` run during render, so only
// functions that are clearly handlers, effects or async callbacks count as outside render.
// `useCallback` usually wraps a handler; a `render*` callback is a render helper.
const runsOutsideRender = (fn: ESTree.Node) => {
	if (!isFunction(fn)) return false;
	if (fn.async) return true;
	if (fn.type === 'FunctionDeclaration') return handlerName.test(fn.id?.name ?? '');
	const parent = fn.parent;
	switch (parent?.type) {
		case 'CallExpression': {
			const callee = calleeName(parent.callee) ?? '';
			if (callee === 'useCallback') {
				const declarator = parent.parent;
				return !(
					declarator?.type === 'VariableDeclarator' &&
					declarator.id.type === 'Identifier' &&
					declarator.id.name.startsWith('render')
				);
			}
			return parent.callee !== fn && deferredCallees.has(callee);
		}
		case 'JSXExpressionContainer':
			return (
				parent.parent?.type === 'JSXAttribute' &&
				parent.parent.name.type === 'JSXIdentifier' &&
				handlerName.test(parent.parent.name.name)
			);
		case 'VariableDeclarator':
			return parent.id.type === 'Identifier' && handlerName.test(parent.id.name);
		case 'Property':
			return (
				parent.value === fn && parent.key.type === 'Identifier' && handlerName.test(parent.key.name)
			);
		default:
			return false;
	}
};

const isRenderTime = (node: ESTree.Node) => {
	for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
		if (runsOutsideRender(ancestor)) return false;
	}
	return true;
};

const formHooks = new Set(['useForm', 'useFormContext']);

/** `watch()` in render re-renders the whole form on every change; `useWatch` re-renders only its subscriber. */
export const preferUseWatchRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: {
			description: 'Require useWatch instead of reading values with form.watch() in render.'
		},
		messages: {
			useWatch:
				'Read form values with `useWatch({ control, name })`, not `.watch()`. `watch` re-renders the whole form on every change.'
		}
	},
	create(context) {
		const check = (call: ESTree.CallExpression) => {
			// watch(callback) is the subscription API, not a render-time read.
			if (!isFunction(call.arguments[0]) && isRenderTime(call)) {
				context.report({ node: call, messageId: 'useWatch' });
			}
		};

		return {
			CallExpression(node) {
				const callee = node.callee;
				if (
					callee.type === 'MemberExpression' &&
					callee.property.type === 'Identifier' &&
					callee.property.name === 'watch'
				) {
					check(node);
				}
			},
			VariableDeclarator(node) {
				if (
					node.id.type !== 'ObjectPattern' ||
					node.init?.type !== 'CallExpression' ||
					node.init.callee.type !== 'Identifier' ||
					!formHooks.has(node.init.callee.name)
				) {
					return;
				}
				const watchBinding = node.id.properties.find(
					property =>
						property.type === 'Property' &&
						!property.computed &&
						property.key.type === 'Identifier' &&
						property.key.name === 'watch' &&
						property.value.type === 'Identifier'
				);
				if (watchBinding?.type !== 'Property' || watchBinding.value.type !== 'Identifier') return;
				const localName = watchBinding.value.name;
				const variable = context.sourceCode
					.getDeclaredVariables(node)
					.find(declared => declared.name === localName);
				for (const reference of variable?.references ?? []) {
					const parent = reference.identifier.parent;
					if (parent?.type === 'CallExpression' && parent.callee === reference.identifier) {
						check(parent);
					}
				}
			}
		};
	}
});
