import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { api, setSessionToken, setAuthErrorHandler } from '../services/api';
import { registerPush } from '../services/push';
import { setCurrency } from '../services/format';

const SESSION_KEY = 'dist_session';
const PUSH_KEY = 'dist_push_token';

const AuthContext = createContext(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be inside AuthProvider');
  return ctx;
}

/*
  session  — { token, user } where user.role is one of
             distributor_superadmin | distributor_branch_admin | distributor_supplier
  branches — the company's branches (head office only), for filters and forms
*/
export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(false);
  const [branches, setBranches] = useState([]);
  const pushToken = useRef(null);

  const applySession = useCallback(async (s) => {
    setSessionToken(s?.token || null);
    setCurrency(s?.user?.company?.currency);
    setSession(s);
    if (s) await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else await AsyncStorage.removeItem(SESSION_KEY);
  }, []);

  const clearLocal = useCallback(async (message) => {
    await applySession(null);
    setBranches([]);
    if (message) Toast.show({ type: 'error', text1: 'Signed out', text2: message });
  }, [applySession]);

  // Any 401 (expired subscription, disabled account, signed out elsewhere) logs out
  useEffect(() => {
    setAuthErrorHandler((msg) => clearLocal(msg || 'Please log in again'));
  }, [clearLocal]);

  const loadBranches = useCallback(async () => {
    try {
      const res = await api.branches();
      setBranches(res.branches || []);
    } catch (_) {}
  }, []);

  const afterLogin = useCallback(async (s) => {
    if (s.user.role === 'distributor_superadmin') loadBranches();
    registerPush().then(async (t) => {
      if (t) { pushToken.current = t; await AsyncStorage.setItem(PUSH_KEY, t); }
    });
  }, [loadBranches]);

  // Restore the saved session, then refresh the profile (role, branch, subscription)
  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(SESSION_KEY);
        pushToken.current = await AsyncStorage.getItem(PUSH_KEY);
        if (raw) {
          const saved = JSON.parse(raw);
          await applySession(saved);
          api.me()
            .then((r) => { const s = { ...saved, user: r.user }; applySession(s); afterLogin(s); })
            .catch(() => {}); // offline: keep the saved session; 401 already logged out
        }
      } finally {
        setReady(true);
      }
    })();
  }, [applySession, afterLogin]);

  const login = useCallback(async (email, password) => {
    const res = await api.login(email.trim(), password);
    const s = { token: res.token, user: res.user };
    await applySession(s);
    afterLogin(s);
  }, [applySession, afterLogin]);

  // Fresh profile (e.g. after the head office changes the logo); keeps the session if offline
  const refreshUser = useCallback(async () => {
    if (!session) return;
    try {
      const r = await api.me();
      await applySession({ ...session, user: r.user });
    } catch (_) {}
  }, [session, applySession]);

  const logout = useCallback(async () => {
    try { await api.logout(pushToken.current); } catch (_) {}
    await AsyncStorage.removeItem(PUSH_KEY);
    pushToken.current = null;
    await clearLocal();
  }, [clearLocal]);

  const value = useMemo(() => {
    const role = session?.user?.role;
    return {
      session,
      user: session?.user || null,
      ready,
      login,
      logout,
      role,
      isSuper: role === 'distributor_superadmin',
      isBranchAdmin: role === 'distributor_branch_admin',
      isSupplier: role === 'distributor_supplier',
      isAdmin: role === 'distributor_superadmin' || role === 'distributor_branch_admin',
      // Head office always; branch admins unless head office turned profit off for them
      canSeeProfit: role === 'distributor_superadmin'
        || (role === 'distributor_branch_admin' && session?.user?.company?.branch_profit !== false),
      branches,
      reloadBranches: loadBranches,
      refreshUser,
    };
  }, [session, ready, login, logout, branches, loadBranches, refreshUser]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
