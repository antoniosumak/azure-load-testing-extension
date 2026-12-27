// The only module that talks to Azure DevOps. UI code imports from here, never from the SDK's REST directly.
import {
	getAccessToken,
	getConfiguration,
	getExtensionContext,
	getHost,
	getService,
	getUser,
	getWebContext,
	ready
} from 'azure-devops-extension-sdk';

import {
	ALERT_LIMITS_COLLECTION,
	ARTIFACT_PREFIX,
	BASELINES_COLLECTION,
	checkRun,
	CONFIG_COLLECTION,
	NOTES_COLLECTION,
	resultKey,
	RUNS_COLLECTION
} from '../shared/contract.ts';
import type {
	TAlertLimits,
	TAlertOverride,
	TBaseline,
	TLoadTestResult,
	TRunIndexEntry,
	TRunNote,
	TStartRunRequest
} from '../shared/contract.types.ts';
import {
	attempt,
	docId,
	envValues,
	isMissingDoc,
	newestFirst,
	pool,
	promote,
	reportLink,
	resultsFromZip,
	runParameters,
	testCatalog,
	toBuildInfo,
	toIndexEntries,
	withAlertOverride,
	yamlDir
} from './ado/map.ts';
import type {
	TAdoBuild,
	TBuildInfo,
	TDocError,
	TIndexInput,
	TTestCatalog
} from './ado/map.types.ts';
import type { TConfig, TPipelineEnvironments } from './data.types.ts';

// ponytail: hand-written shapes of the few services used, as in azure-guided-pr, instead of azure-devops-extension-api.
interface TNav {
	getHash(): Promise<string>;
	getQueryParams(): Promise<Record<string, string>>;
	navigate(url: string): void;
	replaceHash(hash: string): void;
}
interface TDataManager {
	createDocument<T>(collection: string, doc: T): Promise<T>;
	getDocument<T>(collection: string, id: string): Promise<T>;
	getDocuments<T>(collection: string): Promise<Array<T>>;
	setDocument<T>(collection: string, doc: T): Promise<T>;
}
interface TDataService {
	getExtensionDataManager(extensionId: string, token: string): Promise<TDataManager>;
}
type TDoc<T> = T & { __etag?: number };
// The build results tab's contribution configuration.
interface TTabConfig {
	build?: { id?: number };
	buildId?: number | string;
	onBuildChanged?: (handler: (build: { id: number }) => void) => void;
}
interface TRunPipelineBody {
	templateParameters: ReturnType<typeof runParameters>;
}

const enc = encodeURIComponent;

class HttpError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

// REST call with the user's token: a path under the organization, or an absolute URL the API handed back.
async function request(pathOrUrl: string, body?: TRunPipelineBody): Promise<Response> {
	await ready();
	const headers = new Headers({ Authorization: `Bearer ${await getAccessToken()}` });
	if (body !== undefined) {
		headers.set('Content-Type', 'application/json');
	}
	const url = pathOrUrl.startsWith('https://')
		? pathOrUrl
		: `https://dev.azure.com/${getHost().name}/${pathOrUrl}`;
	const res = await fetch(url, {
		body: body === undefined ? undefined : JSON.stringify(body),
		headers,
		method: body === undefined ? 'GET' : 'POST'
	});
	if (!res.ok) {
		throw new HttpError(
			res.status,
			`${res.status} ${pathOrUrl}${res.status < 500 ? `: ${(await res.text()).slice(0, 200)}` : ''}`
		);
	}
	return res;
}
async function api<T>(pathOrUrl: string, body?: TRunPipelineBody): Promise<T> {
	const res = await request(pathOrUrl, body);
	// SAFETY: every caller names the documented response shape of the ADO REST endpoint it calls.
	return res.json() as Promise<T>;
}
async function unless404<T>(pending: Promise<T>): Promise<T | undefined> {
	try {
		return await pending;
	} catch (error) {
		if (error instanceof HttpError && error.status === 404) {
			return undefined;
		}
		throw error;
	}
}

const project = async () => {
	await ready();
	return enc(getWebContext().project.name);
};
const nav = () => getService<TNav>('ms.vss-features.host-navigation-service');

const dataManager = async () => {
	const svc = await getService<TDataService>('ms.vss-features.extension-data-service');
	return svc.getExtensionDataManager(getExtensionContext().id, await getAccessToken());
};
// Run and baseline ids contain the scope's ":", which ADO's request validation may reject in a URL path, so they are read by listing the collection.
async function allDocs<T>(collection: string): Promise<Array<TDoc<T>>> {
	const data = await dataManager();
	try {
		return await data.getDocuments<TDoc<T>>(collection);
	} catch (error) {
		// SAFETY: Object() boxes any rejection value, and TDocError's fields are all optional and only compared.
		if (isMissingDoc(Object(error) as TDocError)) {
			return [];
		}
		throw error;
	}
}

export async function currentBuildId(): Promise<number> {
	await ready();
	// SAFETY: ADO hands the build results tab this configuration; every field is optional and checked before use.
	const cfg = getConfiguration() as TTabConfig;
	const fromConfig = Number(cfg.buildId ?? cfg.build?.id);
	if (fromConfig) {
		return fromConfig;
	}
	const fromQuery = Number((await (await nav()).getQueryParams()).buildId);
	if (fromQuery) {
		return fromQuery;
	}
	const { onBuildChanged } = cfg;
	if (onBuildChanged) {
		return new Promise(resolve => onBuildChanged(b => resolve(b.id)));
	}
	throw new Error('Could not tell which pipeline run this tab is showing.');
}

export const getBuild = async (buildId: number): Promise<TBuildInfo> =>
	toBuildInfo(
		await api<TAdoBuild>(`${await project()}/_apis/build/builds/${buildId}?api-version=7.1`)
	);

// The build's newest loadtest-results-<jobAttempt> pipeline artifact.
async function resultsArtifact(buildId: number) {
	const listing = await unless404(
		api<{ value: Array<{ name: string; resource: { downloadUrl: string } }> }>(
			`${await project()}/_apis/build/builds/${buildId}/artifacts?api-version=7.1`
		)
	);
	return (listing?.value ?? [])
		.filter(a => a.name.startsWith(ARTIFACT_PREFIX))
		.sort((a, b) => attempt(b.name) - attempt(a.name))[0];
}

// Every result in the build's results artifact (one per scope/profile/account/env). Empty when the build has none or retention deleted it.
// ponytail: downloads the whole artifact zip, report.html files included, to read the summaries.
export async function loadResults(buildId: number): Promise<Array<TLoadTestResult>> {
	const artifact = await resultsArtifact(buildId);
	if (!artifact) {
		return [];
	}
	const url = new URL(artifact.resource.downloadUrl);
	url.searchParams.set('format', 'zip');
	const zip = await unless404(request(url.toString()).then(res => res.arrayBuffer()));
	return zip ? resultsFromZip(new Uint8Array(zip)) : [];
}

// Link that downloads one result's k6 report.html (its meta.reports[0]) from the build's newest results artifact;
// null for smoke runs or when gone (null, not undefined, because it is query data).
export async function reportUrl(
	buildId: number,
	report: string | undefined
): Promise<string | null> {
	if (!report) {
		return null;
	}
	const artifact = await resultsArtifact(buildId);
	return artifact ? reportLink(artifact.resource.downloadUrl, `/${report}`) : null;
}

// Keyed by resultKey, not id: docId shortens keys over 50 chars.
const baselineMap = async () => new Map((await listBaselines()).map(b => [resultKey(b), b]));

async function writeIndex(input: TIndexInput) {
	const entries = toIndexEntries(input);
	const data = await dataManager();
	await Promise.all(
		entries.map(e => data.setDocument<TDoc<TRunIndexEntry>>(RUNS_COLLECTION, { ...e, __etag: -1 }))
	);
	return entries;
}

// Runs index (hub). Back-fills entries for recent builds of the configured pipeline that are not indexed yet.
// ponytail: a completed build without results is looked up again on every call (an artifact list, or a zip download when the
// artifact holds no summaries), at most 50 builds.
export async function listRuns(): Promise<Array<TRunIndexEntry>> {
	const [entries, { definitionId }] = await Promise.all([
		allDocs<TRunIndexEntry>(RUNS_COLLECTION),
		getConfig()
	]);
	if (definitionId) {
		const { value } = await api<{ value: Array<TAdoBuild> }>(
			`${await project()}/_apis/build/builds?definitions=${definitionId}&$top=50&queryOrder=queueTimeDescending&api-version=7.1`
		);
		const indexed = new Set(entries.map(e => e.buildId));
		const missing = value.filter(b => b.status === 'completed' && !indexed.has(b.id));
		if (missing.length) {
			const baselines = await baselineMap();
			const fresh = await pool({
				fn: async b => {
					const results = await loadResults(b.id);
					try {
						return await writeIndex({ baselines, build: toBuildInfo(b), results });
					} catch (error) {
						reportError(new Error(`Indexing build ${b.id} failed`, { cause: error }));
						return [];
					}
				},
				items: missing,
				limit: 4
			});
			entries.push(...fresh.flat());
		}
	}
	return entries.map(({ __etag, ...e }) => e).sort(newestFirst);
}

// Writes/refreshes the index entries for one build's results (called whenever a run is viewed).
export const indexBuild = async (
	build: TBuildInfo,
	results: Array<TLoadTestResult>
): Promise<void> => {
	if (results.length) {
		await writeIndex({ baselines: await baselineMap(), build, results });
	}
};

export const listBaselines = async (): Promise<Array<TBaseline>> =>
	(await allDocs<TBaseline>(BASELINES_COLLECTION)).map(({ __etag, ...b }) => b);

// Makes this result the baseline for its scope/profile/account/env; the old one moves into history.
// Rereads before writing and retries once when someone else saved in between (etag mismatch).
export async function setBaseline(build: TBuildInfo, r: TLoadTestResult): Promise<TBaseline> {
	const write = async () => {
		const data = await dataManager();
		const existing = (await allDocs<TBaseline>(BASELINES_COLLECTION)).find(
			b => resultKey(b) === resultKey(r.meta)
		);
		const next = promote({
			build,
			existing,
			result: r,
			setAt: new Date().toISOString(),
			setBy: currentUser()
		});
		if (existing) {
			await data.setDocument<TDoc<TBaseline>>(BASELINES_COLLECTION, {
				...next,
				__etag: existing.__etag
			});
		} else {
			await data.createDocument(BASELINES_COLLECTION, next);
		}
		return next;
	};
	return write().catch(() => write());
}

// Notes live in their own collection: the runs index is rewritten whenever a run is viewed.
export const listNotes = async (): Promise<Array<TRunNote>> =>
	(await allDocs<TRunNote>(NOTES_COLLECTION)).map(({ __etag, ...n }) => n);

// Last write wins: a note is one person's line, not a document people edit together. An empty text clears it.
export async function setNote(buildId: number, text: string): Promise<TRunNote> {
	const note = {
		id: String(buildId),
		setAt: new Date().toISOString(),
		setBy: currentUser(),
		text: text.trim()
	};
	await (
		await dataManager()
	).setDocument<TDoc<TRunNote>>(NOTES_COLLECTION, { ...note, __etag: -1 });
	return note;
}

export const listAlertLimits = async (): Promise<Array<TAlertLimits>> =>
	(await allDocs<TAlertLimits>(ALERT_LIMITS_COLLECTION)).map(({ __etag, ...l }) => l);

// Saves one rule's threshold and window, or drops them when `override` is undefined so its defaults apply again.
// Rereads before writing and retries once, so two people saving different thresholds keep both.
export async function setAlertLimit({
	key,
	override,
	ruleId
}: {
	key: string;
	override: TAlertOverride | undefined;
	ruleId: string;
}): Promise<void> {
	const write = async () => {
		const data = await dataManager();
		const existing = (await allDocs<TAlertLimits>(ALERT_LIMITS_COLLECTION)).find(
			l => l.key === key
		);
		const next = withAlertOverride(existing ?? { id: docId(key), key, limits: {} }, {
			override,
			ruleId
		});
		if (existing) {
			await data.setDocument<TDoc<TAlertLimits>>(ALERT_LIMITS_COLLECTION, next);
		} else {
			await data.createDocument(ALERT_LIMITS_COLLECTION, next);
		}
	};
	return write().catch(() => write());
}

export async function getConfig(): Promise<TConfig> {
	const data = await dataManager();
	try {
		const doc = await data.getDocument<TDoc<TConfig & { id: string }>>(CONFIG_COLLECTION, 'config');
		const { __etag, id: _id, ...config } = doc;
		return config;
	} catch (error) {
		// SAFETY: Object() boxes any rejection value, and TDocError's fields are all optional and only compared.
		if (isMissingDoc(Object(error) as TDocError)) {
			return {};
		}
		throw error;
	}
}
export async function setConfig(c: TConfig): Promise<void> {
	await (await dataManager()).setDocument(CONFIG_COLLECTION, { ...c, __etag: -1, id: 'config' });
}

export async function listPipelines(): Promise<Array<{ id: number; name: string }>> {
	const { value } = await api<{ value: Array<{ id: number; name: string }> }>(
		`${await project()}/_apis/pipelines?$top=1000&api-version=7.1`
	);
	return value.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

// The pipeline's YAML file and the default branch it is read from.
async function pipelineSource(definitionId: number) {
	const p = await project();
	const def = await api<{
		_links: { web: { href: string } };
		process: { yamlFilename?: string };
		repository: { defaultBranch?: string; id: string; url: string };
	}>(`${p}/_apis/build/definitions/${definitionId}?api-version=7.1`);
	const branch = (def.repository.defaultBranch ?? 'refs/heads/main').replace(/^refs\/heads\//, '');
	const yamlFilename = def.process.yamlFilename ?? '';
	return {
		at: `versionDescriptor.versionType=branch&versionDescriptor.version=${enc(branch)}&api-version=7.1`,
		branch,
		fileUrl: `${def.repository.url}?path=${enc(`/${yamlFilename.replace(/^\/+/, '')}`)}&version=GB${enc(branch)}`,
		pipelineUrl: def._links.web.href,
		repo: `${p}/_apis/git/repositories/${def.repository.id}`,
		yamlFilename
	};
}

// The k6 tests on the pipeline's default branch, next to its YAML (<dir>/tests/**/*.k6.ts).
export async function listTests(definitionId: number): Promise<TTestCatalog> {
	const { at, repo, yamlFilename } = await pipelineSource(definitionId);
	const testsDir = `${yamlDir(yamlFilename)}/tests`;
	const items = await unless404(
		api<{ value: Array<{ isFolder?: boolean; path: string }> }>(
			`${repo}/items?scopePath=${enc(testsDir)}&recursionLevel=Full&${at}`
		)
	);
	return testCatalog(
		testsDir,
		(items?.value ?? []).filter(i => !i.isFolder).map(i => i.path)
	);
}

// The values of the pipeline's env parameter, as listed in its YAML on the default branch, and where they come from.
// readError is the HTTP status when the YAML file itself could not be read.
export async function listEnvironments(definitionId: number): Promise<TPipelineEnvironments> {
	const { at, branch, fileUrl, pipelineUrl, repo, yamlFilename } =
		await pipelineSource(definitionId);
	const source = { branch, fileUrl, pipelineUrl, yamlFilename };
	try {
		const file = await api<{ content?: string }>(
			`${repo}/items?path=${enc(yamlFilename)}&includeContent=true&$format=json&${at}`
		);
		return { ...source, environments: envValues(file.content ?? '') };
	} catch (error) {
		if (error instanceof HttpError) {
			return { ...source, environments: [], readError: error.status };
		}
		throw error;
	}
}

// Queues the configured pipeline on its default branch with the request as template parameters. The pipeline tags confirmed heavy runs itself.
export async function queueRun(r: TStartRunRequest): Promise<TBuildInfo> {
	const { error, heavy } = checkRun(r);
	if (error) {
		throw new Error(error);
	}
	const { definitionId } = await getConfig();
	if (!definitionId) {
		throw new Error(
			'No load-test pipeline is set up yet. Pick the pipeline in the Load tests hub first.'
		);
	}
	const p = await project();
	const run = await api<{ id: number }>(
		`${p}/_apis/pipelines/${definitionId}/runs?api-version=7.1`,
		{
			templateParameters: runParameters({ heavy, request: r })
		}
	);
	return getBuild(run.id);
}

const BUILD_NAMESPACE = '33344d9c-fc72-4d6f-aba5-fa317101a7e9';
const QUEUE_BUILDS = 128;
// Whether the signed-in user has Queue builds on the configured pipeline; Start run is disabled without it.
export async function canQueue(): Promise<boolean> {
	const { definitionId } = await getConfig();
	if (!definitionId) {
		return false;
	}
	await ready();
	const token = `${getWebContext().project.id}/${definitionId}`;
	const { value } = await api<{ value: Array<boolean> }>(
		`_apis/permissions/${BUILD_NAMESPACE}/${QUEUE_BUILDS}?tokens=${enc(token)}&alwaysAllowAdministrators=false&api-version=7.1`
	);
	return value[0] === true;
}

export const currentUser = (): string => getUser().displayName;

// Navigates the top frame. hubRunUrl links to the run detail inside the Load tests hub.
export const navigate = async (url: string): Promise<void> => (await nav()).navigate(url);
export async function hubRunUrl(buildId: number): Promise<string> {
	const p = await project();
	const { extensionId, publisherId } = getExtensionContext();
	return `https://dev.azure.com/${getHost().name}/${p}/_apps/hub/${publisherId}.${extensionId}.load-tests-hub#run=${buildId}`;
}
// Hub routing lives in the top page's hash (e.g. "run=1234&key=<resultKey>", "pivot=trends") so links can be shared.
export const readRoute = async (): Promise<string> => (await nav()).getHash();
export const writeRoute = async (hash: string): Promise<void> => (await nav()).replaceHash(hash);
