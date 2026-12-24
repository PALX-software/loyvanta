import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import React from "react";
import { Text, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AssistantScreen from "../screens/AssistantScreen";
import DirectoryScreen from "../screens/DirectoryScreen";
import HomeScreen from "../screens/HomeScreen";
import ProfileScreen from "../screens/ProfileScreen";
import WalletScreen from "../screens/WalletScreen";
import { colors, radius, text } from "../theme";
import { TabParamList } from "./types";

const Tab = createBottomTabNavigator<TabParamList>();

const icons: Record<keyof TabParamList, keyof typeof Ionicons.glyphMap> = {
  Inicio: "home-outline",
  Directorio: "storefront-outline",
  Billetera: "wallet-outline",
  Asistente: "chatbubble-ellipses-outline",
  Perfil: "person-outline",
};

/** Room for the icon, its label and the active background; the 49 pt default clips the label. */
const TAB_BAR_HEIGHT = 64;
/** Labels grow with the system text up to here, and the bar grows with them. */
const MAX_LABEL_SCALE = 1.3;

export default function TabNavigator() {
  const { top, bottom } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  // "Directorio" does not fit at 11 pt on 320 pt wide phones.
  const labelSize = width < 360 ? 10 : 11;
  const barHeight = TAB_BAR_HEIGHT + 16 * (Math.min(Math.max(fontScale, 1), MAX_LABEL_SCALE) - 1);
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        // Fixed here, not in each scroll, so content never passes under the clock.
        sceneStyle: { paddingTop: top, backgroundColor: colors.background },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.onSurfaceVariant,
        tabBarActiveBackgroundColor: colors.surfaceVariant,
        tabBarLabel: ({ color, children, position }) => (
          <Text numberOfLines={1} maxFontSizeMultiplier={MAX_LABEL_SCALE} style={{ fontFamily: text.labelSm.fontFamily, fontSize: labelSize, color, marginStart: position === "beside-icon" ? 5 : 0 }}>
            {children}
          </Text>
        ),
        tabBarItemStyle: { borderRadius: radius.md, marginHorizontal: 1, paddingHorizontal: 0, marginVertical: 4, overflow: "hidden" },
        tabBarStyle: { height: barHeight + bottom, backgroundColor: colors.surfaceContainerLowest, borderTopColor: colors.outlineVariant },
        tabBarIcon: ({ color }) => (
          <Ionicons name={icons[route.name as keyof TabParamList]} color={color} size={22} />
        ),
      })}
    >
      <Tab.Screen name="Inicio" component={HomeScreen} />
      <Tab.Screen name="Directorio" component={DirectoryScreen} />
      <Tab.Screen name="Billetera" component={WalletScreen} />
      <Tab.Screen name="Asistente" component={AssistantScreen} />
      <Tab.Screen name="Perfil" component={ProfileScreen} />
    </Tab.Navigator>
  );
}
