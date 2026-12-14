import { eslintCompatPlugin } from '@oxlint/plugins';
import pluginQuery from '@tanstack/eslint-plugin-query';

// oxlint 1.80 mis-parses a scoped jsPlugin specifier, so wrap the ESLint plugin under a
// plain name and load it by relative path, like the bic/anti-slop plugins.
export default eslintCompatPlugin({
	meta: { name: 'tanstack-query' },
	rules: pluginQuery.rules
});
