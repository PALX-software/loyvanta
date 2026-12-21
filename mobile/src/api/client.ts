import AsyncStorage from "@react-native-async-storage/async-storage";
import axios from "axios";
import { Platform } from "react-native";

function defaultBaseUrl() {
  // Android emulator maps host localhost to 10.0.2.2; iOS simulator/web can use localhost.
  if (Platform.OS === "android") return "http://10.0.2.2:4000";
  return "http://localhost:4000";
}

export const API_URL = process.env.EXPO_PUBLIC_API_URL || defaultBaseUrl();

export const api = axios.create({ baseURL: API_URL });

export const TOKEN_KEY = "loyvanta_token";

api.interceptors.request.use(async (config) => {
  const token = await AsyncStorage.getItem(TOKEN_KEY);
  if (token) {
    config.headers = config.headers ?? {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});
