// AT-952 (NEV-78 PR A): a paid recording is kept on the device until the Library has it.
// Plan: docs/design/record-returns-home.md, sections 3 and 6.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_VOICE_ID } from "@/lib/voices";
import type { Manifestation } from "@/lib/library/model";

type Kept = { variation: Manifestation; bytes: Uint8Array; mime: string };

// The device: both stores outlive vi.resetModules(), so a test can play an app restart.
const device = vi.hoisted(() => ({
  library: new Map<string, { item: Manifestation; bytes: number[] }>(),
  pending: new Map<string, Kept>(),
  /** Set to make the Library refuse a save. */
  refuse: "",
  /** Set to hold every Library save open until it resolves. */
  gate: null as Promise<void> | null,
}));
const mocks = vi.hoisted(() => ({ manifest: vi.fn(), save: vi.fn() }));

vi.mock("@/native/src/accountStore", () => ({
  currentView: () => ({ account: { enabled: true, user: { id: "u1", name: "Tim", email: "t@test.com", image: null } }, checked: true }),
}));
vi.mock("@/native/src/api", () => ({ api: { manifest: mocks.manifest, clientEvent: vi.fn().mockResolvedValue(undefined) } }));
vi.mock("@/native/src/config", () => ({ PAYWALL_ENABLED: true, SHOW_VOICE_MODEL: false }));
vi.mock("@/native/src/seams/kv", () => ({
  kv: { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue(true), remove: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("@/native/src/seams/settings", () => ({
  settings: {
    read: vi.fn().mockResolvedValue({ voiceId: DEFAULT_VOICE_ID, pace: "slow", tone: "calm", speedStep: "slower", cadenceStep: "natural" }),
    write: vi.fn().mockResolvedValue(true),
    subscribe: vi.fn(() => () => {}),
  },
}));
vi.mock("@/native/src/seams/library", () => ({
  library: {
    save: mocks.save,
    get: async (id: string) => device.library.get(id)?.item ?? null,
    rename: async (id: string, title: string) => {
      const held = device.library.get(id);
      if (held) held.item = { ...held.item, title };
    },
  },
}));
vi.mock("@/native/src/seams/pendingStore", () => ({
  pendingStore: {
    put: async (it: Kept) => void device.pending.set(it.variation.id, it),
    list: async () => [...device.pending.values()],
    remove: async (id: string) => void device.pending.delete(id),
  },
}));

const LINES = ["Tim, breathe in.", "You speak with calm."];
const EDITED = ["Tim, breathe out.", "You speak with calm."];
const FIRST = [1, 1, 1];
const SECOND = [2, 2, 2, 2];
const buffer = (bytes: number[]) => new Uint8Array(bytes).buffer;
const heldAudio = () => [...device.library.values()].map((x) => x.bytes);

type Session = typeof import("@/native/src/create/session");
type Recovery = typeof import("@/native/src/create/saveRecovery");
let session: Session;
let recovery: Recovery;

/** Starts the app: module memory is new, the device keeps its files. */
async function launch() {
  vi.resetModules();
  session = await import("@/native/src/create/session");
  recovery = await import("@/native/src/create/saveRecovery");
}

/** Runs save() through its bounded retry. Gives the id, or the message it was rejected with. */
async function save(): Promise<{ id?: string; error?: string }> {
  const done = session.save().then((id) => ({ id }), (e: Error) => ({ error: e.message }));
  await vi.advanceTimersByTimeAsync(5_000);
  return done;
}
const rerecord = () => session.updateMade(buffer(SECOND), "audio/wav", DEFAULT_VOICE_ID, EDITED);

beforeEach(async () => {
  vi.useFakeTimers();
  device.library.clear();
  device.pending.clear();
  device.refuse = "";
  device.gate = null;
  mocks.save.mockReset().mockImplementation(async (item: Manifestation, audio: { bytes: Uint8Array } | null) => {
    if (device.gate) await device.gate;
    if (device.refuse) throw new Error(device.refuse);
    device.library.set(item.id, { item, bytes: [...(audio?.bytes ?? [])] });
  });
  mocks.manifest.mockReset().mockResolvedValue({
    audio: buffer(FIRST), mime: "audio/wav", lines: LINES, voiceId: DEFAULT_VOICE_ID, source: "model", title: "Calm",
  });
  await launch();
  session.edit({ want: "I am calm" });
  session.create();
  await vi.advanceTimersByTimeAsync(0);
  expect(session.getCreateState().made?.recording).toBeTruthy();
});

afterEach(() => vi.useRealTimers());

describe("AT-952-1d: a second recording after a failed save is kept, not dropped", () => {
  it.each([
    ["the Home banner saved the first one meanwhile", true],
    ["the first one is still waiting", false],
  ])("%s", async (_name, bannerFirst) => {
    device.refuse = "disk full";
    expect(await save()).toEqual({ error: "disk full" });
    device.refuse = "";
    if (bannerFirst) expect(await recovery.replayPendingSaves()).toBe(0);

    await rerecord();
    const { id } = await save();
    if (!bannerFirst) expect(await recovery.replayPendingSaves()).toBe(0);

    expect(device.library.get(id!)?.bytes).toEqual(SECOND);
    expect(device.library.get(id!)?.item.lines).toEqual(EDITED);
    expect(heldAudio()).toHaveLength(2);
    expect(heldAudio()).toContainEqual(FIRST);
    expect(device.pending.size).toBe(0);
  });

  it("a re-record that arrives during a slow save is not reported as saved", async () => {
    let open = () => {};
    device.gate = new Promise<void>((r) => (open = r));
    const first = session.save();
    await vi.advanceTimersByTimeAsync(0);
    await rerecord();
    open();
    await first;

    expect(session.getCreateState().savedId).toBe("");
    const { id } = await save();
    expect(id).not.toBe(await first);
    expect(heldAudio()).toEqual([FIRST, SECOND]);
  });
});

describe("AT-952-1e: the old Recording screen still saves once", () => {
  it("a failed save() rejects with its reason and claims nothing", async () => {
    device.refuse = "disk full";
    expect(await save()).toEqual({ error: "disk full" });
    expect(session.getCreateState().savedId).toBe("");
  });

  it("save, re-record, save again: the Library holds one, the new audio", async () => {
    const first = await save();
    await rerecord();
    expect(await save()).toEqual(first);
    expect(heldAudio()).toEqual([SECOND]);
  });
});

describe("AT-952-5c: retrying saves one recording, not two", () => {
  it("every attempt uses the same id", async () => {
    device.refuse = "disk full";
    await save();
    await save();
    device.refuse = "";
    const { id } = await save();

    expect(new Set(mocks.save.mock.calls.map(([m]) => (m as Manifestation).id))).toEqual(new Set([id]));
    expect(session.getCreateState().savedId).toBe(id);
    expect(heldAudio()).toEqual([FIRST]);
    expect(device.pending.size).toBe(0);
  });

  it("undoing a re-record goes back to the first recording's id", async () => {
    const before = session.getCreateState().made!;
    device.refuse = "disk full";
    await save();
    await rerecord();
    await session.updateMade(before.recording!.audio, "audio/wav", DEFAULT_VOICE_ID, before.lines);
    device.refuse = "";
    await save();
    await recovery.replayPendingSaves();
    expect(heldAudio()).toEqual([FIRST]);
  });

  it("a new title reaches the Library when the banner saved the recording first", async () => {
    device.refuse = "disk full";
    await save();
    device.refuse = "";
    await recovery.replayPendingSaves();
    await session.renameRecording("Evening calm");
    const { id } = await save();
    expect(device.library.get(id!)?.item.title).toBe("Evening calm");
    expect(device.library.size).toBe(1);
  });
});

describe("AT-952-5d: a failed save survives a restart", () => {
  it("the next launch puts the recording in the Library", async () => {
    device.refuse = "disk full";
    await save();
    expect([...device.pending.values()].map((p) => [...p.bytes])).toEqual([FIRST]);

    device.refuse = "";
    await launch();
    expect(session.getCreateState().made).toBeNull();
    expect(await recovery.replayPendingSaves()).toBe(0);
    expect(heldAudio()).toEqual([FIRST]);
    expect(device.pending.size).toBe(0);
  });
});
