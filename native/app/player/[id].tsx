// /player/:id is removed — the unified recording screen lives at /library/:id.
// Deep links and any in-app navigation that still uses /player/ are redirected here.
// This shim sits on the root stack: a screen hidden inside the tabs can never take focus,
// because the tabs navigator sends a focused hidden tab back to the first tab (#516).
import { Redirect, useLocalSearchParams } from "expo-router";

export default function PlayerRedirect() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={`/library/${id ?? ""}`} />;
}
