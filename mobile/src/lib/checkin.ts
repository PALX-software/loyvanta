import * as Location from "expo-location";
import { api, serverMessage } from "../api/client";
import { CheckinResult } from "../api/types";

export type CheckinOutcome =
  | { status: "success"; result: CheckinResult }
  | { status: "no_result"; result: CheckinResult }
  | { status: "permission_denied" }
  | { status: "error"; message: string };

export async function performCheckin(): Promise<CheckinOutcome> {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== "granted") {
      return { status: "permission_denied" };
    }

    const position = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });

    const { data } = await api.post<CheckinResult>("/points/checkin", {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    });

    return data.checkedIn ? { status: "success", result: data } : { status: "no_result", result: data };
  } catch (e) {
    return { status: "error", message: serverMessage(e) ?? "Revisa tu conexión y que la ubicación de tu teléfono esté encendida, y vuelve a intentarlo." };
  }
}
