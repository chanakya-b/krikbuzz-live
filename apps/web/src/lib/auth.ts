import type { AuthResponse, UserDto } from '@krikbuzz/shared';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface AuthState {
  token: string | null;
  user: UserDto | null;
  /** False until saved credentials are read, so signed-in users never see a signed-out flash. */
  ready: boolean;
  login: (r: AuthResponse) => void;
  logout: () => void;
}
export const useAuth = create<AuthState>()(
  persist(
    (set) => ({
      token: null, user: null, ready: false,
      login: ({ token, user }) => set({ token, user }),
      logout: () => set({ token: null, user: null }),
    }),
    {
      name: 'kb-auth', skipHydration: true,
      partialize: ({ token, user }) => ({ token, user }),
      onRehydrateStorage: () => () => useAuth.setState({ ready: true }),
    },
  ),
);
