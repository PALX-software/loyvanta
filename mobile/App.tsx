import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import React, { useEffect } from "react";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider } from "./src/context/AuthContext";
import { fonts } from "./src/fonts";
import RootNavigator from "./src/navigation/RootNavigator";
import { colors } from "./src/theme";

// La pantalla de inicio cubre la carga de las tipografías.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function App() {
  const [loaded, fontError] = useFonts(fonts);
  // Si una tipografía no carga, la app sigue con la del sistema.
  const ready = loaded || Boolean(fontError);
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);
  if (!ready) return <View style={{ flex: 1, backgroundColor: colors.background }} />;
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
