export interface TConfig {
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
