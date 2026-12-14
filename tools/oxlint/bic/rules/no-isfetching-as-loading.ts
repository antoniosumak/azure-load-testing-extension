import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile } from '../paths.ts';

const loadingName = /loading|busy|pending|deleting|saving/i;

const isFunction = (node: ESTree.Node) =>
	node.type === 'ArrowFunctionExpression' ||
	node.type === 'FunctionExpression' ||
	node.type === 'FunctionDeclaration';

const isMemoHook = (callee: ESTree.Node) => {
	let name: string | undefined;
	if (callee.type === 'Identifier') name = callee.name;
	else if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier')
		name = callee.property.name;
	return name === 'useMemo' || name === 'useCallback';
};

const keyName = (key: ESTree.Node) => {
	if (key.type === 'Identifier') return key.name;
	if (key.type === 'Literal') return String(key.value);
	return undefined;
};

const slotTypes = new Set([
	'VariableDeclarator',
	'Property',
	'JSXAttribute',
	'AssignmentExpression'
]);

/** The name a slot node assigns `child` to, when `child` is the assigned value. */
const slotName = (slot: ESTree.Node, child: ESTree.Node) => {
	switch (slot.type) {
		case 'VariableDeclarator':
			return slot.init === child && slot.id.type === 'Identifier' ? slot.id.name : undefined;
		case 'Property':
			return slot.value === child && !slot.computed ? keyName(slot.key) : undefined;
		case 'JSXAttribute':
			return slot.name.type === 'JSXIdentifier' ? slot.name.name : undefined;
		case 'AssignmentExpression':
			return slot.right === child && slot.left.type === 'Identifier' ? slot.left.name : undefined;
		default:
			return undefined;
	}
};

const isMemoCallback = (node: ESTree.Node | null | undefined) => {
	if (!node || !isFunction(node)) return false;
	const call = node.parent;
	return call?.type === 'CallExpression' && isMemoHook(call.callee);
};

// `useMemo(() => { return isFetching; }, ...)`: the return of a memo callback body is its value.
const isMemoBodyReturn = (node: ESTree.Node) =>
	(node.type === 'BlockStatement' && isMemoCallback(node.parent)) ||
	(node.type === 'ReturnStatement' &&
		node.parent?.type === 'BlockStatement' &&
		isMemoCallback(node.parent.parent));

const stopsWalk = (parent: ESTree.Node, child: ESTree.Node) => {
	// The deps array of useMemo lists the flag without deriving anything from it.
	if (parent.type === 'CallExpression')
		return isMemoHook(parent.callee) && parent.arguments[0] !== child;
	if (isFunction(parent)) return !isMemoCallback(parent);
	if (isMemoBodyReturn(parent)) return false;
	return (
		parent.type.endsWith('Statement') ||
		parent.type.endsWith('Declaration') ||
		parent.type === 'JSXElement' ||
		parent.type === 'JSXFragment'
	);
};

/**
 * The name `node`'s value is assigned to: variable, object property, JSX attribute or assignment target.
 * Looks through useMemo callbacks; stops at any other function so handlers are not matched by their name.
 */
const slotOf = (node: ESTree.Node): { name: string; slot: ESTree.Node } | undefined => {
	let child = node;
	for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
		if (slotTypes.has(parent.type)) {
			const name = slotName(parent, child);
			return name ? { name, slot: parent } : undefined;
		}
		if (stopsWalk(parent, child)) return undefined;
	}
	return undefined;
};

/** `isFetching` is also true on every background refetch, so as a loading flag it flickers spinners and resets forms. */
export const noIsFetchingAsLoadingRule = defineRule({
	meta: {
		type: 'problem',
		docs: { description: 'Disallow deriving a loading/busy flag from a query isFetching.' },
		messages: {
			fetching:
				'`{{name}}` is derived from `isFetching`, which is true on every background refetch too. Use `isLoading` / `isPending` for the first load; keep `isFetching` for a refetch indicator.'
		}
	},
	create(context) {
		if (isTestFile(context.filename)) return {};
		const reported = new Set<ESTree.Node>();

		return {
			Identifier(node) {
				if (node.name !== 'isFetching') return;
				const parent = node.parent;

				if (parent.type === 'Property' && parent.parent.type === 'ObjectPattern') {
					// `const { isFetching: isLoading } = useQuery()`, also with a default (`isLoading = false`).
					const value =
						parent.value.type === 'AssignmentPattern' ? parent.value.left : parent.value;
					if (
						parent.key === node &&
						!parent.shorthand &&
						value.type === 'Identifier' &&
						loadingName.test(value.name)
					) {
						context.report({
							node: parent,
							messageId: 'fetching',
							data: { name: value.name }
						});
					}
					return;
				}

				let read: ESTree.Node = node;
				if (parent.type === 'MemberExpression') {
					if (parent.property === node && parent.computed) return;
					read = parent;
				} else if (parent.type === 'Property' && parent.key === node && !parent.shorthand) {
					return;
				}

				const target = slotOf(read);
				if (!target || !loadingName.test(target.name) || reported.has(target.slot)) return;
				reported.add(target.slot);
				context.report({ node, messageId: 'fetching', data: { name: target.name } });
			}
		};
	}
});
