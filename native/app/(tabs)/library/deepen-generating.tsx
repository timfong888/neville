// Shared creation wait screen for the Deepen flow (issue #672).
// DeepenPanel starts the job and navigates here; this screen shows GeneratingScreen.
// Leave contract: the in-flight request continues when the user leaves, and the paid result is
// kept on the device and saved to Library when it arrives (src/create/saveRecovery.ts). A save
// that keeps failing is offered again from the Library screen's banner.
import { useEffect, useRef } from "react";
import { Text, View } from "react-native";
import { Button } from "../../../src/ui/Button";
import { Redirect, Stack, useIsFocused, useRouter } from "expo-router";
import { useDeepen, retryDeepen, cancelDeepen } from "../../../src/create/deepenSession";
import { GeneratingScreen } from "../../../src/create/GeneratingScreen";

export default function DeepenGenerating() {
  const router = useRouter();
  const focused = useIsFocused();
  const d = useDeepen();
  const failed = !d.making && d.failedNote !== null;
  const idle = !d.making && d.failedNote === null && d.savedId === null;

  // Opened with no Deepen under way (a browser refresh, a cold start on this route): there is
  // no job to wait for, so this goes back to the Library like the Create routes do. Decided once
  // at mount, so the reset that Edit script performs on its way out does not redirect as well.
  const coldEntry = useRef(idle).current;

  // Open the new recording when it is saved, but only while this screen is the one showing.
  // Switching tabs leaves it mounted under the Library tab; a result that lands then stays in
  // the Library and is opened when the user comes back here, not over their current screen.
  useEffect(() => {
    if (focused && d.savedId && !d.fallback) {
      router.replace(`/library/${d.savedId}`);
    }
  }, [focused, d.savedId, d.fallback, router]);

  if (coldEntry) return <Redirect href="/library" />;
  if (d.savedId && d.fallback) {
    return (
      <View>
        <Text accessibilityRole="alert">We couldn't create a new variation, so this recording uses your existing script instead.</Text>
        <Button label="Open recording" onPress={() => router.replace(`/library/${d.savedId}`)} />
      </View>
    );
  }


  return (
    <>
      <Stack.Screen options={{ title: d.making ? "Creating…" : "Creation failed", headerShown: false }} />
      <GeneratingScreen
        wish={d.wish}
        wishLabel="Original recording"
        making={d.making}
        failedNote={failed ? (d.failedNote ?? undefined) : undefined}
        supportCode={d.supportCode ?? undefined}
        attemptId={d.attemptId ?? undefined}
        build={d.build ?? undefined}
        creditReturned={d.creditReturned}
        onRetry={() => retryDeepen()}
        onLeave={() => router.back()}
        onEditScript={d.creditReturned ? () => { cancelDeepen(); router.back(); } : undefined}
      />
    </>
  );
}
