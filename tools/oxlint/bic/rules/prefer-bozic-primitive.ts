import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile, normalizePath } from '../paths.ts';

const classNameHelpers = new Set(['clsx', 'cn', 'twMerge']);

const nativeElements = new Map([
	['button', '`Button` from `@bozic/ui/button` (`variant="wrapper"` for an unstyled click target)'],
	['select', '`Combobox` from `@bozic/ui/combobox`'],
	['textarea', '`Textarea` from `@bozic/ui/textarea`']
]);

const inputTypes = new Map([
	['checkbox', '`Checkbox` from `@bozic/ui/checkbox`'],
	['radio', '`RadioGroup` from `@bozic/ui/radio-group`'],
	['range', '`Slider` from `@bozic/ui/slider`']
]);

// Hidden inputs carry form data; file inputs sit behind custom dropzones.
const skippedInputTypes = new Set(['file', 'hidden']);

// Print pages rendered headless for PDF export, outside the app theme.
const isPdfFile = (filename: string) => /\/[^/]*(?:PDF|Pdf)\//.test(filename);

// react-dropzone's getInputProps() renders its own hidden file input.
const isDropzoneInput = (node: ESTree.JSXOpeningElement) =>
	node.attributes.some(
		attribute =>
			attribute.type === 'JSXSpreadAttribute' &&
			attribute.argument.type === 'CallExpression' &&
			attribute.argument.callee.type === 'Identifier' &&
			attribute.argument.callee.name === 'getInputProps'
	);

const isGridClass = (token: string) => {
	const utility = token.slice(token.lastIndexOf(':') + 1);
	return utility === 'grid' || utility === 'inline-grid' || utility.startsWith('grid-cols-');
};

const staticClassStrings = (value: ESTree.JSXAttribute['value']): Array<string> => {
	if (value?.type === 'Literal' && typeof value.value === 'string') return [value.value];
	if (value?.type !== 'JSXExpressionContainer') return [];
	const expression = value.expression;
	if (expression.type === 'Literal' && typeof expression.value === 'string') {
		return [expression.value];
	}
	if (
		expression.type === 'CallExpression' &&
		expression.callee.type === 'Identifier' &&
		classNameHelpers.has(expression.callee.name)
	) {
		return expression.arguments.flatMap(arg =>
			arg.type === 'Literal' && typeof arg.value === 'string' ? [arg.value] : []
		);
	}
	return [];
};

const findAttribute = (node: ESTree.JSXOpeningElement, name: string) =>
	node.attributes.find(
		(attribute): attribute is ESTree.JSXAttribute =>
			attribute.type === 'JSXAttribute' &&
			attribute.name.type === 'JSXIdentifier' &&
			attribute.name.name === name
	);

/** CLAUDE.md: never hand-roll a primitive @bozic/ui already provides; reviewers keep flagging native controls and CSS-grid divs. */
export const preferBozicPrimitiveRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Require @bozic/ui primitives over native controls and grid divs.' },
		messages: {
			native: 'Native `<{{element}}>`. Use {{component}}.',
			grid: 'CSS grid on a `<div>`. Use `Grid` (and `GridItem`) from `@bozic/ui/grid`.'
		}
	},
	create(context) {
		const filename = normalizePath(context.filename);
		if (isTestFile(filename) || isPdfFile(filename)) return {};

		return {
			JSXOpeningElement(node) {
				if (node.name.type !== 'JSXIdentifier') return;
				const element = node.name.name;

				if (element === 'div') {
					const className = findAttribute(node, 'className');
					const tokens = staticClassStrings(className?.value ?? null).flatMap(text =>
						text.split(/\s+/)
					);
					if (tokens.some(isGridClass)) context.report({ node, messageId: 'grid' });
					return;
				}

				if (element === 'input') {
					const typeValue = findAttribute(node, 'type')?.value;
					const type =
						typeValue?.type === 'Literal' && typeof typeValue.value === 'string'
							? typeValue.value
							: undefined;
					if ((type && skippedInputTypes.has(type)) || isDropzoneInput(node)) return;
					const component = inputTypes.get(type ?? '') ?? '`Input` from `@bozic/ui/input`';
					context.report({ node, messageId: 'native', data: { element, component } });
					return;
				}

				const component = nativeElements.get(element);
				if (component) context.report({ node, messageId: 'native', data: { element, component } });
			}
		};
	}
});
