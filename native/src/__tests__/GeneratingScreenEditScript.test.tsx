/**
 * Regression test: Edit script must be hidden when onEditScript is not passed.
 * deepen-generating.tsx omits onEditScript when creditReturned is false (uncertain
 * transport failure) so cancelDeepen() cannot discard the only retry path.
 */
import React from "react";
import { render } from "@testing-library/react-native";
import { GeneratingScreen } from "../create/GeneratingScreen";

jest.mock("@/lib/attemptId", () => ({
  newAttemptId: () => "attempt-1",
  codeRef: (id: string) => (id ?? "").replace(/-/g, "").slice(0, 8).toLowerCase(),
  shortRef: (id: string) => {
    const h = (id ?? "").replace(/-/g, "").slice(0, 8).toUpperCase();
    return `${h.slice(0, 4)}-${h.slice(4, 8)}`;
  },
  copyLine: (id: string, build = "") => {
    const t = "2026-12-13T00:00:00.000Z";
    return build ? `Neville ref ${id} ${t} ${build}` : `Neville ref ${id} ${t}`;
  },
  clipboardText: (attemptId?: string | null, supportCode?: string | null, build = "") => {
    const id = attemptId ?? supportCode ?? "";
    const t = "2026-12-13T00:00:00.000Z";
    return build ? `Neville ref ${id} ${t} ${build}` : `Neville ref ${id} ${t}`;
  },
}));

jest.mock("../appearanceContext", () => ({
  useTheme: () => ({
    colors: {
      text: "#fff", card: "#222", line: "#333", accent: "#0af", muted: "#aaa",
      accentInk: "#000", accentFaint: "#0af1", accentText: "#fff",
      night: "#000", nightRaised: "#111", border: "#333", danger: "#f00", blue: "#0af",
    },
    gradients: { action: ["#0af", "#0af"], danger: ["#f00", "#f00"] },
    type: { h2: {}, muted: {} },
  }),
}));

jest.mock("../create/generatingSteps", () => ({
  stepStates: () => [],
  stepStatesOnFail: () => [],
  primaryError: (msg: string) => msg,
}));

jest.mock("../create/WaitingPhrases", () => ({ WaitingPhrases: () => null }));
jest.mock("../create/MagicDust", () => ({ MagicDust: () => null }));
jest.mock("../ui/CopyCode", () => ({ CopyCode: () => null }));

it("Edit script button is hidden when onEditScript is omitted (uncertain failure, creditReturned false)", async () => {
  // onEditScript omitted — deepen-generating.tsx passes undefined when !creditReturned
  const screen = await render(
    <GeneratingScreen
      wish="test"
      making={false}
      failedNote="Transport error"
      creditReturned={false}
      onRetry={() => {}}
    />
  );
  expect(screen.queryByRole("button", { name: "Edit script" })).toBeNull();
});
