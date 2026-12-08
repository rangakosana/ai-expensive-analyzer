import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { authService, isAuthFailureError } from '../services/api.js';

const AuthContext = createContext(null);

const getStoredUser = () => {
  try {
    const raw = localStorage.getItem('user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const isTokenExpiredOrExpiring = (jwtToken, bufferSeconds = 30) => {
  if (!jwtToken || typeof jwtToken !== 'string') return true;
  try {
    const parts = jwtToken.split('.');
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64));
    if (typeof payload?.exp !== 'number') return true;
    return payload.exp * 1000 <= Date.now() + bufferSeconds * 1000;
  } catch {
    return true;
  }
};

export const AuthProvider = ({ children }) => {
  const [token, setToken] = useState(() => localStorage.getItem('token'));
  const [user, setUser] = useState(() => getStoredUser());
  const [loading, setLoading] = useState(true);
  const mountedRef = useRef(false);

  // Keep React auth state synced when Axios silently refreshes or expires a session
  useEffect(() => {
    const handleTokenRefreshed = (event) => {
      const { token: newToken, user: refreshedUser } = event.detail || {};
      if (newToken) {
        setToken(newToken);
      }
      if (refreshedUser) {
        setUser(refreshedUser);
      }
    };

    const handleSessionExpired = () => {
      setToken(null);
      setUser(null);
    };

    window.addEventListener('auth:token-refreshed', handleTokenRefreshed);
    window.addEventListener('auth:session-expired', handleSessionExpired);
    return () => {
      window.removeEventListener('auth:token-refreshed', handleTokenRefreshed);
      window.removeEventListener('auth:session-expired', handleSessionExpired);
    };
  }, []);

  // Initialize and verify authentication state on startup
  useEffect(() => {
    mountedRef.current = true;
    let isCancelled = false;

    // Safety ceiling beyond Axios 30s timeout so cold starts are not aborted prematurely
    const safetyTimeout = setTimeout(() => {
      if (mountedRef.current && !isCancelled) {
        setLoading(false);
      }
    }, 35000);

    const initializeAuth = async () => {
      const storedToken = localStorage.getItem('token');

      try {
        if (storedToken && !isTokenExpiredOrExpiring(storedToken)) {
          // Stored access token is valid: verify user session via /auth/me
          const response = await authService.getMe();
          if (mountedRef.current && !isCancelled && response.data?.user) {
            const activeToken = response.data?.token || localStorage.getItem('token') || storedToken;
            localStorage.setItem('token', activeToken);
            localStorage.setItem('user', JSON.stringify(response.data.user));
            setUser(response.data.user);
            setToken(activeToken);
            return;
          }
        } else {
          // Access token is missing or expired: go straight to shared /auth/refresh
          const refreshRes = await authService.refreshToken();
          if (mountedRef.current && !isCancelled && refreshRes.data?.token) {
            const newToken = refreshRes.data.token;
            localStorage.setItem('token', newToken);
            if (refreshRes.data.user) {
              localStorage.setItem('user', JSON.stringify(refreshRes.data.user));
            }
            setToken(newToken);
            setUser(refreshRes.data.user || getStoredUser());
            return;
          }
        }
      } catch (err) {
        if (isAuthFailureError(err)) {
          if (mountedRef.current && !isCancelled) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            setToken(null);
            setUser(null);
          }
        } else {
          // Preserve local auth state on transient network/5xx errors
          console.warn('Session check hit a temporary error, preserving local session:', err.message);
        }
      } finally {
        if (mountedRef.current && !isCancelled) {
          setLoading(false);
          clearTimeout(safetyTimeout);
        }
      }
    };

    initializeAuth();

    return () => {
      isCancelled = true;
      clearTimeout(safetyTimeout);
    };
  }, []);

  const login = async (email, password) => {
    const response = await authService.login({ email, password });
    const { token: receivedToken, user: receivedUser } = response.data;

    localStorage.setItem('token', receivedToken);
    localStorage.setItem('user', JSON.stringify(receivedUser));
    setToken(receivedToken);
    setUser(receivedUser);
    return receivedUser;
  };

  const register = async (name, email, password) => {
    const response = await authService.register({ name, email, password });
    const { token: receivedToken, user: receivedUser } = response.data;

    localStorage.setItem('token', receivedToken);
    localStorage.setItem('user', JSON.stringify(receivedUser));
    setToken(receivedToken);
    setUser(receivedUser);
    return receivedUser;
  };

  const logout = async () => {
    try {
      await authService.logout();
    } catch (err) {
      console.warn('Logout notification failed:', err.message);
    } finally {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      setUser(null);
      setToken(null);
    }
  };

  const value = {
    user,
    token,
    loading,
    isAuthenticated: !!token && !!user,
    login,
    register,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export default AuthContext;
