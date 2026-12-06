// Web and test builds: RevenueCat's native SDK is not loaded here, so every call is a no-op (see purchaseClient.ts).
export const revenueCatConfigured = (): boolean => false;
export function configureRevenueCat(): void {}
export async function loginRevenueCat(_userId: string): Promise<void> {}
export async function logoutRevenueCat(): Promise<void> {}
export async function currentRevenueCatUser(): Promise<string> {
  return "";
}
