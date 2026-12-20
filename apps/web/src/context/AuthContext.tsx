import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from '../api/client';
import { User } from '../types';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  loginWithSession: (accessToken: string, refreshToken: string, user: User) => void;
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
    const token = localStorage.getItem('rp_access_token');
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const res = await api.get('/auth/me');
      setUser(res.data.data);
    } catch {
      localStorage.removeItem('rp_access_token');
      localStorage.removeItem('rp_refresh_token');
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const loginWithSession = (accessToken: string, refreshToken: string, nextUser: User) => {
    localStorage.setItem('rp_access_token', accessToken);
    localStorage.setItem('rp_refresh_token', refreshToken);
    setUser(nextUser);
  };

  const logout = async () => {
    const refreshToken = localStorage.getItem('rp_refresh_token');
    try {
      if (refreshToken) await api.post('/auth/logout', { refreshToken });
    } catch {
      // ignore logout error
    }
    localStorage.removeItem('rp_access_token');
    localStorage.removeItem('rp_refresh_token');
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, loginWithSession, refreshUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
