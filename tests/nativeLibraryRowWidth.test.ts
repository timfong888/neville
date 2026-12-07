// Width tests for Library rows (issue #605).
//
// W-1: rows with very different title lengths both render at full width (rowWrap has width:"100%").
// W-2: a row with no title still renders at full width.

import { describe, expect, it, vi } from "vitest";
import React from "react";
import { act, create } from "react-test-renderer";

vi.mock("react-native", async () => (await import("./helpers/native-screen-mocks")).reactNativeMock);
vi.mock("@/lib/script", async () => (await import("./helpers/native-screen-mocks")).libScriptMock);

import { LibraryRow } from "@/native/src/ui/LibraryRow";
import type { Manifestation } from "@/lib/library/model";

function makeM(title: string): Manifestation {
  return {
    id: "m1",
    title,
    want: "",
    firstName: "",
    lines: ["line1"],
    voiceId: "v1",
    voiceName: "Voice",
    hasAudio: false,
    createdAt: 1000,
    updatedAt: 2000,
  };
}

function rootWidth(renderer: ReturnType<typeof create>): unknown {
  const root = renderer.root;
  const outerView = root.findAll((n) => n.type === "View")[0];
  const style = outerView.props.style as Record<string, unknown>;
  return style.width;
}

describe("W-605: Library rows render at full width regardless of title length", () => {
  it("W-1a: short title row has rowWrap width 100%", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        React.createElement(LibraryRow, {
          m: makeM("Hi"),
          isPlaying: false,
          isPaused: false,
          onPress: vi.fn(),
          onMoveUp: vi.fn(),
          onMoveDown: vi.fn(),
        }),
      );
    });
    expect(rootWidth(renderer)).toBe("100%");
  });

  it("W-1b: long title row has rowWrap width 100%", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        React.createElement(LibraryRow, {
          m: makeM("I am abundantly blessed and divinely favored in all my undertakings"),
          isPlaying: false,
          isPaused: false,
          onPress: vi.fn(),
          onMoveUp: vi.fn(),
          onMoveDown: vi.fn(),
        }),
      );
    });
    expect(rootWidth(renderer)).toBe("100%");
  });

  it("W-2: untitled row has rowWrap width 100%", () => {
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        React.createElement(LibraryRow, {
          m: makeM(""),
          isPlaying: false,
          isPaused: false,
          onPress: vi.fn(),
          onMoveUp: vi.fn(),
          onMoveDown: vi.fn(),
        }),
      );
    });
    expect(rootWidth(renderer)).toBe("100%");
  });
});
