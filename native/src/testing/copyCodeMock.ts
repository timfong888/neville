// Stand-in for CopyCode in jest tests. It records every render's props, so a test can read the
// `text` the real control would write to the clipboard. Use it from a mock factory:
//   jest.mock("../ui/CopyCode", () => require("../testing/copyCodeMock"));
import { createElement } from "react";
import { Text } from "react-native";

export type CopyCodeProps = { code: string; text: string; prefix?: string };

export const mockCopyCode = jest.fn((_: CopyCodeProps) => null);

/** The props of the most recent CopyCode render. */
export const lastCopyCode = (): CopyCodeProps => mockCopyCode.mock.calls[mockCopyCode.mock.calls.length - 1][0];

export function CopyCode(props: CopyCodeProps) {
  mockCopyCode(props);
  return createElement(Text, { testID: "copy-code" }, `${props.prefix ?? "Support"}: ${props.code}`);
}
