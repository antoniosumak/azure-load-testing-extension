# Load tests (k6)

Run k6 load tests from Azure DevOps, see each run against its baseline, and follow trends over time.

## What you get

- **Load test tab** on every pipeline run: p95 per endpoint as a bar, with the baseline drawn as a
  tick. Regressed and failing endpoints stand out; healthy rows stay quiet.
- **Metrics tab** on the run, next to Endpoints: response time (p50-p90 band and p95), throughput,
  failed requests, VUs and the k6 agent's CPU over time, then CPU, memory and DTU of your Azure
  resources on the same time axis. Hover any chart and every chart shows its value at that moment,
  so you can see which resource was saturated when latency broke. A resource at 90% or more is
  saturated and the run banner names it; a saturated agent means the latency numbers may be the
  agent's.
- **Alerts tab** on the run: every tracked metric (response time percentiles, failed requests,
  throughput, server percent metrics) against its threshold, the ones that need attention first.
  Setting a baseline sets every threshold: 25% past the level the baseline run held (1 point for
  failed requests, and never above 90% for a server metric). Without a baseline they come from the
  test's own k6 thresholds and defaults. The chart shades each breach and marks on the time axis
  which ones lasted long enough to fire (30 s of k6 timeline, 2 minutes of server metrics) and which
  were brief spikes. Drag the threshold or edit how long a breach must last to see what other values
  would have caught; nothing is stored, and Reset goes back to the baseline. Alert thresholds never
  change the run's result.
- **Load tests hub** under Pipelines:
  - **Runs**: every run with its environment, scope, account, profile, slowest endpoint, p95, fail
    rate and result.
  - **Trends**: endpoint p95, screen p95, fail rate and requests per run.
  - **Alerts**: the same view for one load test over its last 20 runs, endpoint by endpoint. The
    threshold is 25% above the baseline's p95, and it fires when 2 runs in a row are over it. Set or
    replace the baseline right there.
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

## Timeline

Optional. For the client charts of the Metrics tab, let k6 also write its samples and keep only the
four metrics the tab reads, gzipped, next to `summary.json`:

```bash
k6 run --out csv="$DIR/timeline.csv" ...
grep -E '^(metric_name|http_req_duration|http_req_failed|vus),' "$DIR/timeline.csv" | gzip > "$DIR/timeline.csv.gz"
rm "$DIR/timeline.csv"
```

`$DIR` is the test's `<test>.<profile>.<runId>` folder. Runs without it still show their server
charts.

## Server metrics

Optional. Two steps in the load-test job put the files the run view reads into the results artifact,
in a `server/` folder next to the test folders. `$RESULTS` below is the folder you publish as
`loadtest-results-<attempt>`.

1. Before k6 runs, sample the agent's CPU every 5 s (Linux agents):

   ```yaml
   - bash: |
       mkdir -p "$RESULTS/server"
       nohup bash -c 'p=($(head -1 /proc/stat)); while sleep 5; do c=($(head -1 /proc/stat)); t=0
         for i in 1 2 3 4 5 6 7 8; do t=$((t + c[i] - p[i])); done; idle=$((c[4] + c[5] - p[4] - p[5]))
         echo "$(date +%s) $((t ? 100 * (t - idle) / t : 0))"; p=("${c[@]}"); done' \
         > "$RESULTS/server/agent-cpu.tsv" 2>/dev/null &
       echo "##vso[task.setvariable variable=loadStart]$(date -u +%FT%TZ)"
     displayName: Start agent CPU sampler
   ```

2. After k6, pull 1-minute averages from Azure Monitor with a service connection that has
   **Monitoring Reader** on the resources. List each resource ID with its percent metrics per
   environment, for example `CpuPercentage,MemoryPercentage` for an App Service plan,
   `dtu_consumption_percent` for Azure SQL, `NormalizedRUConsumption` for Cosmos DB and
   `node_cpu_usage_percentage` for AKS:

   ```yaml
   variables:
     - name: serverResources
       ${{ if eq(parameters.env, 'uat') }}:
         value: >-
           /subscriptions/<sub>/resourceGroups/<rg>/providers/Microsoft.Web/serverfarms/<plan>=CpuPercentage,MemoryPercentage
           /subscriptions/<sub>/resourceGroups/<rg>/providers/Microsoft.Sql/servers/<server>/databases/<db>=dtu_consumption_percent

   - task: AzureCLI@2
     displayName: Pull server metrics
     condition: always()
     inputs:
       azureSubscription: <service connection>
       scriptType: bash
       scriptLocation: inlineScript
       inlineScript: |
         pkill -f /proc/stat || true
         i=0
         for entry in $(serverResources); do
           i=$((i + 1)); metrics="${entry#*=}"
           az monitor metrics list --resource "${entry%%=*}" --metrics ${metrics//,/ } \
             --start-time "$(loadStart)" --end-time "$(date -u +%FT%TZ)" --interval PT1M \
             --aggregation Average -o json > "$RESULTS/server/$i.json" \
             || echo "##vso[task.logissue type=warning]No metrics for ${entry%%=*}"
         done
   ```

Each run shows the points inside its own start and duration. Only percent metrics are shown. A run
without a `server/` folder shows how to set this up.
