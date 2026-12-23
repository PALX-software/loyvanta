import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * Session token storage.
 *
 * - iOS/Android: the token lives in the OS keychain/keystore via expo-secure-store.
 * - Web: expo-secure-store is not available, so it falls back to AsyncStorage (localStorage).
 *
 * Older app versions kept the token in AsyncStorage (unencrypted). `migrateLegacyToken`
 * moves it into SecureStore on first launch and deletes the plain copy.
 */

export const TOKEN_KEY = "loyvanta_token";

const useSecureStore = Platform.OS !== "web";

// In-memory copy so the request interceptor does not hit the keychain on every request.
// `undefined` = not read yet; `null` = no session.
let cached: string | null | undefined;

async function readPersisted(): Promise<string | null> {
  if (useSecureStore) return SecureStore.getItemAsync(TOKEN_KEY);
  return AsyncStorage.getItem(TOKEN_KEY);
}

export async function getToken(): Promise<string | null> {
  if (cached !== undefined) return cached;
  try {
    cached = await readPersisted();
  } catch {
    // Unreadable keychain entry (e.g. restored backup on a new device): treat as no session.
    cached = null;
  }
  return cached;
}

export async function setToken(token: string): Promise<void> {
  if (useSecureStore) {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  } else {
    await AsyncStorage.setItem(TOKEN_KEY, token);
  }
  cached = token;
}

export async function clearToken(): Promise<void> {
  cached = null;
  // Remove every copy; ignore individual failures so logout always completes.
  await Promise.allSettled([
    useSecureStore ? SecureStore.deleteItemAsync(TOKEN_KEY) : Promise.resolve(),
    AsyncStorage.removeItem(TOKEN_KEY),
  ]);
}

/** Moves a token saved by older app versions in AsyncStorage into SecureStore (native only). */
export async function migrateLegacyToken(): Promise<void> {
  if (!useSecureStore) return;
  let legacy: string | null = null;
  try {
    legacy = await AsyncStorage.getItem(TOKEN_KEY);
  } catch {
    return;
  }
  if (!legacy) return;
  try {
    const current = await SecureStore.getItemAsync(TOKEN_KEY);
    if (!current) await SecureStore.setItemAsync(TOKEN_KEY, legacy);
    cached = undefined;
  } catch {
    // Could not write to the keychain: drop the plain-text copy anyway; the user signs in again.
  }
  await AsyncStorage.removeItem(TOKEN_KEY).catch(() => undefined);
}
