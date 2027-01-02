import { expect, it, vi } from "vitest";
import type { Manifestation } from "@/lib/library/model";
import type { makeMusicPlayer } from "@/native/src/player/musicPlayer";

const { playVoice, playMusic } = vi.hoisted(() => ({ playVoice: vi.fn(), playMusic: vi.fn() }));

vi.mock("@/native/src/api", () => ({ api: { rerecord: async (lines: string[], voiceId: string) => ({
  lines, voiceId, audio: new ArrayBuffer(0), mime: "audio/mpeg",
}) } }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: false }));
vi.mock("@/native/src/creditsStore", () => ({ refreshCredits: vi.fn() }));
vi.mock("@/native/src/seams/kv", () => ({ kv: {
  get: async (key: string) => key === "nv_music" ? "morning-light" : null,
  set: async () => true,
  remove: async () => {},
} }));
vi.mock("@/native/src/seams/pendingStore", () => ({ pendingStore: { put: async () => {}, list: async () => [], remove: async () => {} } }));
vi.mock("@/native/src/seams/library", () => ({ library: {
  save: async () => {},
  get: async () => ({ lines: ["I am focused."], hasAudio: true, updatedAt: 1000 }),
  audioUri: async () => "new-voice.mp3",
  subscribe: () => () => {},
} }));
vi.mock("@/native/src/seams/audio", () => ({ audio: {
  configure: async () => {},
  opened: () => 0,
  open: (clips: string[]) => ({ play: () => playVoice(clips), stop: vi.fn() }),
} }));
vi.mock("@/native/src/player/musicAssets", () => ({ musicAsset: (id: string) => id }));
vi.mock("@/native/src/seams/music", async () => {
  // The hoisted seam factory runs before static imports are initialized.
  const player = await vi.importActual<{ makeMusicPlayer: typeof makeMusicPlayer }>("@/native/src/player/musicPlayer");
  return { musicPlayer: player.makeMusicPlayer({ load: async (src) => ({
    play: () => playMusic(src), pause: vi.fn(), setVolume: vi.fn(), remove: vi.fn(),
  }) }) };
});

it("autoplays the new voice with the saved background track without Start over", async () => {
  vi.stubEnv("EXPO_PUBLIC_MUSIC", "1");
  // The music build flag is read when the playback modules first load.
  const { initSession, startRecording } = await import("@/native/src/rerecordSession");
  const { nowPlaying } = await import("@/native/src/player/nowPlayingStore");
  const recording: Manifestation = {
    id: "recording-900", title: "Morning focus", want: "Focus", firstName: "Alex",
    lines: ["I am focused."], voiceId: "heygen-bram", voiceName: "Bram", hasAudio: true,
    createdAt: 1000, updatedAt: 1000,
  };
  try {
    initSession(recording.id, recording.hasAudio);
    await startRecording(recording);

    await vi.waitFor(() => expect(playVoice.mock.calls).toEqual([[["new-voice.mp3"]]]));
    await vi.waitFor(() => expect(playMusic.mock.calls).toEqual([["morning-light"]]));
  } finally {
    nowPlaying.stop();
    vi.unstubAllEnvs();
  }
});
