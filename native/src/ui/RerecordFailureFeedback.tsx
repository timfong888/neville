import { Text, View } from "react-native";
import { Button } from "./Button";
import { CopyCode } from "./CopyCode";
import { codeRef } from "@/lib/attemptId";
import { referenceText } from "../reference";
import { useTheme } from "../appearanceContext";
import { space } from "../theme";

type Props = {
  message: string;
  hint?: string | null;
  failCode?: string | null;
  supportCode?: string | null;
  attemptId?: string | null;
  build?: string;
  onEditScript(): void;
};

/** Recovery actions shared by the recording screen's visible failure state. */
export function RerecordFailureFeedback({ message, hint, failCode, supportCode, attemptId, build, onEditScript }: Props) {
  const { type, colors } = useTheme();
  const reference = supportCode ?? attemptId ?? null;
  return (
    <View style={{ gap: space.sm }}>
      <Text accessibilityLiveRegion="polite" style={[type.muted, { color: colors.warn }]}>{message}</Text>
      {hint ? <Text accessibilityLiveRegion="polite" style={type.muted}>{hint}</Text> : null}
      {failCode === "not_recordable" ? <Button label="Edit script" onPress={onEditScript} /> : null}
      {reference ? <CopyCode code={codeRef(reference)} text={referenceText({ attemptId: attemptId ?? undefined, supportCode: supportCode ?? undefined, build })} /> : null}
    </View>
  );
}
