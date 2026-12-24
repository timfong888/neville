import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import { sessionStorage } from "./secureStorage";

const KEY = "neville-anonymous-device-id";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let pending: Promise<string> | undefined;

/** One device-local identity, shared by concurrent requests and retained across app launches. */
export function anonymousId(): Promise<string> {
  if (!pending) {
    pending = (async () => {
      let stored: string | null;
      try {
        stored = Platform.OS === "web" ? window.localStorage.getItem(KEY) : await sessionStorage.getItemAsync(KEY);
      } catch {
        // Do not overwrite an existing identity when storage is temporarily unavailable.
        return Crypto.randomUUID();
      }
      if (stored && UUID.test(stored)) return stored;
      const id = Crypto.randomUUID();
      try {
        if (Platform.OS === "web") window.localStorage.setItem(KEY, id);
        else await sessionStorage.setItemAsync(KEY, id);
      } catch {
        // Keep this ID for the current app session even if it cannot be persisted.
      }
      return id;
    })().catch((error) => {
      pending = undefined;
      throw error;
    });
  }
  return pending;
}
