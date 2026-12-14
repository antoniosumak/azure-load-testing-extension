# Load tests (k6) for Azure DevOps

An Azure DevOps extension that runs k6 load tests from the UI and shows each run's p95 per endpoint
against a baseline, with trends over time. What it does and how to set up a pipeline for it:
[overview.md](overview.md). Marketplace:
[Antonioumak.k6-load-tests](https://marketplace.visualstudio.com/items?itemName=Antonioumak.k6-load-tests).

## Develop

```sh
npm install
npm test            # node:test, fixtures in test/fixtures
npm run typecheck
npm run lint        # oxlint --type-aware with the rules in tools/oxlint
npm run format      # oxfmt
npm run package     # builds dist/ and writes out/*.vsix
```

- `src/data.ts` is the only module that calls Azure DevOps (REST with the user's token, and the
  Extension Data Service for the run index, baselines and config).
- `src/ado/map.ts` turns k6 `summary.json` files from the `loadtest-results-*` artifact into
  results.
- `shared/contract.ts` holds the result shape, the regression rules and the heavy-run caps.
- `src/tab` is the Load test tab on a pipeline run; `src/hub` is the Load tests hub under Pipelines.
