import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

const isClassString = (node: ESTree.Node) =>
	node.type === 'Literal' && typeof node.value === 'string' && node.value !== '';

const isEmptyBranch = (node: ESTree.Node) =>
	(node.type === 'Literal' && (node.value === '' || node.value === null)) ||
	(node.type === 'Identifier' && node.name === 'undefined');

const isConditionalClass = (node: ESTree.Node) =>
	(node.type === 'LogicalExpression' && node.operator === '&&' && isClassString(node.right)) ||
	(node.type === 'ConditionalExpression' &&
		((isClassString(node.consequent) && isEmptyBranch(node.alternate)) ||
			(isEmptyBranch(node.consequent) && isClassString(node.alternate))));

/** A template string leaves "undefined", "null" or stray spaces in the class list; cn() drops falsy parts, and its object form reads best for on/off classes. */
export const preferCnRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Require cn() and its object syntax for conditional className values.' },
		messages: {
			useCn: 'Build conditional classes with `cn()`, not a template string.',
			useCnObject:
				"Pass an on/off class as a cn() object: `cn('base', { 'class': condition })`, not `condition && 'class'` or `condition ? 'class' : ''`."
		}
	},
	create(context) {
		return {
			CallExpression(node) {
				if (node.callee.type !== 'Identifier' || node.callee.name !== 'cn') return;
				for (const argument of node.arguments) {
					if (isConditionalClass(argument)) {
						context.report({ node: argument, messageId: 'useCnObject' });
					}
				}
			},
			JSXAttribute(node) {
				if (
					node.name.type !== 'JSXIdentifier' ||
					!/className$/i.test(node.name.name) ||
					node.value?.type !== 'JSXExpressionContainer'
				) {
					return;
				}
				const expression = node.value.expression;
				if (expression.type === 'TemplateLiteral' && expression.expressions.length > 0) {
					context.report({ node: expression, messageId: 'useCn' });
				}
			}
		};
	}
});
