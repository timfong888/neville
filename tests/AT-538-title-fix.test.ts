// Regression tests for issue #538: model's "Title:" line is not used;
// FALLBACK_TITLE "A moment of calm" shows instead. Fix: writer.ts standard
// path now stores titleParts.title on the Script object so it flows through
// the manifest route's X-Title header to lib/create.ts.
//
// Also covers the tap-to-rename feature added to the recording screen.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { splitTitle } from "@/lib/prompt";

vi.mock("server-only", () => ({}));

// ── Mocks for session.ts native seams ─────────────────────────────────────────
// These are hoisted and persist for all AT-538-3 / AT-538-4 tests in this file.

vi.mock("../native/src/seams/library", () => ({
  library: {
    save: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(null),
    load: vi.fn().mockResolvedValue({ manifestations: [], playlists: [] }),
    subscribe: vi.fn().mockReturnValue(() => {}),
    remove: vi.fn().mockResolvedValue(undefined),
    audioUri: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock("../native/src/seams/kv", () => ({
  kv: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../native/src/seams/settings", () => ({
  settings: {
    read: vi.fn().mockResolvedValue({
      voiceId: "orpheus-tara",
      pace: "normal",
      tone: "calm",
      speedStep: "slower",
      cadenceStep: "natural",
      language: "en",
    }),
    write: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock("../native/src/api", () => ({
  api: {
    manifest: vi.fn().mockResolvedValue({
      audio: new ArrayBuffer(4),
      mime: "audio/mpeg",
      lines: ["You feel calm.", "Your breath is steady.", "It is done."],
      voiceId: "orpheus-tara",
      source: "model",
      title: "I am at peace",
      attemptId: "test-attempt-1",
      starts: [0, 0.4, 0.8],
    }),
    account: vi.fn().mockResolvedValue(null),
  },
  API_URL: "",
  appVersion: "test",
}));

vi.mock("../native/src/accountStore", () => ({
  currentView: vi.fn().mockReturnValue({
    account: { enabled: true, user: { id: "u1" } },
    checked: true,
  }),
  useAccountView: vi.fn().mockReturnValue({ account: null, checked: true }),
  useAccount: vi.fn().mockReturnValue(null),
  refreshAccount: vi.fn().mockResolvedValue(null),
  clearUser: vi.fn(),
}));

vi.mock("../native/src/config", () => ({
  PAYWALL_ENABLED: false,
  API_URL: "",
  appVersion: "test",
  SHOW_VOICE_MODEL: false,
}));

// ── AT-538-1 ──────────────────────────────────────────────────────────────────

describe("AT-538-1: splitTitle extracts the model's Title: line", () => {
  it("extracts a valid title from the last line of model output", () => {
    const raw = `You are calm.\nBreath by breath.\nTitle: I am at peace`;
    const { title, script } = splitTitle(raw);
    expect(title).toBe("I am at peace");
    expect(script).not.toContain("Title:");
  });

  it("returns null title when the model omits the Title: line", () => {
    const raw = `You are calm.\nBreath by breath.`;
    const { title } = splitTitle(raw);
    expect(title).toBeNull();
  });

  it("strips the title line from the script text returned", () => {
    const raw = `You are grounded.\nTitle: I am grounded`;
    const { script } = splitTitle(raw);
    const lines = script.trim().split("\n").map((l) => l.trim()).filter(Boolean);
    expect(lines).toEqual(["You are grounded."]);
  });
});

// ── AT-538-2: writeScript behavioral test ─────────────────────────────────────
//
// Verifies the full pipeline: script model's Title: line flows through
// titleParts.title → Script object → addIAmTitle overrides with title model's
// output. The stub HTTP server distinguishes calls by max_tokens.

const SCRIPT_LINES = [
  "You feel warm sunlight falling on your face.",
  "Your breath is steady and your chest is open.",
  "You notice a soft light inside your mind.",
  "Your shoulders are loose and your hands are still.",
  "You breathe in deeply and feel the calm.",
  "You stand here present and you are grounded.",
  "You hear your own voice and it is clear.",
  "The air around you is cool and fresh.",
  "You feel steady strength rising through your body.",
  "You are here and all is well and whole.",
];

describe("AT-538-2: writeScript standard path preserves the model's title", () => {
  let server2: Server;

  beforeAll(async () => {
    server2 = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        if (req.url?.startsWith("/models")) {
          return res.end(
            JSON.stringify({ data: [{ id: "x-ai/grok-4.6" }, { id: "anthropic/claude-haiku-5.5" }] }),
          );
        }
        let body: { max_tokens?: number } = {};
        try { body = JSON.parse(raw || "{}"); } catch { body = {}; }
        if (body.max_tokens === 50) {
          // Title model call — returns a valid "I AM …" phrase (uppercased by titleWriter)
          return res.end(JSON.stringify({ choices: [{ message: { content: "I am at peace" } }] }));
        }
        // Script model call (max_tokens: 3000)
        const content = [...SCRIPT_LINES, "Title: I am at peace"].join("\n");
        return res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { cost: 0.001 } }));
      });
    });
    await new Promise<void>((r) => server2.listen(0, "127.0.0.1", r));
    process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${(server2.address() as AddressInfo).port}`;
    process.env.OPENROUTER_API_KEY = "sk-test-538-2";
  });

  afterAll(() => {
    server2.close();
    delete process.env.OPENROUTER_BASE_URL;
    delete process.env.OPENROUTER_API_KEY;
  });

  it("Script.title comes from the title model when script model provides a Title: line", async () => {
    vi.resetModules();
    const { writeScript } = await import("@/lib/server/writer");
    const script = await writeScript({ key: "sk-test-538-2", want: "feel calm and peaceful", name: "", variant: 0 });
    expect(script.source).toBe("model");
    // addIAmTitle uppercases the title model's reply "I am at peace" → "I AM AT PEACE"
    expect(script.title).toBe("I AM AT PEACE");
  });
});

// ── AT-538-3 & AT-538-4: session.ts behavioral tests ─────────────────────────
//
// A single session module is loaded at module evaluation time (the hoisted
// vi.mock calls above set up all native seams). Between tests we call
// session.leave() to reset the making/made/savedId fields.
//
// `any` avoids pulling native TS types into the web tsconfig scope.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _library: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _session: any;

beforeAll(async () => {
  _library = await import("../native/src/seams/library");
  _session = await import("../native/src/create/session");
});

function librarySave() { return vi.mocked(_library.library.save); }
function libraryGet() { return vi.mocked(_library.library.get); }

// ── AT-538-3 ─────────────────────────────────────────────────────────────────

describe("AT-538-3: renameRecording preserves audio and updates title", () => {
  beforeEach(() => {
    _session.leave();
    vi.clearAllMocks();
    libraryGet().mockImplementation(async (id: string) => ({
      id,
      title: "I am at peace",
      want: "I am calm",
      firstName: "",
      lines: ["You feel calm.", "Your breath is steady.", "It is done."],
      voiceId: "orpheus-tara",
      voiceName: "Tara",
      hasAudio: true,
      createdAt: 1000,
      updatedAt: 1000,
    }));
  });

  afterEach(() => {
    _session.leave();
  });

  it("library.save is called without an audio argument so existing audio is preserved", async () => {
    _session.edit({ want: "I am calm" });
    _session.create();
    await vi.waitFor(() => { expect(_session.getCreateState().made).not.toBeNull(); });
    await _session.save();

    librarySave().mockClear();
    libraryGet().mockClear();
    libraryGet().mockImplementation(async (id: string) => ({
      id,
      title: "I am at peace",
      want: "I am calm",
      firstName: "",
      lines: ["You feel calm.", "Your breath is steady.", "It is done."],
      voiceId: "orpheus-tara",
      voiceName: "Tara",
      hasAudio: true,
      createdAt: 1000,
      updatedAt: 1000,
    }));

    await _session.renameRecording("Renamed");

    expect(librarySave()).toHaveBeenCalledOnce();
    const [manifestation, audioArg] = librarySave().mock.calls[0] as [{ title: string }, unknown];
    expect(manifestation.title).toBe("Renamed");
    // No audio argument → library preserves existing audio (undefined ≠ null which would delete)
    expect(audioArg).toBeUndefined();
  });

  it("state.made.title reflects the renamed title immediately", async () => {
    _session.edit({ want: "I am calm" });
    _session.create();
    await vi.waitFor(() => { expect(_session.getCreateState().made).not.toBeNull(); });
    await _session.save();

    await _session.renameRecording("Renamed");

    expect(_session.getCreateState().made?.title).toBe("Renamed");
  });
});

// ── AT-538-4 ─────────────────────────────────────────────────────────────────

describe("AT-538-4: save() race condition uses latest title and respects attemptId", () => {
  beforeEach(() => {
    _session.leave();
    vi.clearAllMocks();
    libraryGet().mockImplementation(async (id: string) => ({
      id,
      title: "I am at peace",
      want: "I am calm",
      firstName: "",
      lines: ["You feel calm.", "Your breath is steady.", "It is done."],
      voiceId: "orpheus-tara",
      voiceName: "Tara",
      hasAudio: true,
      createdAt: 1000,
      updatedAt: 1000,
    }));
  });

  afterEach(() => {
    _session.leave();
  });

  it("reconciliation saves the latest title when rename fires during the initial library.save", async () => {
    let resolveFirstSave!: () => void;
    librarySave()
      .mockImplementationOnce(() => new Promise<void>((r) => { resolveFirstSave = r; }))
      .mockResolvedValue(undefined);

    _session.edit({ want: "I am calm" });
    _session.create();
    // made.title = "I am at peace" (from mocked api.manifest via FAKE_RECORDING)
    await vi.waitFor(() => { expect(_session.getCreateState().made).not.toBeNull(); });

    const savePromise = _session.save();

    // Wait for initial library.save to be called (save is now awaiting it)
    await vi.waitFor(() => { expect(librarySave().mock.calls.length).toBeGreaterThanOrEqual(1); });

    // Rename fires while save awaits the initial library.save.
    // savedId is still "" → renameRecording only updates state.made, no library calls.
    await _session.renameRecording("Renamed Title");

    resolveFirstSave();
    await savePromise;

    // Initial save + reconciliation save = 2 calls.
    // ("I am at peace" !== "Renamed Title" triggers reconciliation.)
    expect(librarySave().mock.calls).toHaveLength(2);
    const [reconciliationManif, reconciliationAudio] = librarySave().mock.calls[1] as [{ title: string }, unknown];
    expect(reconciliationManif.title).toBe("Renamed Title");
    // Reconciliation must NOT pass an audio arg (would delete existing audio)
    expect(reconciliationAudio).toBeUndefined();
  });

  it("save() does not set savedId when leave() fires before library.save resolves", async () => {
    let resolveFirstSave!: () => void;
    librarySave().mockImplementationOnce(() => new Promise<void>((r) => { resolveFirstSave = r; }));

    _session.edit({ want: "I am calm" });
    _session.create();
    await vi.waitFor(() => { expect(_session.getCreateState().made).not.toBeNull(); });

    const savePromise = _session.save();
    await vi.waitFor(() => { expect(librarySave().mock.calls.length).toBeGreaterThanOrEqual(1); });

    _session.leave(); // user navigated away / new recording started
    resolveFirstSave();
    await savePromise;

    expect(_session.getCreateState().savedId).toBe("");
  });

  it("title patch writes currentMade.title (pre-await snapshot), never live state.made.title", () => {
    const src = readFileSync(join(root, "native/src/create/session.ts"), "utf8");
    // The title written to the library entry must come from the pre-await snapshot (currentMade).
    // If it read state.made.title after the async library.get call, a new variation completing
    // during that await could have its title overwritten into the previous recording's library entry.
    expect(src).toContain("title: currentMade.title");
    expect(src).not.toContain("title: state.made.title");
    expect(src).not.toContain("title: state.made?.title");
  });
});
