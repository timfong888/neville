import React, { type ReactNode } from "react";
import { View } from "react-native";
import { type Manifestation } from "@/lib/library/model";

export type SortableListProps = {
  items: Manifestation[];
  renderRow: (m: Manifestation, index: number) => ReactNode;
  gap?: number;
  onDragStart?: () => void;
  onDragEnd?: (arg: { order: (arr: Manifestation[]) => Manifestation[] }) => void;
};

export function SortableList({ items, renderRow }: SortableListProps) {
  return (
    <>
      {items.map((m, index) => (
        <View key={m.id}>{renderRow(m, index)}</View>
      ))}
    </>
  );
}
