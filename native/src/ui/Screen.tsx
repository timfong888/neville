import { type ReactNode, useContext } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, type ScrollViewInstance, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { SafeAreaView } from "react-native-safe-area-context";
import { space } from "../theme";
import { useTheme } from "../appearanceContext";

/**
 * The page frame every screen uses: safe area, scroll, one column capped for wide browsers.
 * `footer` stays in sight below the scroll area and rides above the keyboard (#149).
 * `hero` pins content above the scroll area (Option 2 play hero, issue #329).
 * `scrollRef` exposes the inner ScrollView for programmatic scrolling.
 * `onScrollBeginDrag` / `onScrollEndDrag` let callers suppress auto-scroll while the user drags.
 */
export function Screen({ title, children, footer, hero, scrollRef, onScrollBeginDrag, onScrollEndDrag, scrollEnabled = true, fill = false }: {
  title?: string;
  children?: ReactNode;
  footer?: ReactNode;
  /** Content pinned above the scroll area. */
  hero?: ReactNode;
  scrollRef?: React.RefObject<ScrollViewInstance | null>;
  onScrollBeginDrag?: () => void;
  onScrollEndDrag?: () => void;
  /** Disable page scrolling for compact, one-screen player layouts. */
  scrollEnabled?: boolean;
  /** Let a fixed-height child consume the space below a pinned hero. */
  fill?: boolean;
}) {
  // The view measures the keyboard overlap from its parent's top, so a navigation header above it
  // must be added back. It is 0 on the tabs, which show no header.
  const header = useContext(HeaderHeightContext) ?? 0;
  const theme = useTheme();
  return (
    <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={header}>
      <LinearGradient colors={theme.gradients.background} style={s.flex}>
        {/* When a navigation header is above us, it already consumes the top safe-area inset.
            Adding it again produces ~60 px of dead space (issue #566). */}
        <SafeAreaView style={s.flex} edges={header > 0 ? ["left", "right"] : ["top", "left", "right"]}>
          {hero ? <View style={[s.heroWrap, { borderBottomColor: theme.colors.border, backgroundColor: theme.colors.nightRaised }]}>{hero}</View> : null}
          {/* Dragging the page puts the keyboard away; a tap on a button works first time. */}
          <ScrollView ref={scrollRef} scrollEnabled={scrollEnabled} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"} onScrollBeginDrag={onScrollBeginDrag} onScrollEndDrag={onScrollEndDrag}>
            <View style={[s.col, fill && s.fill]}>
              {title ? <Text accessibilityRole="header" style={theme.type.h1}>{title}</Text> : null}
              {children}
            </View>
          </ScrollView>
          {footer ? (
            <View style={[s.footer, { borderTopColor: theme.colors.border, backgroundColor: theme.colors.night }]}>
              <View style={s.col}>{footer}</View>
            </View>
          ) : null}
        </SafeAreaView>
      </LinearGradient>
    </KeyboardAvoidingView>
  );
}

/** An empty screen that names its route. Each Phase 1 screen replaces one of these. */
export function Placeholder({ title, note }: { title: string; note: string }) {
  const { type } = useTheme();
  return (
    <Screen title={title}>
      <Text style={type.muted}>{note}</Text>
    </Screen>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  heroWrap: { borderBottomWidth: 1 },
  page: { flexGrow: 1, padding: space.xl },
  footer: { paddingHorizontal: space.xl, paddingVertical: space.md, borderTopWidth: 1 },
  col: { width: "100%", maxWidth: 640, alignSelf: "center", gap: space.lg },
  fill: { flex: 1, minHeight: 0 },
});
