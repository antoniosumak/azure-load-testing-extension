import { eslintCompatPlugin } from '@oxlint/plugins';

import { maxParamsRule } from './rules/max-params.ts';
import { noArgsParamRule } from './rules/no-args-param.ts';
import { noAwaitCatchRule } from './rules/no-await-catch.ts';
import { noAwaitedReturnTypeRule } from './rules/no-awaited-return-type.ts';
import { noBooleanParamRule } from './rules/no-boolean-param.ts';
import { noCommentsRule } from './rules/no-comments.ts';
import { noCrossFeatureImportRule } from './rules/no-cross-feature-import.ts';
import { noDesignSystemOverridesRule } from './rules/no-design-system-overrides.ts';
import { noFormPropRule } from './rules/no-form-prop.ts';
import { noHandrolledTableRule } from './rules/no-handrolled-table.ts';
import { noInlineQueryKeyRule } from './rules/no-inline-query-key.ts';
import { noIsFetchingAsLoadingRule } from './rules/no-isfetching-as-loading.ts';
import { noMockedDataLayerRule } from './rules/no-mocked-data-layer.ts';
import { noQueryClientParamRule } from './rules/no-queryclient-param.ts';
import { noRawDateParsingRule } from './rules/no-raw-date-parsing.ts';
import { noSentinelFallbackRule } from './rules/no-sentinel-fallback.ts';
import { noTableMetaRule } from './rules/no-table-meta.ts';
import { noTautologicalTestRule } from './rules/no-tautological-test.ts';
import { noTautologyCommentRule } from './rules/no-tautology-comment.ts';
import { noTicketRefInCommentRule } from './rules/no-ticket-ref-in-comment.ts';
import { noToastInQueryFnRule } from './rules/no-toast-in-query-fn.ts';
import { noTypographicUnicodeRule } from './rules/no-typographic-unicode.ts';
import { noUnsafeNumberCoercionRule } from './rules/no-unsafe-number-coercion.ts';
import { noUseEffectRule } from './rules/no-use-effect.ts';
import { preferBozicPrimitiveRule } from './rules/prefer-bozic-primitive.ts';
import { preferCnRule } from './rules/prefer-cn.ts';
import { preferQuerySelectRule } from './rules/prefer-query-select.ts';
import { preferSortDataRule } from './rules/prefer-sort-data.ts';
import { preferUseWatchRule } from './rules/prefer-use-watch.ts';
import { requireColumnHelperRule } from './rules/require-column-helper.ts';
import { requireGetRowIdRule } from './rules/require-get-row-id.ts';
import { typePrefixRule } from './rules/type-prefix.ts';
import { typesInTypesFileRule } from './rules/types-in-types-file.ts';

/** BIC conventions that PR reviewers kept repeating (see .azuredevops/claude-review). */
const bicPlugin = eslintCompatPlugin({
	meta: { name: 'bic' },
	rules: {
		'no-await-catch': noAwaitCatchRule,
		'no-awaited-return-type': noAwaitedReturnTypeRule,
		'no-cross-feature-import': noCrossFeatureImportRule,
		'no-design-system-overrides': noDesignSystemOverridesRule,
		'no-handrolled-table': noHandrolledTableRule,
		'no-inline-query-key': noInlineQueryKeyRule,
		'no-mocked-data-layer': noMockedDataLayerRule,
		'no-raw-date-parsing': noRawDateParsingRule,
		'no-ticket-ref-in-comment': noTicketRefInCommentRule,
		'no-toast-in-query-fn': noToastInQueryFnRule,
		'prefer-cn': preferCnRule,
		'prefer-query-select': preferQuerySelectRule,
		'prefer-sort-data': preferSortDataRule,
		'prefer-use-watch': preferUseWatchRule,
		'require-column-helper': requireColumnHelperRule,
		'require-get-row-id': requireGetRowIdRule,
		'type-prefix': typePrefixRule,
		'types-in-types-file': typesInTypesFileRule,
		'no-sentinel-fallback': noSentinelFallbackRule,
		'no-unsafe-number-coercion': noUnsafeNumberCoercionRule,
		'prefer-bozic-primitive': preferBozicPrimitiveRule,
		'no-typographic-unicode': noTypographicUnicodeRule,
		'no-form-prop': noFormPropRule,
		'no-isfetching-as-loading': noIsFetchingAsLoadingRule,
		'no-queryclient-param': noQueryClientParamRule,
		'no-use-effect': noUseEffectRule,
		'max-params': maxParamsRule,
		'no-boolean-param': noBooleanParamRule,
		'no-comments': noCommentsRule,
		'no-tautological-test': noTautologicalTestRule,
		'no-tautology-comment': noTautologyCommentRule,
		'no-args-param': noArgsParamRule,
		'no-table-meta': noTableMetaRule
	}
});

export default bicPlugin;
