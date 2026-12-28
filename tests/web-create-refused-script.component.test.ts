// @vitest-environment happy-dom
// PR 813: a script the voice platform refused is never played. The web Create page
// shows the refusal on the form: no player, no device voice, no general script.
// @ts-expect-error — global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import Page from "@/app/page";
import { afterEach, describe, expect, it, vi } from "vitest";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: React.ReactNode }) => React.createElement("a", { href }, children) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/app/components/Onboarding", () => ({ Onboarding: () => null, default: () => null }));

const flush = async () => {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

afterEach(() => vi.unstubAllGlobals());

describe("web Create after a refused script", () => {
  it.each([
    [422, "not_recordable", undefined, "This script cannot be recorded.", true],
    [422, "not_recordable", "writer_refused", "The writing platform refused this wish.", false],
    [422, "not_recordable", "voice_refused", "The voice platform cannot record this script.", false],
    [502, "voice_failed", undefined, "The voice could not be recorded just now.", false],
    [504, "timeout", undefined, "The recording took too long.", false],
    [429, "rate_limited", undefined, "Please try again later.", false],
    [503, "off", undefined, "Recording is switched off.", false],
    [422, "content_policy", undefined, "The script did not pass the content check.", true],
  ] as const)("shows retry with no playback after %s %s (%s)", async (status, code, reason, message, counted) => {
    window.localStorage.clear();
    const speak = vi.fn();
    const copy = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
    vi.stubGlobal("speechSynthesis", { speak, cancel: () => undefined, getVoices: () => [], addEventListener: () => undefined, removeEventListener: () => undefined });
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) =>
      String(url) === "/api/manifest"
        ? Response.json({ code, reason, error: message, lines: ["Must never be presented or spoken."] }, { status, headers: { "X-Build": "test-build" } })
        : Response.json({ voices: [] }),
    ));
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(Page)); });
    const host = (type: string) => root.root.findAll((n) => n.type === type);
    await act(async () => { host("textarea")[0].props.onChange({ target: { value: "I am calm" } }); });
    const createButton = host("button").find((b) => b.children.join("").includes("Create"))!;
    await act(async () => { createButton.props.onClick(); });
    await flush();

    const alert = root.root.findAll((n) => n.props.role === "alert" && typeof n.type === "string");
    expect(alert.some((n) => n.children.includes(message))).toBe(true);
    const labels = host("button").map((b) => b.children.join(""));
    expect(labels.some((l) => l.includes("Play"))).toBe(false);
    expect(labels).toContain("Try again");
    expect(JSON.stringify(root.toJSON())).not.toContain("Must never be presented or spoken.");
    const requests = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === "/api/manifest");
    const aid = (requests()[0][1] as RequestInit).headers as Record<string, string>;
    expect(JSON.stringify(root.toJSON())).toContain(aid["X-Attempt-Id"].replace(/-/g, "").slice(0, 8));
    await act(async () => { host("button").find((b) => b.children.join("") === "Copy")!.props.onClick(); });
    expect(copy).toHaveBeenCalledWith(expect.stringContaining(aid["X-Attempt-Id"]));
    expect(copy).toHaveBeenCalledWith(expect.stringContaining("test-build"));
    await act(async () => { host("textarea")[0].props.onChange({ target: { value: " " } }); });
    const retry = () => host("button").find((b) => b.children.join("") === "Try again")!;
    expect(retry().props.disabled).toBe(true);
    await act(async () => { retry().props.onClick(); });
    expect(requests()).toHaveLength(1);
    await act(async () => { host("textarea")[0].props.onChange({ target: { value: "I am calm" } }); });
    await act(async () => { retry().props.onClick(); });
    await flush();
    expect(requests()).toHaveLength(2);
    expect(window.localStorage.getItem("nv_free")).toBe(counted ? "2" : "0");
    await act(async () => { retry().props.onClick(); });
    await flush();
    expect(requests()).toHaveLength(counted ? 2 : 3);
    expect(JSON.stringify(root.toJSON()).includes("Keep this, in a voice you choose")).toBe(counted);
    expect(host("textarea")).toHaveLength(1);
    expect(speak).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it("returns the free attempt and directs a 401 to sign-in instead of retrying", async () => {
    window.localStorage.clear();
    window.localStorage.setItem("nv_free", "1");
    const fetchMock = vi.fn(async (url: unknown) =>
      String(url) === "/api/manifest"
        ? Response.json({ code: "sign_in_required", error: "Sign in to create a recording." }, { status: 401 })
        : Response.json({ voices: [] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(Page)); });
    const host = (type: string) => root.root.findAll((n) => n.type === type);
    await act(async () => { host("textarea")[0].props.onChange({ target: { value: "I am calm" } }); });
    await act(async () => { host("button").find((b) => b.children.join("").includes("Create"))!.props.onClick(); });
    await flush();

    const requests = () => fetchMock.mock.calls.filter(([url]) => url === "/api/manifest");
    expect(requests()).toHaveLength(1);
    expect(window.localStorage.getItem("nv_free")).toBe("1");
    expect(JSON.stringify(root.toJSON())).toContain("Sign in to create a recording.");

    expect(host("a").find((a) => a.children.join("") === "Sign in")?.props.href).toBe("/account");
    expect(host("button").some((b) => b.children.join("") === "Try again")).toBe(false);
    expect(host("button").find((b) => b.children.join("") === "Create my manifestation")?.props.disabled).toBe(true);
    await act(async () => root.unmount());
  });

  it("retains another tab's counted recording when an attempt fails", async () => {
    window.localStorage.clear();
    const { promise: pending, resolve: finish } = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn((url: unknown) =>
      String(url) === "/api/manifest" ? pending : Promise.resolve(Response.json({ voices: [] })),
    ));
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(Page)); });
    const host = (type: string) => root.root.findAll((n) => n.type === type);
    await act(async () => { host("textarea")[0].props.onChange({ target: { value: "I am calm" } }); });
    await act(async () => { host("button").find((b) => b.children.join("").includes("Create"))!.props.onClick(); });
    expect(window.localStorage.getItem("nv_free")).toBe("1");
    window.localStorage.setItem("nv_free", "2");
    await act(async () => { finish(Response.json({ code: "voice_failed" }, { status: 502 })); });
    await flush();
    expect(window.localStorage.getItem("nv_free")).toBe("1");
    await act(async () => root.unmount());
  });

  it("counts delivered recordings towards the signup gate", async () => {
    window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) =>
      String(url) === "/api/manifest"
        ? new Response(new Blob(["audio"]), { headers: { "X-Script": btoa(JSON.stringify(["You are calm."])) } })
        : Response.json({ voices: [] }),
    ));
    vi.stubGlobal("speechSynthesis", { speak: vi.fn(), cancel: () => undefined, getVoices: () => [], addEventListener: () => undefined, removeEventListener: () => undefined });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() }));
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(Page)); });
    const host = (type: string) => root.root.findAll((n) => n.type === type);
    await act(async () => { host("textarea")[0].props.onChange({ target: { value: "I am calm" } }); });
    await act(async () => { host("button").find((b) => b.children.join("").includes("Create"))!.props.onClick(); });
    await flush();
    expect(window.localStorage.getItem("nv_free")).toBe("1");
    await act(async () => { host("button").find((b) => b.children.join("").includes("Create another"))!.props.onClick(); });
    await act(async () => { host("button").find((b) => b.children.join("").includes("Create"))!.props.onClick(); });
    await flush();
    expect(window.localStorage.getItem("nv_free")).toBe("2");
    expect(JSON.stringify(root.toJSON())).toContain("Keep this, in a voice you choose");
    await act(async () => root.unmount());
  });
});

it("AT-943-3: a refused save shows the account's own reason and stays on the page with the recording", async () => {
  window.localStorage.clear();
  push.mockClear();
  const refusal = "Your account has reached its 200 MB storage limit.";
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    if (String(url) === "/api/manifest") return new Response(new Blob(["audio"]), { headers: { "X-Script": btoa(JSON.stringify(["You are calm."])) } });
    if (String(url).startsWith("/api/account")) return Response.json({ enabled: true, user: { id: "u", name: "", email: "u@x.test", image: null } });
    if (String(url).startsWith("/api/library/")) return Response.json({ error: refusal }, { status: 413 });
    return Response.json({ voices: [] });
  }));
  vi.stubGlobal("speechSynthesis", { speak: vi.fn(), cancel: () => undefined, getVoices: () => [], addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() }));
  let root!: ReactTestRenderer;
  await act(async () => { root = create(React.createElement(Page)); });
  await flush();
  const button = (label: string) => root.root.findAllByType("button").find((b) => b.children.join("") === label)!;
  await act(async () => { root.root.findByType("textarea").props.onChange({ target: { value: "I am calm" } }); });
  await act(async () => { button("Create my manifestation").props.onClick(); });
  await flush();
  await act(async () => { button("Save and open playlist").props.onClick(); });
  await flush();
  expect(JSON.stringify(root.toJSON())).toContain(refusal);
  expect(push).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

describe("Create discloses the account voice before charging", () => {
  it("waits for account metadata, then names the fixed voice instead of offering the picker", async () => {
    window.localStorage.clear();
    const { promise, resolve } = Promise.withResolvers<Response>();
    const fetchMock = vi.fn((url: unknown) => String(url) === "/api/voices" ? promise : Promise.resolve(Response.json({})));
    vi.stubGlobal("fetch", fetchMock);
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(Page)); });
    const button = () => root.root.findAllByType("button").find((b) => b.children.join("") === "Create my manifestation")!;
    await act(async () => { root.root.findByType("textarea").props.onChange({ target: { value: "I am calm" } }); });
    expect(button().props.disabled).toBe(true);
    await act(async () => { button().props.onClick(); });
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/manifest")).toBe(false);
    await act(async () => { resolve(Response.json({ voices: [{ id: "ordinary", name: "Ordinary", generate: true }], voiceRoute: "adult", fixedVoice: { id: "orpheus-tara", name: "Tara" } })); });
    await flush();
    expect(JSON.stringify(root.toJSON())).toContain("Voice fixed for your account: ");
    expect(JSON.stringify(root.toJSON())).toContain("Tara");
    expect(root.root.findAll((n) => n.props.role === "radiogroup" && n.props["aria-label"] === "Voice")).toHaveLength(0);
    expect(button().props.disabled).toBe(false);
    await act(async () => root.unmount());
  });

  it("keeps Create disabled after a failed voice lookup and allows retry", async () => {
    window.localStorage.clear();
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 503 })).mockResolvedValue(Response.json({ voices: [] }));
    vi.stubGlobal("fetch", fetchMock);
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(Page)); });
    await flush();
    const buttons = () => root.root.findAllByType("button");
    await act(async () => { root.root.findByType("textarea").props.onChange({ target: { value: "I am calm" } }); });
    expect(buttons().find((b) => b.children.join("") === "Create my manifestation")!.props.disabled).toBe(true);
    await act(async () => { buttons().find((b) => b.children.join("") === "Retry voice lookup")!.props.onClick(); });
    await flush();
    expect(buttons().find((b) => b.children.join("") === "Create my manifestation")!.props.disabled).toBe(false);
    await act(async () => root.unmount());
  });
});

it("refreshes a stale Create disclosure without an automatic retry or free-attempt loss", async () => {
  window.localStorage.clear();
  const fetcher = vi.fn(async (url: unknown, init?: RequestInit) => {
    if (String(url) !== "/api/manifest") return Response.json({ voices: [] });
    expect(new Headers(init?.headers).get("X-Neville-Disclosed-Voice")).toBe("standard");
    return Response.json({ code: "voice_route_changed", error: "Your voice changed to Tara. Create again to accept it.", fixedVoice: { id: "orpheus-tara", name: "Tara" } }, { status: 409 });
  });
  vi.stubGlobal("fetch", fetcher);
  let root!: ReactTestRenderer;
  await act(async () => { root = create(React.createElement(Page)); });
  await act(async () => { root.root.findByType("textarea").props.onChange({ target: { value: "I am calm" } }); });
  await act(async () => { root.root.findAllByType("button").find(b => b.children.join("") === "Create my manifestation")!.props.onClick(); });
  await flush();
  expect(fetcher.mock.calls.filter(([url]) => url === "/api/manifest")).toHaveLength(1);
  expect(window.localStorage.getItem("nv_free")).toBe("0");
  expect(JSON.stringify(root.toJSON())).toContain("Voice fixed for your account: ");
  expect(JSON.stringify(root.toJSON())).toContain("Tara");
  await act(async () => root.unmount());
});
