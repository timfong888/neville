import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { RerecordFailureFeedback } from "../ui/RerecordFailureFeedback";
import { mockCopyCode } from "../testing/copyCodeMock";

jest.mock("../ui/CopyCode", () => require("../testing/copyCodeMock"));
jest.mock("@/lib/library/model", () => ({ newId: () => "00000000-0000-4000-8000-000000000000" }));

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
