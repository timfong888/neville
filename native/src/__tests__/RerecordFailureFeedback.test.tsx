import React from "react";
import { fireEvent, render } from "@testing-library/react-native";
import { RerecordFailureFeedback } from "../ui/RerecordFailureFeedback";

jest.mock("expo-linear-gradient", () => ({ LinearGradient: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
jest.mock("../appearanceContext", () => ({ useTheme: () => ({ colors: { warn: "#d00" }, type: { muted: {} } }) }));

it("offers Edit script when the script cannot be recorded", async () => {
  const onEditScript = jest.fn();
  const screen = await render(<RerecordFailureFeedback message="No recording" failCode="not_recordable" supportCode={null} attemptId={null} onEditScript={onEditScript} onCopy={() => {}} />);
  fireEvent.press(screen.getByRole("button", { name: "Edit script" }));
  expect(onEditScript).toHaveBeenCalledTimes(1);
});

it("shows and copies a support reference", async () => {
  const onCopy = jest.fn();
  const screen = await render(<RerecordFailureFeedback message="No recording" failCode={null} supportCode="SUP-123" attemptId={null} onEditScript={() => {}} onCopy={onCopy} />);
  expect(screen.getByText("Support: SUP-123")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Copy" }));
  expect(onCopy).toHaveBeenCalledTimes(1);
});

it("shows the recovery hint", async () => {
  const screen = await render(<RerecordFailureFeedback message="No recording" hint="Try shorter text" failCode={null} supportCode={null} attemptId={null} onEditScript={() => {}} onCopy={() => {}} />);
  expect(screen.getByText("Try shorter text")).toBeTruthy();
});
