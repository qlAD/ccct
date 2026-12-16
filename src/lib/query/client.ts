import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

export const queryKeys = {
  catalog: ['catalog'] as const,
  bootstrap: ['bootstrap'] as const,
  history: ['history'] as const,
  desktopInfo: ['desktop-info'] as const,
  mcp: (scope: string) => ['mcp', scope] as const,
  keybindings: ['keybindings'] as const,
  effective: (scope: string | null, draftKey: string) => ['effective', scope, draftKey] as const,
  preview: (scope: string, profileId: string | null, draftKey: string) => ['preview', scope, profileId, draftKey] as const,
};
