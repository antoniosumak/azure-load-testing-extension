import { useQuery } from '@tanstack/react-query';

import { generateCurrentBuildIdQueryKey } from '../data.queryKeys.ts';
import { currentBuildId } from '../data.ts';
import { RunView } from '../ui/RunView.tsx';

export function TabApp() {
	const build = useQuery({ queryFn: currentBuildId, queryKey: generateCurrentBuildIdQueryKey() });
	if (build.isPending) {
		return null;
	}
	if (build.isError) {
		return (
			<p className="text-risk p-6">
				Couldn&apos;t tell which pipeline run this tab belongs to: {build.error.message}
			</p>
		);
	}
	return <RunView buildId={build.data} />;
}
