// @vitest-environment happy-dom
// AT-811 criteria 2 and 3: on the website, the shown line changes within 150 ms of the voice
// starting it, although the browser reports the position only every 250 ms.
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error — global flag for react-test-renderer
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const item = { id: "r1", title: "Calm", want: "calm", firstName: "", lines: ["first line", "second line"], lineStarts: [0, 0.501], voiceId: "v", voiceName: "V", hasAudio: true, createdAt: 1, updatedAt: 1 };

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: React.ReactNode }) => React.createElement("a", { href }, children) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock("@/app/components/Onboarding", () => ({ Onboarding: () => null, default: () => null }));
vi.mock("@/lib/library/useLibrary", () => ({ resolveStore: async () => ({ getAudio: async () => new Blob(["audio"]) }) }));

import Page from "@/app/page";
import PlaylistPlayer from "@/app/components/PlaylistPlayer";

/** Ten seconds of audio whose `timeupdate` fires every 250 ms. */
class FakeAudio {
  static last: FakeAudio;
  src = "";
  duration = 10;
  volume = 1;
  paused = true;
  ended = false;
  ontimeupdate: (() => void) | null = null;
  onplaying: (() => void) | null = null;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private from = 0;
  private timer?: ReturnType<typeof setInterval>;
  constructor() {
    FakeAudio.last = this;
  }
  get currentTime() {
    return (Date.now() - this.from) / 1000;
  }
  addEventListener() {}
  removeAttribute() {}
  load() {}
  async play() {
    this.paused = false;
    this.from = Date.now();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.ontimeupdate?.(), 250);
  }
  pause() {
    this.paused = true;
    clearInterval(this.timer);
  }
}

const stubBrowser = () => {
  window.localStorage.clear();
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() }));
};
const button = (root: ReactTestRenderer, label: string) =>
  root.root.findAllByType("button").find((b) => b.children.join("").includes(label))!;
/** The line the read-along is showing. */
const shown = (root: ReactTestRenderer) => root.root.find((n) => n.props.className === "line").children.join("");
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AT-811-2: line lag on the web Create page", () => {
  it("shows the second line within 150 ms of the voice starting it", async () => {
    stubBrowser();
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) =>
      String(url) === "/api/manifest"
        ? new Response(new Blob(["audio"]), { headers: { "X-Script": btoa(JSON.stringify(item.lines)), "X-Line-Starts": JSON.stringify(item.lineStarts) } })
        : Response.json({ voices: [] }),
    ));
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(Page)); });
    await act(async () => { root.root.findByType("textarea").props.onChange({ target: { value: "I am calm" } }); });
    await act(async () => { button(root, "Create my manifestation").props.onClick(); });
    await advance(50);
    await act(async () => { button(root, "Play").props.onClick(); });
    await advance(5010 + 150);
    expect(shown(root)).toBe("second line");
    await act(async () => root.unmount());
  });
});

describe("AT-811-3: line lag in the web playlist player", () => {
  it("shows the second line within 150 ms of the voice starting it, and holds it while paused", async () => {
    stubBrowser();
    vi.useFakeTimers();
    let root!: ReactTestRenderer;
    await act(async () => { root = create(React.createElement(PlaylistPlayer, { items: [item] })); });
    await advance(50);
    await act(async () => { button(root, "Play").props.onClick(); });
    await advance(5010 + 150);
    expect(shown(root)).toBe("second line");
    // Paused: no timer of ours keeps reading the position.
    await act(async () => FakeAudio.last.pause());
    await advance(200);
    const read = vi.spyOn(FakeAudio.last, "currentTime", "get");
    await advance(1000);
    expect(read).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });
});
