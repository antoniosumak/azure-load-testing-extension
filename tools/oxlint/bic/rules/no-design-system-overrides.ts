import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

const classNameHelpers = new Set(['clsx', 'cn', 'cva', 'twMerge']);

// Order matters: first match per class token wins.
const checks = [
	// Tailwind v4 puts `!` last (`bg-red-500!`), v3 first (`!bg-red-500`).
	{ messageId: 'important', test: (token: string) => /(?:(?:^|:)!)|(?:!$)/.test(token) },
	{ messageId: 'descendant', test: (token: string) => token.includes('[&_') },
	{ messageId: 'scrollbar', test: (token: string) => token.includes('-webkit-scrollbar') },
	{
		messageId: 'arbitrarySize',
		test: (token: string) => /\[-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem)\]/.test(token)
	}
] as const;

const isClassNameContext = (ancestors: ReadonlyArray<ESTree.Node>) =>
	ancestors.some(
		node =>
			(node.type === 'JSXAttribute' &&
				node.name.type === 'JSXIdentifier' &&
				/className$/i.test(node.name.name)) ||
			(node.type === 'CallExpression' &&
				node.callee.type === 'Identifier' &&
				classNameHelpers.has(node.callee.name))
	);

/** Class strings use @bozic/ui variants and the Tailwind scale, not overrides. */
export const noDesignSystemOverridesRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Disallow Tailwind classes that override @bozic/ui styles.' },
		messages: {
			arbitrarySize:
				'`{{token}}` uses an arbitrary px/rem value. Use the Tailwind scale or a @bozic/tokens value.',
			descendant:
				'`{{token}}` restyles child elements. Use a @bozic/ui variant, or add the variant to @bozic/ui.',
			important:
				'`{{token}}` uses `!` to beat component styles. Use a @bozic/ui variant, or fix the conflicting rule.',
			scrollbar: '`{{token}}` styles the scrollbar by hand. Use the @bozic/ui scroll area.'
		}
	},
	create(context) {
		const checkText = (node: ESTree.Node, text: string) => {
			if (!isClassNameContext(context.sourceCode.getAncestors(node))) return;
			for (const token of text.split(/\s+/)) {
				const hit = checks.find(check => check.test(token));
				if (hit) context.report({ node, messageId: hit.messageId, data: { token } });
			}
		};

		return {
			Literal: node => typeof node.value === 'string' && checkText(node, node.value),
			TemplateElement: node => checkText(node, node.value.cooked ?? node.value.raw)
		};
	}
});
