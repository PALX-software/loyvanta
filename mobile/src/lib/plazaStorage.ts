import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Plaza elegida por última vez (solo su identificador público). No es un secreto, así que
 * vive en AsyncStorage; el token de sesión sigue en SecureStore.
 */
export const PLAZA_KEY = "loyvanta_member_plaza";

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export async function getSavedPlaza(): Promise<string | null> {
  try {
    const value = await AsyncStorage.getItem(PLAZA_KEY);
    return value && SLUG.test(value) ? value : null;
  } catch {
    return null;
  }
}

export async function savePlaza(slug: string): Promise<void> {
  await AsyncStorage.setItem(PLAZA_KEY, slug).catch(() => undefined);
}
