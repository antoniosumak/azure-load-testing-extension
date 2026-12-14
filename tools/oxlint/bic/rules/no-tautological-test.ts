import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

const isTestFile = (filename: string) => /\.(test|spec)\.tsx?$/u.test(filename);
const equalityMatchers = new Set(['toBe', 'toEqual', 'toStrictEqual']);
const testCallees = new Set(['it', 'test']);

const isViFn = (node: ESTree.Node | null | undefined): boolean => {
	if (node?.type !== 'CallExpression') return false;
	const { callee } = node;
	if (callee.type !== 'MemberExpression') return false;
	if (
		callee.object.type === 'Identifier' &&
		callee.object.name === 'vi' &&
		callee.property.type === 'Identifier' &&
		callee.property.name === 'fn'
	)
		return true;
	return isViFn(callee.object);
};

const expectArgument = (node: ESTree.Node): ESTree.Node | undefined => {
	if (node.type === 'CallExpression') {
		if (node.callee.type === 'Identifier' && node.callee.name === 'expect')
			return node.arguments[0] as ESTree.Node | undefined;
		return expectArgument(node.callee);
	}
	if (node.type === 'MemberExpression') return expectArgument(node.object);
	return undefined;
};

const matcherName = (node: ESTree.CallExpression) =>
	node.callee.type === 'MemberExpression' && node.callee.property.type === 'Identifier'
		? node.callee.property.name
		: undefined;

const isNegated = (node: ESTree.CallExpression) =>
	node.callee.type === 'MemberExpression' &&
	node.callee.object.type === 'MemberExpression' &&
	node.callee.object.property.type === 'Identifier' &&
	node.callee.object.property.name === 'not';

const isFunction = (node: ESTree.Node) =>
	node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression';

/** True when `node` runs in the test body itself, not in a callback such as an MSW handler. */
const inTestBody = (node: ESTree.Node, isTestCall: (call: ESTree.Node) => boolean) => {
	let current = node.parent;
	while (current && !isFunction(current)) current = current.parent;
	return Boolean(current?.parent && isTestCall(current.parent));
};

const hasCall = (text: string) => text.includes('(');

const calledIdentifier = (node: ESTree.Node | undefined) =>
	node?.type === 'CallExpression' && node.callee.type === 'Identifier' ? node.callee : undefined;

/** `it`, `test.only`, `it.concurrent` and `it.each(table)` all lead to `it`/`test`. */
const isTestCallee = (node: ESTree.Node): boolean => {
	if (node.type === 'Identifier') return testCallees.has(node.name);
	if (node.type === 'MemberExpression') return isTestCallee(node.object);
	if (node.type === 'CallExpression') return isTestCallee(node.callee);
	return false;
};

/** `mock()` or `await mock()` as a statement of its own. */
const isStatementCall = (node: ESTree.Node) => {
	const parent = node.parent?.type === 'AwaitExpression' ? node.parent.parent : node.parent;
	return parent?.type === 'ExpressionStatement';
};

/** A value written in the test itself: `1`, `-1`, `` `a` ``, `undefined`, `[1]`, `{ a: 1 }`. */
const isConstant = (node: ESTree.Node | null): boolean => {
	if (!node) return false;
	switch (node.type) {
		case 'Literal':
			return true;
		case 'TemplateLiteral':
			return node.expressions.length === 0;
		case 'UnaryExpression':
			return isConstant(node.argument);
		case 'Identifier':
			return node.name === 'undefined';
		case 'ArrayExpression':
			return node.elements.every(element => isConstant(element));
		case 'ObjectExpression':
			return node.properties.every(
				property => property.type === 'Property' && !property.computed && isConstant(property.value)
			);
		default:
			return false;
	}
};

/**
 * A test that cannot fail: it compares a value with itself, asserts a literal, asserts what a
 * `vi.fn()` mock returns, or checks that a mock the test body called itself was called. Comparing
 * two calls (`f(x)` with `f(x)`) is allowed: that tests determinism or memoisation.
 */
export const noTautologicalTestRule = defineRule({
	meta: {
		type: 'problem',
		docs: { description: 'Disallow assertions that cannot fail or only check the test setup.' },
		messages: {
			literal: 'The assertion checks a literal. Assert on what the code under test returns.',
			mockCall:
				'The test calls `{{name}}` itself and then asserts it was called. Call the code under test and assert on its effect.',
			mockReturn:
				'`{{name}}` is a vi.fn() mock: this asserts its own setup. Assert on the code that uses it.',
			same: 'Both sides of the assertion are the same expression, so it cannot fail.'
		}
	},
	create(context) {
		if (!isTestFile(context.filename)) return {};
		// Binding positions, not names: a `vi.fn()` declared in one test does not make a real
		// function with the same name in another test a mock.
		const mocks = new Set<number>();
		const calledInTest: Array<Set<number>> = [];
		const isTestCall = (node: ESTree.Node) =>
			node.type === 'CallExpression' && isTestCallee(node.callee);
		const bindingOf = (node: ESTree.IdentifierReference) => {
			for (
				let scope: ReturnType<typeof context.sourceCode.getScope> | null =
					context.sourceCode.getScope(node);
				scope;
				scope = scope.upper
			) {
				const variable = scope.set.get(node.name);
				if (variable) return variable.identifiers[0]?.start;
			}
			return undefined;
		};
		const mockOf = (node: ESTree.IdentifierReference | undefined) => {
			const binding = node && bindingOf(node);
			return binding !== undefined && mocks.has(binding) ? binding : undefined;
		};
		return {
			VariableDeclarator(node) {
				if (node.id.type === 'Identifier' && isViFn(node.init)) mocks.add(node.id.start);
			},
			CallExpression(node) {
				if (isTestCall(node)) {
					calledInTest.push(new Set());
					return;
				}
				const called = mockOf(calledIdentifier(node));
				if (called !== undefined && isStatementCall(node) && inTestBody(node, isTestCall))
					calledInTest.at(-1)?.add(called);

				const matcher = matcherName(node);
				const actual = matcher ? expectArgument(node.callee) : undefined;
				if (!matcher || !actual) return;
				const { sourceCode } = context;
				const [expected] = node.arguments;
				// A literal checked against the code under test (`toMatch(PATTERN)`, reversed args) can fail.
				if (actual.type === 'Literal' && (!expected || isConstant(expected))) {
					context.report({ messageId: 'literal', node });
					return;
				}
				const negated = isNegated(node);
				if (
					!negated &&
					equalityMatchers.has(matcher) &&
					expected &&
					!hasCall(sourceCode.getText(actual)) &&
					sourceCode.getText(expected) === sourceCode.getText(actual)
				) {
					context.report({ messageId: 'same', node });
					return;
				}
				const returned = calledIdentifier(actual);
				if (returned && mockOf(returned) !== undefined) {
					context.report({ data: { name: returned.name }, messageId: 'mockReturn', node });
					return;
				}
				if (
					!negated &&
					matcher.startsWith('toHaveBeenCalled') &&
					actual.type === 'Identifier' &&
					calledInTest.at(-1)?.has(mockOf(actual) ?? -1)
				) {
					context.report({ data: { name: actual.name }, messageId: 'mockCall', node });
				}
			},
			'CallExpression:exit'(node: ESTree.CallExpression) {
				if (isTestCall(node)) calledInTest.pop();
			}
		};
	}
});
