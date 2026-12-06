import Purchases from "react-native-purchases";
import { RC_IOS_KEY } from "../config";

export function configureRevenueCat(): void {
  if (!RC_IOS_KEY) return;
  Purchases.configure({ apiKey: RC_IOS_KEY });
}

export async function loginRevenueCat(userId: string): Promise<void> {
  if (!RC_IOS_KEY) return;
  await Purchases.logIn(userId);
}
