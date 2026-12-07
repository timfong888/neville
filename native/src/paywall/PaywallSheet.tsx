import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import type { CreditsResponse } from "@/lib/api/client";
import { isBestValue } from "@/lib/paywall";
import { radius, space } from "../theme";
import { useTheme, type ThemeColors, type ThemeType } from "../appearanceContext";
import type { PurchaseClient } from "./types";

export interface PaywallSheetProps {
  credits: CreditsResponse;
  purchaseClient: PurchaseClient;
  onClose: () => void;
  onPurchased: () => void;
}

function packLabel(id: string): string {
  if (id === "pack5") return "Pack of 5";
  if (id === "first_recording") return "First Recording";
  return id.charAt(0).toUpperCase() + id.slice(1);
}

export function PaywallSheet({ credits, purchaseClient, onClose, onPurchased }: PaywallSheetProps) {
  const { colors, type: T } = useTheme();
  const s = makePaywallStyles(colors, T);
  const [buying, setBuying] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rcPrices, setRcPrices] = useState<Record<string, string>>({});

  useEffect(() => {
    purchaseClient.getPrices().then(setRcPrices).catch(() => {});
  }, [purchaseClient]);

  async function handlePurchase(packId: string) {
    setBuying(packId);
    setError(null);
    try {
      const result = await purchaseClient.purchase(packId);
      if (result === "success") {
        onPurchased();
        onClose();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Purchase failed. Please try again.");
    } finally {
      setBuying(null);
    }
  }

  async function handleRestore() {
    setRestoring(true);
    setError(null);
    try {
      await purchaseClient.restore();
      onPurchased();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not restore purchases.");
    } finally {
      setRestoring(false);
    }
  }

  const busy = buying !== null || restoring;

  if (purchaseClient.platform === "web") {
    return (
      <Modal transparent animationType="slide" onRequestClose={onClose}>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <Text style={s.title}>Get recordings in the iOS app</Text>
            <Text style={s.webMessage}>
              Recordings are purchased in the Neville iOS app. Open the app on your iPhone to buy recordings — they will appear here automatically.
            </Text>
            <Pressable style={s.cancel} onPress={onClose} accessibilityRole="button">
              <Text style={s.cancelText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.overlay}>
        <View style={s.sheet}>
          <Text style={s.title}>Get more recordings</Text>
          {credits.packs.map((pack) => {
            const best = isBestValue(pack);
            const isLoading = buying === pack.id;
            const displayPrice = rcPrices[pack.id] ?? pack.price;
            return (
              <Pressable
                key={pack.id}
                style={[s.pack, best && s.packBest]}
                onPress={() => void handlePurchase(pack.id)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`${packLabel(pack.id)}: ${pack.credits} recordings for ${displayPrice}${best ? ", best value" : ""}`}
              >
                <View style={s.packRow}>
                  <View>
                    <Text style={s.packName}>{packLabel(pack.id)}</Text>
                    <Text style={s.packDetail}>{pack.credits} recordings · {displayPrice}</Text>
                  </View>
                  <View style={s.packRight}>
                    {best ? <Text style={s.badge}>Best value</Text> : null}
                    {isLoading ? <ActivityIndicator color={colors.accentInk} /> : null}
                  </View>
                </View>
              </Pressable>
            );
          })}
          {error ? <Text style={s.error}>{error}</Text> : null}
          <Pressable
            style={s.restore}
            onPress={() => void handleRestore()}
            disabled={busy}
            accessibilityRole="button"
          >
            {restoring
              ? <ActivityIndicator color={colors.muted} />
              : <Text style={s.restoreText}>Restore Purchases</Text>
            }
          </Pressable>
          <Pressable style={s.cancel} onPress={onClose} disabled={busy} accessibilityRole="button">
            <Text style={s.cancelText}>Not now</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function makePaywallStyles(colors: ThemeColors, T: ThemeType) {
  return StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "flex-end" as const,
      backgroundColor: colors.overlay,
    },
    sheet: {
      backgroundColor: colors.card,
      borderTopLeftRadius: radius.md,
      borderTopRightRadius: radius.md,
      padding: space.xl,
      gap: space.md,
    },
    title: {
      ...T.h2,
      marginBottom: space.sm,
    },
    pack: {
      backgroundColor: colors.bg,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.line,
      padding: space.md,
    },
    packBest: {
      borderColor: colors.accent,
    },
    packRow: {
      flexDirection: "row" as const,
      justifyContent: "space-between" as const,
      alignItems: "center" as const,
    },
    packName: {
      ...T.body,
    },
    packDetail: {
      ...T.muted,
    },
    packRight: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: space.sm,
    },
    badge: {
      backgroundColor: colors.accent,
      color: colors.accentInk,
      fontSize: 12,
      fontWeight: "600" as const,
      borderRadius: radius.sm,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs,
      overflow: "hidden" as const,
    },
    webMessage: {
      ...T.body,
      color: colors.muted,
      textAlign: "center" as const,
      paddingVertical: space.sm,
    },
    error: {
      color: colors.warn,
      fontSize: 14,
      lineHeight: 20,
    },
    restore: {
      alignItems: "center" as const,
      paddingVertical: space.sm,
    },
    restoreText: {
      ...T.muted,
      textDecorationLine: "underline" as const,
    },
    cancel: {
      alignItems: "center" as const,
      paddingVertical: space.md,
      marginTop: space.sm,
    },
    cancelText: {
      ...T.muted,
    },
  });
}
