import { useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text } from "react-native";
import * as Clipboard from "expo-clipboard";
import { space } from "../theme";
import { useTheme } from "../appearanceContext";

interface CopyCodeProps {
  /** Short code shown in the UI, e.g. "b56f1666" */
  code: string;
  /** Full text written to the clipboard */
  text: string;
  /** Label prefix shown before the code, default "Support" */
  prefix?: string;
}

/** Writes `text` to the clipboard, calls `setCopied(true)`, and announces "Copied" to screen readers. */
export async function copyCode(text: string, setCopied: (v: boolean) => void): Promise<void> {
  await Clipboard.setStringAsync(text);
  AccessibilityInfo.announceForAccessibility("Copied");
  setCopied(true);
}

/** Inline copy control: tap the row to write `text` to the clipboard. Shows "✓ Copied" for 2 s. */
export function CopyCode({ code, text, prefix = "Support" }: CopyCodeProps) {
  const { colors, type: t } = useTheme();
  const [copied, setCopied] = useState(false);

  const handlePress = async () => {
    await copyCode(text, setCopied);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? "Copied to clipboard" : `${prefix} code ${code} — tap to copy`}
      onPress={() => void handlePress()}
      style={s.row}
    >
      <Text style={[t.muted, s.code]}>{prefix}: {code}</Text>
      <Text
        accessibilityLiveRegion={copied ? "polite" : "none"}
        style={[t.muted, s.chip, { borderColor: colors.line }, copied && { color: colors.muted }]}
      >
        {copied ? "✓ Copied" : "Copy"}
      </Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  code: { fontSize: 12, flex: 1 },
  chip: { fontSize: 12, borderWidth: 1, borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 },
});
