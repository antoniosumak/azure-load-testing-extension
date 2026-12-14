# Load tests (k6)

Run k6 load tests from Azure DevOps, see each run against its baseline, and follow trends over time.

## What you get

- **Load test tab** on every pipeline run: p95 per endpoint as a bar, with the baseline drawn as a
  tick. Regressed and failing endpoints stand out; healthy rows stay quiet.
- **Load tests hub** under Pipelines:
  - **Runs**: every run with its environment, scope, account, profile, slowest endpoint, p95, fail
    rate and result.
  - **Trends**: endpoint p95, screen p95, fail rate and requests per run.
  - **Baselines**: one baseline per environment, scope, profile and account. Set one from any run;
    history is kept.
  - **Start run**: queue the load-test pipeline with an environment, scope, profile, accounts, rate
    and VUs. Heavy runs need an explicit confirmation.

## How it works

The extension reads the k6 `summary.json` files your pipeline publishes as an artifact named
`loadtest-results-<attempt>` (one folder per test: `<test>.<profile>.<runId>/summary.json`,
optionally with `report.html`). Per-endpoint metrics come from k6 `http_req_duration{name:...}` and
`http_req_failed{name:...}`.

A small run index and the baselines are stored in the extension's data storage in your organization.
No other infrastructure.

A run regresses when an endpoint's p95 is more than 25% above its baseline, or its fail rate rises
by more than 1 point.

## Setup

1. Publish k6 results from your pipeline as described above. The pipeline takes the parameters
   `env`, `scope`, `target`, `profile`, `accounts`, `rate`, `vus` and `heavyConfirmed`.
2. Keep the k6 tests next to the pipeline YAML: screens as `tests/<name>.k6.ts`, workflows as
   `tests/workflows/<name>.k6.ts`. Start run lists them from the pipeline's default branch.
3. Open **Pipelines > Load tests**, pick the load-test pipeline and check the environments Start run
   offers. The hub lists the `values:` of the pipeline YAML's `env` parameter. **Settings** in the
   hub header changes the pipeline later and picks which environments, screens and workflows Start
   run offers.
