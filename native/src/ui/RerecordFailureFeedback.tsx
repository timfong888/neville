import { Text, View } from "react-native";
import { Button } from "./Button";
import { useTheme } from "../appearanceContext";
import { space } from "../theme";

type Props = {
  message: string;
  hint?: string | null;
  failCode?: string | null;
  supportCode?: string | null;
  attemptId?: string | null;
  onEditScript(): void;
  onCopy(): void;
};

/** Recovery actions shared by the recording screen's visible failure state. */
export function RerecordFailureFeedback({ message, hint, failCode, supportCode, attemptId, onEditScript, onCopy }: Props) {
  const { type, colors } = useTheme();
  const reference = supportCode ?? attemptId;
  return (
    <View style={{ gap: space.sm }}>
      <Text accessibilityLiveRegion="polite" style={[type.muted, { color: colors.warn }]}>{message}</Text>
      {hint ? <Text accessibilityLiveRegion="polite" style={type.muted}>{hint}</Text> : null}
      {failCode === "not_recordable" ? <Button label="Edit script" onPress={onEditScript} /> : null}
      {reference ? <View style={{ flexDirection: "row", gap: space.sm, alignItems: "center" }}><Text style={[type.muted, { fontSize: 12, flex: 1 }]}>Support: {reference}</Text><Button small label="Copy" onPress={onCopy} /></View> : null}
    </View>
  );
}
