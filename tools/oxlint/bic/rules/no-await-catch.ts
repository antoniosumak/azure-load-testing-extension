import { defineRule } from '@oxlint/plugins';

/** One error style per function: `await` with try/catch, not `await` on a `.catch()` chain. */
export const noAwaitCatchRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Disallow awaiting a .catch() chain.' },
		messages: {
			mixed: 'Do not mix `await` with `.catch()`. Wrap the `await` in try/catch.'
		}
	},
	create(context) {
		return {
			AwaitExpression(node) {
				const argument = node.argument;
				if (
					argument.type === 'CallExpression' &&
					argument.callee.type === 'MemberExpression' &&
					argument.callee.property.type === 'Identifier' &&
					argument.callee.property.name === 'catch'
				) {
					context.report({ node, messageId: 'mixed' });
				}
			}
		};
	}
});
