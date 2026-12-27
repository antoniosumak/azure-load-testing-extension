export const generateConfigQueryKey = () => ['config'] as const;
export const generateRouteQueryKey = () => ['route'] as const;
export const generateCurrentBuildIdQueryKey = () => ['currentBuildId'] as const;
export const generatePipelinesQueryKey = () => ['pipelines'] as const;
export const generateEnvironmentsQueryKey = (definitionId: number | undefined) =>
	['environments', definitionId] as const;
export const generateTestsQueryKey = (definitionId: number | undefined) =>
	['tests', definitionId] as const;
export const generateCanQueueQueryKey = () => ['canQueue'] as const;
export const generateRunsQueryKey = () => ['runs'] as const;
export const generateBaselinesQueryKey = () => ['baselines'] as const;
export const generateRunQueryKey = (buildId: number) => ['run', buildId] as const;
export const generateResultsQueryKey = (buildId: number | undefined) =>
	['results', buildId] as const;
export const generateReportUrlQueryKey = (buildId: number, report: string | undefined) =>
	['reportUrl', buildId, report] as const;
export const generateNotesQueryKey = () => ['notes'] as const;
export const generateAlertLimitsQueryKey = () => ['alertLimits'] as const;
