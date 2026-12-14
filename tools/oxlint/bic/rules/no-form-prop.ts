import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile, normalizePath } from '../paths.ts';

const isUseFormReturn = (type: ESTree.TSType): boolean => {
	if (type.type === 'TSUnionType') return type.types.some(isUseFormReturn);
	if (type.type !== 'TSTypeReference') return false;
	const name = type.typeName;
	return (
		(name.type === 'Identifier' && name.name === 'UseFormReturn') ||
		(name.type === 'TSQualifiedName' && name.right.name === 'UseFormReturn')
	);
};

const isComponentName = (name: string | undefined) => name !== undefined && /^[A-Z]/.test(name);

const functionName = (fn: ESTree.Node) => {
	if (fn.type === 'FunctionDeclaration' || fn.type === 'FunctionExpression') {
		if (fn.id) return fn.id.name;
	}
	const declarator = fn.parent;
	return declarator?.type === 'VariableDeclarator' && declarator.id.type === 'Identifier'
		? declarator.id.name
		: undefined;
};

/**
 * Whether a type member belongs to component props: a `*Props` type, or the inline type of a component's parameter.
 * Context values, table meta and hook/util argument objects legitimately carry the form.
 */
const isPropsMember = (member: ESTree.TSPropertySignature) => {
	let node: ESTree.Node = member.parent;
	if (node.type === 'TSInterfaceBody') {
		const declaration = node.parent;
		return declaration.type === 'TSInterfaceDeclaration' && declaration.id.name.endsWith('Props');
	}
	while (
		node.type === 'TSTypeLiteral' ||
		node.type === 'TSIntersectionType' ||
		node.type === 'TSUnionType' ||
		node.type === 'TSParenthesizedType'
	) {
		node = node.parent;
	}
	if (node.type === 'TSTypeAliasDeclaration') return node.id.name.endsWith('Props');
	if (node.type !== 'TSTypeAnnotation') return false;
	const param = node.parent;
	const fn = param.parent;
	return (
		fn !== null &&
		(fn.type === 'ArrowFunctionExpression' ||
			fn.type === 'FunctionExpression' ||
			fn.type === 'FunctionDeclaration') &&
		fn.params[0] === param &&
		isComponentName(functionName(fn))
	);
};

const elementName = (name: ESTree.JSXElementName) => {
	if (name.type === 'JSXIdentifier') return name.name;
	if (name.type === 'JSXMemberExpression') return name.property.name;
	return name.name.name;
};

/** A form passed as a prop re-renders every child on each change; FormProvider + useFormContext/useWatch subscribe per field. */
export const noFormPropRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Disallow passing a react-hook-form instance as a prop.' },
		messages: {
			formProp:
				'Do not pass the form as a prop. Wrap the tree in `<FormProvider {...form}>` and read it in the child with `useFormContext` / `useWatch`.'
		}
	},
	create(context) {
		const file = normalizePath(context.filename);
		if (isTestFile(file)) return {};
		// Hooks and plain .ts helpers take the form from the component that owns useForm, above any FormProvider.
		const declaresProps = /(\.tsx|types\.ts)$/.test(file) && !/\/use[A-Z][^/]*$/.test(file);

		return {
			TSPropertySignature(node) {
				const type = node.typeAnnotation?.typeAnnotation;
				if (declaresProps && type && isUseFormReturn(type) && isPropsMember(node)) {
					context.report({ node, messageId: 'formProp' });
				}
			},
			JSXAttribute(node) {
				if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'form') return;
				const value = node.value;
				// On buttons, and as a string, `form` is the HTML form-owner id.
				if (value?.type !== 'JSXExpressionContainer') return;
				const expression = value.expression;
				if (expression.type === 'Literal' || expression.type === 'TemplateLiteral') return;
				const opening = node.parent;
				if (opening.type !== 'JSXOpeningElement') return;
				const name = elementName(opening.name);
				if (!isComponentName(name) || name === 'FormProvider' || name.endsWith('Button')) return;
				context.report({ node, messageId: 'formProp' });
			}
		};
	}
});
