import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { normalizePath } from '../paths.ts';

const isIntegrationTest = (filename: string) =>
	/integration[^/]*\.test\.tsx?$/i.test(normalizePath(filename));

const isDataLayer = (specifier: string) =>
	specifier === '@tanstack/react-query' || /(^@shared|\/shared)\/clients\//.test(specifier);

const isModuleMock = (callee: ESTree.Node) =>
	callee.type === 'MemberExpression' &&
	callee.object.type === 'Identifier' &&
	callee.object.name === 'vi' &&
	callee.property.type === 'Identifier' &&
	(callee.property.name === 'mock' || callee.property.name === 'doMock');

/** An integration test that mocks the generated clients or React Query asserts its own mocks back. */
export const noMockedDataLayerRule = defineRule({
	meta: {
		type: 'problem',
		docs: {
			description: 'Disallow mocking generated API clients or React Query in integration tests.'
		},
		messages: {
			mocked:
				'Integration tests run the real `{{specifier}}`. Serve the API with MSW (tests/test-utils/msw/server) and assert on the screen or the request body.'
		}
	},
	create(context) {
		if (!isIntegrationTest(context.filename)) return {};
		return {
			CallExpression(node) {
				if (!isModuleMock(node.callee)) return;
				const [arg] = node.arguments;
				// Typed form: `vi.mock(import('@shared/clients/foo'), ...)`.
				const specifier = arg?.type === 'ImportExpression' ? arg.source : arg;
				if (specifier?.type !== 'Literal' || typeof specifier.value !== 'string') return;
				if (isDataLayer(specifier.value)) {
					context.report({ node, messageId: 'mocked', data: { specifier: specifier.value } });
				}
			}
		};
	}
});
