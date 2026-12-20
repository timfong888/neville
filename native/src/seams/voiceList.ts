// React hook for the server-driven voice list. Framework-free helpers live in
// voiceListCore.ts so unit tests can run without React or native modules.
import { useEffect, useState } from "react";
import { api } from "../api";
import { kv } from "./kv";
import { FALLBACK_VOICE_ID, fetchFresh, readCache, type ServerVoice } from "./voiceListCore";

export type { ServerVoice } from "./voiceListCore";
export { FALLBACK_VOICE_ID, fetchFresh, readCache, resolveVoiceId, voiceName } from "./voiceListCore";

type VoiceState = { voices: ServerVoice[]; defaultId: string; ready: boolean; error: boolean; stale: boolean };

/**
 * React hook: returns the voice list, the server default id, whether the list
 * has loaded, and whether loading failed. On first mount it loads from cache
 * (fast), then refreshes from the server.
 * With no cache and no network: ready=false, error=true, voices=[], defaultId=FALLBACK_VOICE_ID.
 * stale=true when cached voices were served but the background refresh failed.
 */
export function useVoices(): VoiceState {
  const [state, setState] = useState<VoiceState>({ voices: [], defaultId: FALLBACK_VOICE_ID, ready: false, error: false, stale: false });
  useEffect(() => {
    let live = true;
    void (async () => {
      // readCache and fetchFresh catch internally and return null on failure.
      // Separate try/catch blocks ensure fetchFresh always runs even if
      // readCache throws unexpectedly (e.g. corrupted AsyncStorage key).
      let cached: Awaited<ReturnType<typeof readCache>> = null;
      try {
        cached = await readCache(kv);
        if (cached && live) setState({ voices: cached.voices as ServerVoice[], defaultId: cached.default, ready: true, error: false, stale: false });
      } catch {
        // proceed to fetchFresh regardless
      }
      try {
        const fresh = await fetchFresh(api, kv);
        if (fresh && live) setState({ voices: fresh.voices as ServerVoice[], defaultId: fresh.default, ready: true, error: false, stale: false });
        else if (!cached && live) setState((s) => ({ ...s, ready: false, error: true }));
        // ready stays true from the cache path above; stale signals the background refresh failed.
        else if (cached && live) setState((s) => ({ ...s, stale: true }));
      } catch {
        if (live) setState((s) => ({
          ...s,
          ready: s.voices.length > 0 ? s.ready : false,
          error: s.voices.length === 0,
          stale: s.voices.length > 0,
        }));
      }
    })();
    return () => { live = false; };
  }, []);
  return state;
}
