import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { RerecordFailureFeedback } from "../ui/RerecordFailureFeedback";

jest.mock("@/lib/attemptId", () => ({
  codeRef: (id: string) => (id ?? "").replace(/-/g, "").slice(0, 8).toLowerCase(),
  clipboardText: (attemptId?: string | null, supportCode?: string | null, build = "") => {
    const id = attemptId ?? supportCode ?? "";
    return build ? `Neville ref ${id} 2026 ${build}` : `Neville ref ${id} 2026`;
  },
}));

const mockCopyCode = jest.fn();
jest.mock("../ui/CopyCode", () => ({
  CopyCode: (props: unknown) => {
    mockCopyCode(props);
    const { code, prefix = "Support" } = props as { code: string; prefix?: string };
    const mockReact = require("react");
    const { Text } = require("react-native");
    return mockReact.createElement(Text, { testID: "copy-code" }, `${prefix}: ${code}`);
  },
}));

jest.mock("expo-linear-gradient", () => ({ LinearGradient: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: { warn: "#d00" }, type: { muted: {} } }) }));

beforeEach(() => mockCopyCode.mockClear());

it("offers Edit script when the script cannot be recorded", async () => {
  const onEditScript = jest.fn();
  await render(<RerecordFailureFeedback message="No recording" failCode="not_recordable" supportCode={null} attemptId={null} onEditScript={onEditScript} />);
  fireEvent.press(screen.getByRole("button", { name: "Edit script" }));
  expect(onEditScript).toHaveBeenCalledTimes(1);
});

it("shows a support reference via CopyCode when supportCode is provided", async () => {
  await render(<RerecordFailureFeedback message="No recording" failCode={null} supportCode="sup123" attemptId={null} onEditScript={() => {}} />);
  expect(mockCopyCode).toHaveBeenCalled();
  const call = mockCopyCode.mock.calls[0][0] as { code: string; text: string };
  expect(call.code).toBe("sup123");
  expect(call.text).toContain("sup123");
});

it("shows the recovery hint", async () => {
  await render(<RerecordFailureFeedback message="No recording" hint="Try shorter text" failCode={null} supportCode={null} attemptId={null} onEditScript={() => {}} />);
  expect(screen.getByText("Try shorter text")).toBeTruthy();
});
