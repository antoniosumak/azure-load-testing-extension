import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { init, notifyLoadSucceeded } from 'azure-devops-extension-sdk';
import { createRoot } from 'react-dom/client';

import { TabApp } from './TabApp.tsx';

// Errors show at once with a Retry button, and the page refetches only when the code asks it to.
const queryClient = new QueryClient({
	defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } }
});

await init({ applyTheme: true, loaded: false });
createRoot(document.getElementById('root')!).render(
	<QueryClientProvider client={queryClient}>
		<TabApp />
	</QueryClientProvider>
);
await notifyLoadSucceeded();
