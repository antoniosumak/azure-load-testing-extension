import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile, normalizePath } from '../paths.ts';

const isoSliceMethods = new Set(['slice', 'split', 'substr', 'substring']);

const propertyName = (node: ESTree.Node) =>
	node.type === 'MemberExpression' && node.property.type === 'Identifier'
		? node.property.name
		: undefined;

// `startDate`, `date` — not `candidate` or `validate`.
const dateName = /(^|[a-z])Date$|^date$/;

// ponytail: name heuristic (no type info) — `*Date` identifiers are date-only strings in this
// codebase; a `*Date` that already holds a Date (a clone) is reported too.
// Full timestamps ('2024-01-01T10:00:00Z') parse correctly, so only date-only literals count.
const looksLikeDateString = (node: ESTree.Node) =>
	(node.type === 'Literal' &&
		typeof node.value === 'string' &&
		/^\d{4}-\d{2}-\d{2}$/.test(node.value)) ||
	(node.type === 'TemplateLiteral' && !node.quasis.some(quasi => /[T:]/.test(quasi.value.raw))) ||
	(node.type === 'Identifier' && dateName.test(node.name)) ||
	dateName.test(propertyName(node) ?? '');

/** Date-only values go through `@shared/utils/dateOnly` (time-zone tested). */
export const noRawDateParsingRule = defineRule({
	meta: {
		type: 'problem',
		docs: { description: 'Disallow parsing or slicing date-only strings outside dateOnly.ts.' },
		messages: {
			isoSlice:
				'`toISOString()` then cutting the string gives the UTC day, not the local day. Use `dateOnlyFromDate` / `todayDateOnly` from `@shared/utils/dateOnly`.',
			parse:
				'`new Date(dateString)` and `Date.parse(dateString)` parse date-only strings as UTC midnight and shifts the day. Use `dateOnlyToDate` / `formatDateOnly` from `@shared/utils/dateOnly`.'
		}
	},
	create(context) {
		const file = normalizePath(context.filename);
		if (file.endsWith('/shared/utils/dateOnly.ts') || isTestFile(file)) return {};

		return {
			CallExpression(node) {
				const callee = node.callee;
				if (
					isoSliceMethods.has(propertyName(callee) ?? '') &&
					callee.type === 'MemberExpression' &&
					callee.object.type === 'CallExpression' &&
					propertyName(callee.object.callee) === 'toISOString'
				) {
					context.report({ node, messageId: 'isoSlice' });
				}
				if (
					propertyName(callee) === 'parse' &&
					callee.type === 'MemberExpression' &&
					callee.object.type === 'Identifier' &&
					callee.object.name === 'Date' &&
					node.arguments.length === 1 &&
					looksLikeDateString(node.arguments[0])
				) {
					context.report({ node, messageId: 'parse' });
				}
			},
			NewExpression(node) {
				if (
					node.callee.type === 'Identifier' &&
					node.callee.name === 'Date' &&
					node.arguments.length === 1 &&
					looksLikeDateString(node.arguments[0])
				) {
					context.report({ node, messageId: 'parse' });
				}
			}
		};
	}
});
