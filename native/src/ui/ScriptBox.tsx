import { useRef } from "react";
import { Pressable, Text, TextInput, type TextInputInstance, type TextInputProps, View } from "react-native";
import { useTheme } from "../appearanceContext";

const TAP = 44;

/** A script text box with a faint x that empties it and leaves the cursor in it (#929), or runs `onClear` instead. */
export function ScriptBox({ value, onChangeText, onClear, style, ...input }: TextInputProps & { value: string; onChangeText: (text: string) => void; onClear?: () => void }) {
  const { colors } = useTheme();
  const ref = useRef<TextInputInstance>(null);
  return (
    <View>
      {/* The right padding keeps typed text out from under the x. */}
      <TextInput {...input} ref={ref} value={value} onChangeText={onChangeText} style={[style, { paddingRight: TAP }]} />
      {value && input.editable !== false ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear script"
          onPress={onClear ?? (() => { onChangeText(""); ref.current?.focus(); })}
          style={{ position: "absolute", top: 0, right: 0, width: TAP, height: TAP, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ color: colors.muted, opacity: 0.6, fontSize: 22 }}>×</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
