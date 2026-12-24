import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import React from "react";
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

export default function TabNavigator() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.onSurfaceVariant,
        tabBarActiveBackgroundColor: colors.surfaceVariant,
        tabBarLabelStyle: { fontFamily: text.labelSm.fontFamily, fontSize: 11 },
        tabBarItemStyle: { borderRadius: radius.md, marginHorizontal: 2, marginVertical: 4, overflow: "hidden" },
        tabBarStyle: { backgroundColor: colors.surfaceContainerLowest, borderTopColor: colors.outlineVariant },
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
