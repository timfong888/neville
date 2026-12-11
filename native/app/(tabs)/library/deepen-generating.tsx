// Shared creation wait screen for the Deepen flow (issue #672).
// DeepenPanel starts the job and navigates here; this screen shows GeneratingScreen.
import { useEffect } from "react";
import { Stack, useRouter } from "expo-router";
import { useDeepen, retryDeepen, cancelDeepen } from "../../../src/create/deepenSession";
import { GeneratingScreen } from "../../../src/create/GeneratingScreen";

export default function DeepenGenerating() {
  const router = useRouter();
  const d = useDeepen();
  const failed = !d.making && d.failedNote !== undefined;

  // Cancel any in-flight request if the user leaves before it completes.
  useEffect(() => () => { cancelDeepen(); }, []);

  // Navigate to the new recording when it is saved.
  useEffect(() => {
    if (d.savedId) {
      router.replace(`/library/${d.savedId}`);
    }
  }, [d.savedId, router]);

  return (
    <>
      <Stack.Screen options={{ title: d.making ? "Creating…" : "Creation failed", headerShown: false }} />
      <GeneratingScreen
        wish={d.wish}
        making={d.making}
        failedNote={failed ? (d.failedNote ?? undefined) : undefined}
        supportCode={d.supportCode ?? undefined}
        attemptId={d.attemptId ?? undefined}
        creditReturned={d.creditReturned}
        onRetry={() => retryDeepen()}
        onCancel={() => { cancelDeepen(); router.back(); }}
        onEditScript={() => { cancelDeepen(); router.back(); }}
      />
    </>
  );
}
