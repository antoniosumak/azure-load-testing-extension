/** Forward-slash path, so rules match the same on Windows and CI. */
export const normalizePath = (filename: string) => filename.replaceAll('\\', '/');

export const isTestFile = (filename: string) =>
	/(\/__tests__\/)|(\.(test|spec)\.tsx?$)/.test(normalizePath(filename));
