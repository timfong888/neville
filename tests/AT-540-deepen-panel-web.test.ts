/**
 * AT-540: the web DeepenPanel keeps a paid recording that was too long for one
 * response. https://github.com/timfong888/neville/issues/540
 *
 *   AT-22  signed in (account library): the recording is adopted by key. The panel never
 *          downloads it and never uploads it, so no request-body cap is in the way.
 *   AT-23  a device library: the panel fetches the streamed recording and stores the bytes.
 *   AT-24  when the save fails, the recording is not written as a variation without audio,
 *          the panel shows what the server said, and Try again retries only the save:
 *          no second /api/deepen call, so no second charge.
 */
// @ts-expect-error — global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import React from "react";
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Manifestation, StoredAudio } from "@/lib/library/model";
import type { LibraryStore } from "@/lib/library/store";

vi.mock("@/lib/voices", () => ({
  resolveVoice: (id?: string | null) => ({ id: id || "v1", name: "Voice 1", model: "m1", voice: "v1", atomic: false }),
  describeVoice: (id?: string | null) => ({ id: id || "v1", name: "Voice 1", model: "m1", voice: "v1", atomic: false }),
}));
vi.mock("@/lib/voice/options", () => ({ CURATED_VOICE_IDS: ["v1"] }));
vi.mock("@/lib/deliveryStore", () => ({ readToneChoice: () => "sleep" as const }));

import { DeepenPanel } from "@/app/components/DeepenPanel";

const M: Manifestation = {
  id: "m1", title: "I am a natural early riser", want: "wake up refreshed", firstName: "Tim",
  lines: ["You rise with the morning."], voiceId: "v1", voiceName: "Voice 1",
  hasAudio: true, createdAt: 1000, updatedAt: 1000,
};
const KEY = "audio/u1/0f8fad5b-d9cb-469f-a165-70867728950e.wav";
const AUDIO_URL = `/api/deepen/audio?key=${encodeURIComponent(KEY)}`;

function storedReply(withKey: boolean): Response {
  return new Response(JSON.stringify({ audioUrl: AUDIO_URL, ...(withKey ? { audioKey: KEY } : {}), mime: "audio/wav" }), {
    headers: {
      "content-type": "application/json",
      "X-Script-Lines": JSON.stringify(["You wake before the light.", "The house is quiet."]),
      "X-Script-Title": "Early light",
      "X-Voice-Id": "v1",
    },
  });
}
const audioReply = () => new Response(new Uint8Array(1024), { headers: { "content-type": "audio/wav" } });

function fakeStore(kind: "device" | "account", manifestations: Manifestation[] = []) {
  const save = vi.fn<(m: Manifestation, audio?: Blob | StoredAudio | null) => Promise<void>>().mockResolvedValue(undefined);
  const store = { kind, saveManifestation: save, load: async () => ({ manifestations, playlists: [] }) } as unknown as LibraryStore;
  return { store, save };
}

const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>();

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const button = (root: ReturnType<typeof create>, text: string) =>
  root.root.findAll((n) => n.type === "button" && n.children.join("") === text)[0];
const text = (root: ReturnType<typeof create>) => root.root.findAll((n) => typeof n.type === "string").map((n) => n.children.filter((c) => typeof c === "string").join("")).join("\n");

async function render(store: LibraryStore, m: Manifestation = M) {
  const onDone = vi.fn();
  let root!: ReturnType<typeof create>;
  act(() => { root = create(React.createElement(DeepenPanel, { m, store, onDone })); });
  await act(async () => { button(root, "Deepen this recording").props.onClick(); });
  return { root, onDone };
}
async function create_(root: ReturnType<typeof create>, label = "Create") {
  await act(async () => { button(root, label).props.onClick(); });
  await flush();
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());
it.each([true, false])("deepens an older variation with original recording present: %s", async (hasRoot) => {
  fetchMock.mockResolvedValueOnce(storedReply(true));
  const older = { ...M, id: "old", parentId: M.id, want: "A boy and girl play in the garden.", lines: ["You see the flowers bloom."] };
  const { store, save } = fakeStore("account", hasRoot ? [M, older] : [older]);
  const { root } = await render(store, older);
  await create_(root);
  const request = JSON.parse(fetchMock.mock.calls[0][1]?.body as string);
  expect(request).toMatchObject({ sourceScript: older.lines[0], want: hasRoot ? M.want : request.focus });
  expect(save.mock.calls[0][0].want).toBe(hasRoot ? M.want : older.want);
});

it("sends the original wish separately from the current script", async () => {
  fetchMock.mockResolvedValueOnce(storedReply(true));
  const { store } = fakeStore("account");
  const { root } = await render(store);
  await create_(root);
  const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
  expect(body.want).toBe(M.want);
  expect(body.sourceScript).toBe("You rise with the morning.");
});

it("keeps the original payload and attempt ID when the library changes before a paid retry", async () => {
  const older = { ...M, id: "old", parentId: M.id, lines: ["You see the flowers bloom."] };
  let library = [M, older];
  const { store } = fakeStore("account");
  store.load = async () => ({ manifestations: library, playlists: [] });
  fetchMock.mockRejectedValueOnce(new Error("lost response")).mockResolvedValueOnce(storedReply(true));
  const { root } = await render(store, older);
  await create_(root);
  library = [older];
  await create_(root, "Try again");
  const first = fetchMock.mock.calls[0][1]!;
  const second = fetchMock.mock.calls[1][1]!;
  expect(second.body).toBe(first.body);
  expect((second.headers as Record<string, string>)["X-Attempt-Id"]).toBe((first.headers as Record<string, string>)["X-Attempt-Id"]);
});

it("sends a full-length script and saves Unicode response lines", async () => {
  const lines = Array.from({ length: 40 }, (_, i) => String(i % 10).repeat(400));
  const returned = ["It’s peaceful — 100% calm", "A literal %20 stays unchanged"];
  const reply = storedReply(true);
  reply.headers.set("X-Script-Lines", JSON.stringify(returned).replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));
  fetchMock.mockResolvedValueOnce(reply);
  const { store, save } = fakeStore("account");
  const { root } = await render(store, { ...M, lines });
  await create_(root);
  const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
  expect(body.want).toBe(M.want);
  expect(body.sourceScript).toBe(lines.join(" "));
  expect(save.mock.calls[0][0].lines).toEqual(returned);
});

it("sends the wish when script lines contain only whitespace", async () => {
  fetchMock.mockResolvedValueOnce(storedReply(true));
  const { store } = fakeStore("account");
  const { root } = await render(store, { ...M, lines: [" ", "\t"] });
  await create_(root);
  const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
  expect(body.want).toBe(M.want);
  expect(body.sourceScript).toBeUndefined();
});

it("explains a fallback before opening the saved recording, including after a save retry", async () => {
  const reply = storedReply(true);
  reply.headers.set("X-Script-Source", "template");
  fetchMock.mockResolvedValueOnce(reply);
  const { store, save } = fakeStore("account");
  save.mockRejectedValueOnce(new Error("save failed"));
  const { root, onDone } = await render(store);
  await create_(root);
  await create_(root, "Try again");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(text(root)).toContain("uses your existing script instead");
  expect(onDone).not.toHaveBeenCalled();
  await act(async () => { button(root, "Open recording").props.onClick(); });
  expect(onDone).toHaveBeenCalledWith(save.mock.calls[1][0].id);
});


it.each([true, false])("shows the voice refusal, with the no-charge confirmation only for creditReturned=%s", async (creditReturned) => {
  const error = "The voice platform cannot record this script.";
  fetchMock.mockResolvedValueOnce(Response.json({ error, code: "not_recordable", creditReturned }, { status: 422 }));
  const { store, save } = fakeStore("account");
  const { root } = await render(store);
  await create_(root);
  expect(text(root)).toContain(error);
  expect(text(root).includes("Your recording balance was restored.")).toBe(creditReturned);
  expect(save).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

describe("AT-2: in-flight state — spinner, message, and disabled form inputs", () => {
  it("shows 'Writing your new script…', a spinner, and disables inputs while the API call is in flight", async () => {
    fetchMock.mockReturnValueOnce(new Promise<Response>(() => {})); // never resolves
    const { store } = fakeStore("account");
    const { root } = await render(store);
    // Initiate Create — setLoading(true) and setMsg happen synchronously before the first await in submit
    await act(async () => { button(root, "Create").props.onClick(); });
    const t = text(root);
    expect(t).toContain("Writing your new script…");
    // Spinner element is rendered (aria-hidden="true" span inside the status div)
    expect(root.root.findAll((n) => n.type === "span" && n.props?.["aria-hidden"] === "true")).toHaveLength(1);
    // Voice select is disabled
    const selects = root.root.findAll((n) => n.type === "select");
    expect(selects.length).toBeGreaterThan(0);
    expect(selects[0].props.disabled).toBe(true);
    // Focus input is disabled
    const inputs = root.root.findAll((n) => n.type === "input");
    expect(inputs.length).toBeGreaterThan(0);
    expect(inputs[0].props.disabled).toBe(true);
  });
});

describe("AT-22: an account library adopts the stored recording by key", () => {
  it("saves {key, url, mime}; the bytes are neither downloaded nor uploaded", async () => {
    fetchMock.mockResolvedValueOnce(storedReply(true));
    const { store, save } = fakeStore("account");
    const { root, onDone } = await render(store);
    await create_(root);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/deepen");
    expect(save).toHaveBeenCalledTimes(1);
    const [variation, audio] = save.mock.calls[0];
    expect(audio).toEqual({ key: KEY, url: AUDIO_URL, mime: "audio/wav" });
    expect(variation.hasAudio).toBe(true);
    expect(variation.parentId).toBe("m1");
    expect(variation.lines).toHaveLength(2);
    expect(onDone).toHaveBeenCalledWith(variation.id);
  });
});

describe("#616: a retry answered with the first try's recording keeps what was recorded", () => {
  it("saves the focus and duration the server names, not the form's edited values", async () => {
    const replay = storedReply(true);
    replay.headers.set("X-Variation-Focus", "I am a natural early riser");
    replay.headers.set("X-Variation-Duration", "3");
    fetchMock.mockResolvedValueOnce(replay);
    const { store, save } = fakeStore("account");
    const { root } = await render(store);
    // The form says something else by now: a 5-minute "I am calm".
    await act(async () => { button(root, "5 min").props.onClick(); });
    const input = root.root.findAll((n) => n.type === "input")[0];
    await act(async () => { input.props.onChange({ target: { value: "I am calm" } }); });
    await create_(root);
    const [variation] = save.mock.calls[0];
    expect(variation.focus).toBe("I am a natural early riser");
    expect(variation.durationMinutes).toBe(3);
    expect(variation.title).toBe("Early light");
  });
});

describe("AT-23: a device library fetches the stream and keeps the bytes", () => {
  it("fetches audioUrl once and saves a Blob", async () => {
    fetchMock.mockResolvedValueOnce(storedReply(false)).mockResolvedValueOnce(audioReply());
    const { store, save } = fakeStore("device");
    const { root } = await render(store);
    await create_(root);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toBe(AUDIO_URL);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][1]).toBeInstanceOf(Blob);
    expect((save.mock.calls[0][1] as Blob).size).toBe(1024);
  });

  it("a failed stream fetch is an error, not an empty recording", async () => {
    fetchMock.mockResolvedValueOnce(storedReply(false)).mockResolvedValueOnce(new Response("{}", { status: 404 }));
    const { store, save } = fakeStore("device");
    const { root } = await render(store);
    await create_(root);
    expect(save).not.toHaveBeenCalled();
    expect(text(root)).toContain("Could not create the variation.");
  });
});

describe("AT-3-web: attempt ID is stable across retries of the same submission", () => {
  it("two submits after a network failure send the same X-Attempt-Id header", async () => {
    fetchMock
      .mockRejectedValueOnce(new Error("network error"))
      .mockResolvedValueOnce(storedReply(true));
    const { store } = fakeStore("account");
    const { root } = await render(store);

    await create_(root);
    // Try again with the same attempt ID.
    await create_(root, "Try again");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const id1 = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    const id2 = (fetchMock.mock.calls[1][1] as RequestInit).headers as Record<string, string>;
    expect(id1["X-Attempt-Id"]).toBeTruthy();
    expect(id1["X-Attempt-Id"]).toBe(id2["X-Attempt-Id"]);
  });
});

describe("AT-3b-web: attempt ID is refreshed after a server-error (refunded) response", () => {
  it("after a 422, the next submit sends a different X-Attempt-Id", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "writer_error", error: "Script failed.", supportCode: "abc123", creditReturned: true }), { status: 422 }))
      .mockResolvedValueOnce(storedReply(true));
    const { store } = fakeStore("account");
    const { root } = await render(store);

    await create_(root);
    // After the 422, the error message should be shown and the button returns to "Create".
    expect(text(root)).toContain("Script failed.");
    await create_(root);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const id1 = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    const id2 = (fetchMock.mock.calls[1][1] as RequestInit).headers as Record<string, string>;
    expect(id1["X-Attempt-Id"]).toBeTruthy();
    expect(id2["X-Attempt-Id"]).toBeTruthy();
    // A fresh ID must be minted: a repeated ID would look like a duplicate to the server.
    expect(id1["X-Attempt-Id"]).not.toBe(id2["X-Attempt-Id"]);
  });
});

describe("unconfirmed refunds retain the attempt ID", () => {
  it("uses a new attempt after the ledger confirms a pending refund", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "refund_pending", error: "Pending.", creditReturned: false }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "attempt_refunded", error: "Refunded." }), { status: 409 }))
      .mockResolvedValueOnce(storedReply(true));
    const { store } = fakeStore("account");
    const { root } = await render(store);
    await create_(root);
    await create_(root, "Try again");
    await create_(root, "Try again");
    const ids = fetchMock.mock.calls.map((call) => ((call[1] as RequestInit).headers as Record<string, string>)["X-Attempt-Id"]);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[1]);
  });

  it.each([
    { code: "refund_pending", creditReturned: false },
    { code: "voice_failed", creditReturned: false },
    { code: "writer_error" },
  ])("reuses the ID after $code, including after cancel and reopen, until refund confirmation", async (failure) => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...failure, error: "Please retry." }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "refund_pending", error: "Still pending.", creditReturned: false }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "writer_error", error: "Returned.", creditReturned: true }), { status: 422 }))
      .mockResolvedValueOnce(storedReply(true));
    const { store } = fakeStore("account");
    const { root } = await render(store);

    await create_(root);
    await act(async () => { button(root, "Cancel").props.onClick(); });
    await act(async () => { button(root, "Deepen this recording").props.onClick(); });
    await create_(root);
    await create_(root, "Try again");
    await create_(root);

    const ids = fetchMock.mock.calls.map(([, init]) => (init!.headers as Record<string, string>)["X-Attempt-Id"]);
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).toBe(ids[0]);
    expect(ids[3]).not.toBe(ids[0]);
  });

  it("does not offer a fresh attempt when a pending refund is followed by an already-used response", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "refund_pending", error: "Pending.", creditReturned: false }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "attempt_already_used", error: "Still pending." }), { status: 409 }))
      .mockResolvedValueOnce(storedReply(true));
    const { store } = fakeStore("account");
    const { root } = await render(store);

    await create_(root);
    await create_(root, "Try again");
    expect(button(root, "Try again anyway")).toBeUndefined();
    await create_(root, "Try again");
    const ids = fetchMock.mock.calls.map(([, init]) => (init!.headers as Record<string, string>)["X-Attempt-Id"]);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).toBe(ids[0]);
  });
});

describe("P2-web: attempt ID cleared after a pending-save success", () => {
  it("reopening the panel after a pending-save success mints a fresh attempt ID", async () => {
    fetchMock.mockResolvedValueOnce(storedReply(true));
    const { store, save } = fakeStore("account");
    save.mockRejectedValueOnce(new Error("Storage full")).mockResolvedValueOnce(undefined);
    const { root } = await render(store);

    // First submit — API succeeds, save fails → panel stays open with error
    await create_(root);
    expect(text(root)).toContain("Storage full");

    // Retry save only — succeeds, panel closes, attemptIdRef cleared (P2 fix)
    await create_(root, "Try again");
    expect(fetchMock).toHaveBeenCalledTimes(1); // no second API call

    // Reopen and submit again — must get a fresh attempt ID
    await act(async () => { button(root, "Deepen this recording").props.onClick(); });
    fetchMock.mockResolvedValueOnce(storedReply(true));
    await create_(root);

    const id1 = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    const id2 = (fetchMock.mock.calls[1][1] as RequestInit).headers as Record<string, string>;
    expect(id1["X-Attempt-Id"]).toBeTruthy();
    expect(id2["X-Attempt-Id"]).toBeTruthy();
    expect(id1["X-Attempt-Id"]).not.toBe(id2["X-Attempt-Id"]);
  });
});

describe("P1-web: 409 attempt_already_used shows library-check message, not 'Try again'", () => {
  it("shows special message and 'Try again anyway'; Try again anyway sends a fresh attempt ID", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ code: "attempt_already_used", error: "This recording request was already received.", supportCode: "abc123" }),
        { status: 409 },
      ))
      .mockResolvedValueOnce(storedReply(true));
    const { store } = fakeStore("account");
    const { root } = await render(store);

    await create_(root);
    const t = text(root);
    expect(t).toContain("We already received this request, but could not confirm it finished");
    expect(button(root, "Try again")).toBeUndefined();
    expect(button(root, "Try again anyway")).toBeDefined();

    const id1 = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    await create_(root, "Try again anyway");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const id2 = (fetchMock.mock.calls[1][1] as RequestInit).headers as Record<string, string>;
    expect(id1["X-Attempt-Id"]).toBeTruthy();
    expect(id2["X-Attempt-Id"]).toBeTruthy();
    expect(id1["X-Attempt-Id"]).not.toBe(id2["X-Attempt-Id"]);
  });
});

describe("P1-web copy: 409 attempt_already_used shows the correct recovery text", () => {
  it("shows 'We received your earlier request' — fails if old library-check copy is used", async () => {
    fetchMock.mockResolvedValueOnce(new Response(
      JSON.stringify({ code: "attempt_already_used", error: "This recording request was already received." }),
      { status: 409 },
    ));
    const { store } = fakeStore("account");
    const { root } = await render(store);
    await create_(root);
    expect(text(root)).toContain("We already received this request, but could not confirm it finished");
    expect(text(root)).not.toContain("already be in your library");
    expect(text(root)).not.toContain("did not arrive");
  });
});

describe("AT-24: a failed save keeps the paid recording and retries only the save", () => {
  it("no variation without audio is written; Try again saves the same recording without a new /api/deepen call", async () => {
    fetchMock.mockResolvedValueOnce(storedReply(true));
    const { store, save } = fakeStore("account");
    save.mockRejectedValueOnce(new Error("Your account has reached its storage limit for recordings."));
    const { root, onDone } = await render(store);
    await create_(root);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls.some(([m]) => m.hasAudio === false)).toBe(false);
    expect(onDone).not.toHaveBeenCalled();
    expect(text(root)).toContain("Your account has reached its storage limit for recordings.");

    await create_(root, "Try again");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][1]).toEqual(save.mock.calls[0][1]);
    expect(save.mock.calls[1][0].id).toBe(save.mock.calls[0][0].id);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe("AT-705-web: web DeepenPanel preselects saved Settings tone (issue #705)", () => {
  // readToneChoice is mocked globally to return "sleep".
  // Fails without the fix: tone stays at DEFAULT_TONE_ID (Calm) because readToneChoice is never called.

  it("sends sleep tone when Settings is set to sleep and recording has no stored tone", async () => {
    fetchMock.mockResolvedValueOnce(storedReply(true));
    const { store } = fakeStore("account");
    const { root } = await render(store);
    await create_(root);
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string) as { tone?: string };
    expect(body.tone).toBe("sleep");
  });

  it("recording-level tone takes precedence over Settings tone", async () => {
    fetchMock.mockResolvedValueOnce(storedReply(true));
    const { store } = fakeStore("account");
    const mWithTone = { ...M, tone: "energetic" as const };
    const onDone = vi.fn();
    let root!: ReturnType<typeof create>;
    act(() => { root = create(React.createElement(DeepenPanel, { m: mWithTone, store, onDone })); });
    await act(async () => { button(root, "Deepen this recording").props.onClick(); });
    await create_(root);
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string) as { tone?: string };
    expect(body.tone).toBe("energetic");
  });
});
