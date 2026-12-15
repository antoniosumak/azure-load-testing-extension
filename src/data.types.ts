export interface TConfig {
	appInsights?: Array<TAppInsightsLink>; // per environment; runs in other environments show no link
	definitionId?: number;
	environments?: Array<string>; // values of the pipeline's env parameter
	screens?: Array<string>; // tests/<name>.k6.ts names Start run offers; unset offers all
	workflows?: Array<string>; // tests/workflows/<name>.k6.ts names Start run offers; unset offers all
}

export interface TPipelineEnvironments {
	branch: string;
	environments: Array<string>;
	fileUrl: string;
	pipelineUrl: string;
	readError?: number;
	yamlFilename: string;
}

// An Application Insights page for one environment, as pasted from the portal.
export interface TAppInsightsLink {
	env: string;
	url: string;
}
