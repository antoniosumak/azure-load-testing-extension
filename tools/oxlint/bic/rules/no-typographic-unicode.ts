import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile } from '../paths.ts';

// En dash, em dash, ellipsis, and the Arrows block.
const typographic = /[\u2013\u2014\u2026\u2190-\u21FF]/;

const isKeyOrModuleSource = (node: ESTree.Node) => {
	const parent = node.parent;
	switch (parent?.type) {
		case 'Property':
		case 'PropertyDefinition':
		case 'MethodDefinition':
		case 'TSPropertySignature':
			return parent.key === node;
		case 'ImportDeclaration':
		case 'ExportNamedDeclaration':
		case 'ExportAllDeclaration':
		case 'ImportExpression':
			return parent.source === node;
		default:
			return false;
	}
};

/** Reviewers want plain ASCII punctuation in UI text; typographic characters slip in from copy-paste and AI output. */
export const noTypographicUnicodeRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Disallow en/em dashes, ellipsis and arrow characters in strings.' },
		messages: {
			ascii:
				'Use plain ASCII (`-`, `...`, `->`) instead of en/em dashes, ellipsis or arrow characters.'
		}
	},
	create(context) {
		if (isTestFile(context.filename)) return {};

		const check = (node: ESTree.Node, text: string) => {
			if (!typographic.test(text) || isKeyOrModuleSource(node)) return;
			// Multi-line JSXText starts lines above the character; point at the character itself.
			const offset = context.sourceCode.getText(node).search(typographic);
			if (offset === -1) {
				context.report({ node, messageId: 'ascii' });
				return;
			}
			const start = node.range[0] + offset;
			context.report({
				loc: {
					start: context.sourceCode.getLocFromIndex(start),
					end: context.sourceCode.getLocFromIndex(start + 1)
				},
				messageId: 'ascii'
			});
		};
		return {
			Literal(node) {
				if (typeof node.value === 'string') check(node, node.value);
			},
			JSXText: node => check(node, node.value),
			TemplateElement: node => check(node, node.value.cooked ?? node.value.raw)
		};
	}
});
