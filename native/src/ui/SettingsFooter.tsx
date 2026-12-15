import React, { useState } from "react";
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
  const [copied, setCopied] = useState(false);

  const copy = () => {
    Clipboard.setStringAsync(label)
      .then(() => setCopied(true))
      .catch(() => {});
  };

  return (
    <>
      <Pressable
        onPress={copy}
        onLongPress={onLongPress}
        accessibilityRole="button"
        accessibilityLabel="App version — tap to copy"
      >
        <Text style={style}>{label}</Text>
      </Pressable>
      {copied ? <Text accessibilityLiveRegion="polite" style={style}>Copied</Text> : null}
    </>
  );
}
