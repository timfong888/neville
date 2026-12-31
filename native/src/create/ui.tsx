// Shared pieces of the Create screens. Colours and type come from src/theme.ts.
import { Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from "react-native";
import { Link } from "expo-router";
import { gateCard } from "@/lib/createGate";
import { radius, space } from "../theme";
import { useTheme } from "../appearanceContext";

export function Button(p: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; small?: boolean; active?: boolean; style?: StyleProp<ViewStyle> }) {
  const s = useCreateStyles();
  const chipStyle = p.active ? s.chipActive : s.chip;
  const chipTextStyle = p.active ? s.chipActiveText : s.chipText;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: p.active, busy: p.busy }} disabled={p.disabled} onPress={p.onPress} style={[p.small ? chipStyle : s.btn, p.disabled && s.off, p.style]}>
      <Text style={p.small ? chipTextStyle : s.btnText} numberOfLines={p.small ? 1 : undefined} adjustsFontSizeToFit={p.small ? true : undefined} minimumFontScale={p.small ? 0.7 : undefined}>{p.label}</Text>
    </Pressable>
  );
}

/** Shown when the free creations are used up. No prices: purchases come in Phase 3. A signed-in user is not asked to sign up (#164). */
export function Gate({ signedIn }: { signedIn: boolean }) {
  const s = useCreateStyles();
  const card = gateCard(signedIn);
  if (!card) return null;
  return (
    <View style={s.card}>
      <Text style={s.h3}>{card.title}</Text>
      <Text style={s.muted}>{card.body}</Text>
      <Link href={card.link.href} style={s.link}>{card.link.label}</Link>
    </View>
  );
}

export function useCreateStyles() {
  const { colors: C, type } = useTheme();
  return StyleSheet.create({
    h1: type.h1,
    h3: type.h2,
    p: type.body,
    muted: type.muted,
    card: { backgroundColor: C.card, borderColor: C.line, borderWidth: 1, borderRadius: radius.md, padding: space.lg, gap: space.md },
    input: { color: C.text, fontSize: 16, borderColor: C.line, borderWidth: 1, borderRadius: radius.sm, padding: space.md, backgroundColor: C.bg },
    area: { minHeight: 96, textAlignVertical: "top" as const },
    row: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: space.sm, alignItems: "center" as const },
    scriptRow: { flexDirection: "row" as const, flexWrap: "nowrap" as const, gap: space.sm, alignItems: "center" as const },
    btn: { backgroundColor: C.accent, borderRadius: 999, paddingVertical: 14, paddingHorizontal: 20, alignItems: "center" as const },
    btnText: { color: C.accentInk, fontSize: 16, fontWeight: "600" as const },
    chip: { borderColor: C.line, borderWidth: 1, borderRadius: 999, paddingVertical: 7, paddingHorizontal: 12, alignItems: "center" as const },
    chipText: { color: C.text, fontSize: 14 },
    chipActive: { backgroundColor: C.accent, borderColor: C.accent, borderWidth: 1, borderRadius: 999, paddingVertical: 7, paddingHorizontal: 12, alignItems: "center" as const },
    chipActiveText: { color: C.accentInk, fontSize: 14, fontWeight: "600" as const },
    off: { opacity: 0.45 },
    link: { color: C.accentText, fontSize: 16 },
    line: { color: C.muted, fontSize: 14, lineHeight: 20 },
    now: { color: C.text, fontWeight: "600" as const },
    stage: { minHeight: 100, justifyContent: "center" as const, alignItems: "center" as const },
    spoken: { color: C.text, fontSize: 16, lineHeight: 24, textAlign: "center" as const },
  });
}
