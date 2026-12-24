// @vitest-environment happy-dom
// PR 813: a script the voice platform refused is never played. The web Create page
// shows the refusal on the form: no player, no device voice, no general script.
// @ts-expect-error — global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import React from "react";
import { act, create } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: (p: { children?: React.ReactNode }) => p.children ?? null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock("@/app/components/Onboarding", () => ({ Onboarding: () => null, default: () => null }));

const flush = async () => {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

afterEach(() => vi.unstubAllGlobals());

describe("web Create after a refused script", () => {
  it.each([
    [422, "not_recordable", "The voice platform cannot record this script."],
    [502, "voice_failed", "The voice could not be recorded just now."],
    [504, "timeout", "The recording took too long."],
  ])("shows retry with no playback after %s %s", async (status, code, message) => {
    window.localStorage.clear();
    const speak = vi.fn();
    const copy = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
    vi.stubGlobal("speechSynthesis", { speak, cancel: () => undefined, getVoices: () => [], addEventListener: () => undefined, removeEventListener: () => undefined });
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) =>
      String(url) === "/api/manifest"
        ? Response.json({ code, error: message, lines: ["Must never be presented or spoken."] }, { status, headers: { "X-Build": "test-build" } })
        : Response.json({}),
    ));
    const { default: Page } = await import("@/app/page");
    let root!: ReturnType<typeof create>;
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
    expect(window.localStorage.getItem("nv_free")).toBe("2");
    await act(async () => { retry().props.onClick(); });
    await flush();
    expect(requests()).toHaveLength(2);
    expect(JSON.stringify(root.toJSON())).toContain("Keep this, in a voice you choose");
    expect(host("textarea")).toHaveLength(1);
    expect(speak).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });
});
