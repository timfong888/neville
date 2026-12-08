import React from "react";
import { Pressable, StyleProp, Text, TextStyle } from "react-native";
import * as Clipboard from "expo-clipboard";

interface Props {
  version: string;
  buildNumber: string;
  sha: string;
  style?: StyleProp<TextStyle>;
  onLongPress?: () => void;
}

export function SettingsFooter({ version, buildNumber, sha, style, onLongPress }: Props) {
  const label = `v${version} (build ${buildNumber}) · ${sha}`;
  return (
    <Pressable
      onPress={() => { Clipboard.setStringAsync(label).catch(() => {}); }}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel="App version — tap to copy"
    >
      <Text style={style}>{label}</Text>
    </Pressable>
  );
}
