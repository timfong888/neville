import { StyleSheet, View } from "react-native";

export type TransportIconName = "previous" | "play" | "pause" | "next";

/** The Player's transport icons. Drawn, not typed: text glyphs render as grey emoji on iOS. */
export function TransportIcon({ name, color }: { name: TransportIconName; color: string }) {
  const forward = [s.triangle, { borderLeftColor: color }];
  const bar = [s.bar, { backgroundColor: color }];
  return (
    <View testID={`icon-${name}`} style={s.box}>
      {name === "previous" ? <><View style={bar} /><View style={[s.triangle, s.back, { borderRightColor: color }]} /></> : null}
      {name === "play" ? <View style={[forward, s.play]} /> : null}
      {name === "pause" ? <><View style={[bar, s.pauseBar]} /><View style={[bar, s.pauseBar]} /></> : null}
      {name === "next" ? <><View style={forward} /><View style={bar} /></> : null}
    </View>
  );
}

const s = StyleSheet.create({
  box: { width: 22, height: 18, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 2 },
  triangle: { width: 0, height: 0, borderTopWidth: 9, borderBottomWidth: 9, borderLeftWidth: 14, borderTopColor: "transparent", borderBottomColor: "transparent" },
  back: { borderLeftWidth: 0, borderRightWidth: 14 },
  // A triangle's weight sits left of its box; nudge it so it looks centred in the round button.
  play: { borderLeftWidth: 17, marginLeft: 4 },
  bar: { width: 4, height: 18, borderRadius: 2 },
  pauseBar: { width: 6, marginHorizontal: 1 },
});
