import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile } from '../paths.ts';

const isIdentifier = (node: ESTree.Node | null | undefined, name: string) =>
	node?.type === 'Identifier' && node.name === name;

// `arr.filter(Number)` keeps truthy numbers; it never stores the coerced value.
const predicateMethods = new Set(['every', 'filter', 'find', 'findIndex', 'some']);

const calleeName = (callee: ESTree.Node): string | undefined => {
	if (callee.type === 'Identifier') return callee.name;
	if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') {
		return callee.property.name;
	}
	// Curried formatters: `formatNumber(2)(value)`.
	if (callee.type === 'CallExpression') return calleeName(callee.callee);
	return undefined;
};

const receiverCall = (node: ESTree.CallExpression) => {
	const callee = node.callee;
	return callee.type === 'MemberExpression' && callee.object.type === 'CallExpression'
		? calleeName(callee.object.callee)
		: undefined;
};

const isEmptyStringFallback = (node: ESTree.Node) =>
	node.type === 'LogicalExpression' &&
	(node.operator === '??' || node.operator === '||') &&
	node.right.type === 'Literal' &&
	node.right.value === '';

// `formatNumber(2)(value)` and `formatAmount(value)`; `dayjs(d).format('YYYY')` is a valid year parse.
const formatterName = (callee: ESTree.Node): string | undefined => {
	if (callee.type === 'Identifier') return callee.name;
	if (callee.type === 'CallExpression') return formatterName(callee.callee);
	return undefined;
};

const isMissingFallback = (node: ESTree.Node) =>
	isIdentifier(node, 'undefined') ||
	(node.type === 'Literal' && (node.value === null || node.value === ''));

// `String(Number(code))` normalizes '007' to '7'; only a visibly optional input can become 'NaN'.
// `Number(x ?? 0)` never is NaN.
const isOptionalNumberCall = (node: ESTree.Node | undefined) => {
	if (node?.type !== 'CallExpression' || !isIdentifier(node.callee, 'Number')) return false;
	const [argument] = node.arguments;
	return (
		argument?.type === 'ChainExpression' ||
		(argument?.type === 'LogicalExpression' && isMissingFallback(argument.right))
	);
};

/** `Number('')` is 0 and `Number(undefined)` is NaN; both look like real values downstream. */
export const noUnsafeNumberCoercionRule = defineRule({
	meta: {
		type: 'problem',
		docs: {
			description: 'Disallow `Number` coercions that turn empty or formatted input into 0 or NaN.'
		},
		messages: {
			callback:
				'`Number` as a callback or parser turns an empty value into 0 (and junk into NaN). Map with `value => nullishStringToNumber(value)` from `@shared/utils/handleNullish`, which returns undefined for empty input.',
			emptyFallback:
				"`Number(x ?? '')` is 0 when `x` is missing, so the missing value is saved as 0. Use `nullishStringToNumber(x)` from `@shared/utils/handleNullish` and handle undefined.",
			formatted:
				'`Number(format…(…))` is NaN once the formatter adds thousands separators, units or an empty string. Keep the raw number; format only for display.',
			roundTrip:
				"`String(Number(x))` renders 'NaN' when `x` is missing. Parse with `nullishStringToNumber` from `@shared/utils/handleNullish` and handle undefined before converting back."
		}
	},
	create(context) {
		if (isTestFile(context.filename)) return {};

		// `const [year, month] = s.split('-').map(Number)` and `.filter(Boolean).map(Number)` never see ''.
		const isSafeSplitOrFiltered = (node: ESTree.CallExpression) => {
			const receiver = receiverCall(node);
			if (receiver === 'filter') return true;
			if (receiver !== 'split') return false;
			const parent = context.sourceCode.getAncestors(node).at(-1);
			return parent?.type === 'VariableDeclarator' && parent.id.type === 'ArrayPattern';
		};

		return {
			CallExpression(node) {
				const name = calleeName(node.callee) ?? '';
				if (!predicateMethods.has(name)) {
					for (const argument of node.arguments) {
						if (isIdentifier(argument, 'Number') && !isSafeSplitOrFiltered(node)) {
							context.report({ node: argument, messageId: 'callback' });
						}
					}
				}

				const [first] = node.arguments;
				if (!first) return;
				if (isIdentifier(node.callee, 'Number')) {
					if (isEmptyStringFallback(first)) {
						context.report({ node, messageId: 'emptyFallback' });
					} else if (
						first.type === 'CallExpression' &&
						formatterName(first.callee)?.startsWith('format')
					) {
						context.report({ node, messageId: 'formatted' });
					}
				}
				if (isIdentifier(node.callee, 'String') && isOptionalNumberCall(first)) {
					context.report({ node, messageId: 'roundTrip' });
				}
			},
			JSXAttribute(node) {
				if (
					node.value?.type === 'JSXExpressionContainer' &&
					isIdentifier(node.value.expression as ESTree.Node, 'Number')
				) {
					context.report({ node: node.value, messageId: 'callback' });
				}
			},
			Property(node) {
				if (isIdentifier(node.value, 'Number')) {
					context.report({ node: node.value, messageId: 'callback' });
				}
			}
		};
	}
});
