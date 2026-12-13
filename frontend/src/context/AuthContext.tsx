import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { User, AuthStatusResponse } from '@/types';
import { apiService } from '@/lib/api-services';
import { ApiError, getStoredAuthToken, setStoredAuthToken } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { queryClient } from '@/lib/query-client';

interface AuthContextType {
  user: User | null;
  token: string | null;
  authStatus: AuthStatusResponse | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  error: string | null;
  loginWithGoogle: (idToken: string) => Promise<void>;
  devLogin: (email?: string, name?: string) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(() => getStoredAuthToken());
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Synchronize initial session and backend auth status
  useEffect(() => {
    let isMounted = true;

    async function initializeAuth() {
      try {
        const status = await apiService.getAuthStatus();
        if (!isMounted) return;
        setAuthStatus(status);

        if (!status.auth_enabled) {
          // Auth gateway is disabled in backend config: authenticate automatically with dev user
          try {
            const devMe = await apiService.getMe();
            if (isMounted) setUser(devMe);
          } catch {
            if (isMounted) {
              setUser({
                user_id: 'dev-user',
                email: 'organizer@recruitment.local',
                full_name: 'Lead Organizer (Auth Disabled)',
                role: 'user',
                is_active: true,
                created_at: new Date().toISOString(),
              });
            }
          }
        } else {
          // Auth is enabled: check if we have a valid stored token
          const existingToken = getStoredAuthToken();
          if (existingToken) {
            try {
              const currentUser = await apiService.getMe();
              if (isMounted) setUser(currentUser);
            } catch (err) {
              // The API client handles expired sessions. Keep credentials on transient failures.
              if (!(err instanceof ApiError && err.status === 401)) throw err;
            }
          }
        }
      } catch (err: any) {
        console.error('Failed to initialize auth status:', err);
        if (isMounted) {
          setAuthStatus(null);
          setError(err?.message || 'Failed to connect to authentication service');
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    initializeAuth();

    // Listen for 401 unauthorized events dispatched by api-client
    const handleUnauthorized = () => {
      queryClient.clear();
      setStoredAuthToken(null);
      setToken(null);
      setUser(null);
    };

    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => {
      isMounted = false;
      window.removeEventListener('auth:unauthorized', handleUnauthorized);
    };
  }, []);

  // Ensure query cache is completely purged whenever user_id changes
  useEffect(() => {
    queryClient.clear();
  }, [user?.user_id]);

  const loginWithGoogle = useCallback(async (idToken: string) => {
    setError(null);
    try {
      queryClient.clear();
      const resp = await apiService.loginWithGoogle(idToken);
      queryClient.clear();
      setStoredAuthToken(resp.access_token);
      setToken(resp.access_token);
      setUser(resp.user);
    } catch (err: any) {
      const msg = err?.message || 'Google authentication failed';
      setError(msg);
      throw err;
    }
  }, []);

  const devLogin = useCallback(async (email?: string, name?: string) => {
    setError(null);
    try {
      queryClient.clear();
      const resp = await apiService.devLogin(email, name);
      queryClient.clear();
      setStoredAuthToken(resp.access_token);
      setToken(resp.access_token);
      setUser(resp.user);
    } catch (err: any) {
      const msg = err?.message || 'Developer login failed';
      setError(msg);
      throw err;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiService.logout();
    } catch (err) {
      console.warn('Backend logout encountered non-fatal error:', err);
    } finally {
      queryClient.clear();
      setStoredAuthToken(null);
      setToken(null);
      setUser(null);
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const isAuthenticated = authStatus?.auth_enabled === false || !!user;

  if (!isLoading && typeof authStatus?.auth_enabled !== 'boolean') {
    return (
      <main className="grid min-h-screen place-items-center bg-background p-6">
        <section className="w-full max-w-sm rounded-xl border bg-card p-6 text-center shadow-sm">
          <h1 role="alert" className="text-lg font-semibold">We couldn’t verify your session</h1>
          <p className="my-4 text-sm text-muted-foreground">
            Check your connection and try again. If the service is starting up, it may take a minute.
          </p>
          <Button onClick={() => window.location.reload()}>Try again</Button>
        </section>
      </main>
    );
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        authStatus,
        isLoading,
        isAuthenticated,
        error,
        loginWithGoogle,
        devLogin,
        logout,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
