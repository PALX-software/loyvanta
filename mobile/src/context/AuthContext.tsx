import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, isUnauthorized, sessionClosedReason, setUnauthorizedHandler } from "../api/client";
import { AuthUser } from "../api/types";
import { savePlaza } from "../lib/plazaStorage";
import { clearToken, getToken, migrateLegacyToken, setToken } from "../lib/tokenStorage";

/** Aviso de privacidad que vio quien se registra y confirmación de su mayoría de edad. */
type NoticeSeen = { noticeVersion: string; adult: boolean };

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  login: (plazaSlug: string, email: string, password: string) => Promise<void>;
  register: (plazaSlug: string, name: string, email: string, password: string, notice?: NoticeSeen) => Promise<void>;
  logout: () => Promise<void>;
  /** Why the server closed the last session (e.g. plaza suspended), shown on the login screen. */
  signedOutReason: string | null;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

// Non-secret profile cache (id, name, email). The token itself lives in SecureStore.
const USER_KEY = "loyvanta_user";

// Startup validation should not keep the splash screen up for the full request timeout.
const VALIDATE_TIMEOUT_MS = 8_000;

function parseUser(raw: string | null): AuthUser | null {
  if (!raw) return null;
  try {
    const u = JSON.parse(raw);
    return u && typeof u.id === "string" && typeof u.name === "string" ? (u as AuthUser) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [signedOutReason, setSignedOutReason] = useState<string | null>(null);

  const endSession = useCallback(async (reason: string | null) => {
    setSignedOutReason(reason);
    setUser(null);
    await clearToken();
    await AsyncStorage.removeItem(USER_KEY).catch(() => undefined);
  }, []);

  const logout = useCallback(() => endSession(null), [endSession]);

  // Any authenticated request answered with 401 (expired/revoked token) or 403 because the
  // plaza was suspended clears the session; the login screen shows the server's reason.
  useEffect(() => setUnauthorizedHandler((reason) => void endSession(reason)), [endSession]);

  useEffect(() => {
    (async () => {
      try {
        await migrateLegacyToken();
        const [token, storedUser] = await Promise.all([getToken(), AsyncStorage.getItem(USER_KEY)]);
        const cachedUser = parseUser(storedUser);
        if (!token || !cachedUser) {
          if (token || storedUser) await logout();
          return;
        }
        try {
          // Lightweight authenticated call to confirm the token is still valid.
          await api.get("/wallet", { timeout: VALIDATE_TIMEOUT_MS });
          setUser(cachedUser);
        } catch (err) {
          if (isUnauthorized(err)) {
            await endSession(sessionClosedReason(err));
          } else {
            // Offline / server down: keep the user signed in; screens show their own retry states.
            setUser(cachedUser);
          }
        }
      } catch {
        // Storage failure: start signed out rather than crash.
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    })();
  }, [logout, endSession]);

  async function persistSession(token: string, authUser: AuthUser) {
    await setToken(token);
    await AsyncStorage.setItem(USER_KEY, JSON.stringify(authUser));
    setSignedOutReason(null);
    setUser(authUser);
  }

  async function login(plazaSlug: string, email: string, password: string) {
    const { data } = await api.post("/auth/login", { plazaSlug, email, password });
    await savePlaza(plazaSlug);
    await persistSession(data.token, { ...data.user, plaza: data.plaza });
  }

  async function register(plazaSlug: string, name: string, email: string, password: string, notice?: NoticeSeen) {
    const { data } = await api.post("/auth/register", { plazaSlug, name, email, password, ...notice });
    await savePlaza(plazaSlug);
    await persistSession(data.token, { ...data.user, plaza: data.plaza });
  }

  return (
    <AuthContext.Provider value={{ user, isLoading, login, register, logout, signedOutReason }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
