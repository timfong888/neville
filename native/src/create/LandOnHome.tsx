import { useEffect, useRef } from "react";
import { useIsFocused, useRouter } from "expo-router";
import { selectHome } from "../player/homeSelection";
import { nowPlaying } from "../player/nowPlayingStore";

/**
 * Ends Create on the saved recording: Home opens with the Player on it, paused. A listener on another
 * tab is not moved until they return, and audio they started meanwhile is left alone.
 */
export function LandOnHome({ id }: { id: string }) {
  const router = useRouter();
  const focused = useIsFocused();
  const landed = useRef(false);
  useEffect(() => {
    if (!focused || landed.current) return;
    landed.current = true;
    const idle = nowPlaying.state().status === "idle";
    if (idle) selectHome(id);
    router.dismissTo("/create");
    if (idle) router.navigate("/");
  }, [focused, id, router]);
  return null;
}
