import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api, getCsrfToken } from '../api/client';
import { User } from '../types';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  loginWithSession: (user: User) => void;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  loginWithSession: () => {},
  refreshUser: async () => {},
  logout: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const res = await api.get('/auth/me', { _skipRefresh: true } as any);
      setUser(res.data.data);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshUser();
    const onExpired = () => setUser(null);
    window.addEventListener('rp:session-expired', onExpired);
    return () => window.removeEventListener('rp:session-expired', onExpired);
  }, [refreshUser]);

  // Tokens live in HttpOnly cookies; only the CSRF double-submit cookie is readable by JS.
  const loginWithSession = (nextUser: User) => {
    setUser(nextUser);
  };

  const logout = async () => {
    try {
      if (getCsrfToken()) await api.post('/auth/logout', {});
    } catch {
      // ignore logout error
    }
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, loginWithSession, refreshUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
