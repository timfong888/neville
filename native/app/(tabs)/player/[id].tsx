// /player/:id is removed — the unified recording screen lives at /library/:id.
// Deep links and any in-app navigation that still uses /player/ are redirected here.
import { Redirect, useLocalSearchParams } from "expo-router";

export default function PlayerRedirect() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={`/library/${id ?? ""}`} />;
}
