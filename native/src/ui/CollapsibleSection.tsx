import { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";

type Props = {
  title: string;
  summary: string;
  children: React.ReactNode | (() => React.ReactNode);
  initiallyOpen?: boolean;
  onClose?: () => void;
  testID?: string;
};

export function CollapsibleSection({ title, summary, children, initiallyOpen = false, onClose, testID }: Props) {
  const [open, setOpen] = useState(initiallyOpen);
  const { colors, type: ty } = useTheme();

  return (
    <View style={[s.wrap, { borderColor: colors.line }]} testID={testID}>
      <TouchableOpacity
        accessibilityRole="button"
        aria-expanded={open}
        accessibilityLabel={`${title}: ${summary}`}
        onPress={() => {
          if (open) onClose?.();
          setOpen(!open);
        }}
        style={[s.header, { backgroundColor: colors.card }]}
      >
        <Text style={[ty.body, s.title]}>{title}</Text>
        <Text style={[ty.muted, s.summary]} numberOfLines={1}>{summary}</Text>
        <Text style={ty.muted}>{open ? "▲" : "▼"}</Text>
      </TouchableOpacity>
      {open ? <View style={[s.body, { backgroundColor: colors.bg }]}>{typeof children === "function" ? children() : children}</View> : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { borderWidth: 1, borderRadius: radius.md, overflow: "hidden", marginBottom: space.sm },
  header: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md },
  title: { fontWeight: "600" },
  summary: { flex: 1, textAlign: "right" },
  body: { padding: space.md, gap: space.md },
});
