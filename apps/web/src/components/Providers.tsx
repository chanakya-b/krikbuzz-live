'use client';
import type { UserDto } from '@krikbuzz/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { API_URL, api, ApiError, isUnreachable } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: {
      queries: { staleTime: 10_000, retry: (n, e) => n < (isUnreachable(e) ? 6 : e instanceof ApiError && e.status < 500 ? 0 : 2) },
    },
  }));
  useEffect(() => {
    // Whatever page a visit starts on, a sleeping server begins waking up now.
    void fetch(`${API_URL}/api/health`).catch(() => {});
    void (async () => {
      await useAuth.persist.rehydrate();
      if (!useAuth.getState().token) return;
      // Picks up a changed role, and signs out if the token is no longer valid.
      await api<{ user: UserDto }>('/auth/me').then(({ user }) => useAuth.setState({ user })).catch(() => {});
    })();
  }, []);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
