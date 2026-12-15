// Test/fallback shim — identical to SortableList.native.tsx so vitest resolves
// react-native-sortables through its existing stub alias.
// Metro uses .native.tsx (iOS/Android) and .web.tsx (web) and never reaches this file.
import React, { type ReactNode } from "react";
import { View } from "react-native";
import Sortable from "react-native-sortables";
import { type Manifestation } from "@/lib/library/model";
import { DragHandle } from "./DragHandle";

export type SortableListProps = {
  items: Manifestation[];
  renderRow: (m: Manifestation, index: number, dragHandle?: ReactNode) => ReactNode;
  gap: number;
  onDragStart: () => void;
  onDragEnd: (arg: { order: (arr: Manifestation[]) => Manifestation[] }) => void;
};

export function SortableList({ items, renderRow, gap, onDragStart, onDragEnd }: SortableListProps) {
  return (
    <Sortable.Flex
      customHandle
      showDropIndicator
      dropIndicatorStyle={{ height: 2, borderStyle: "solid", borderRadius: 0 }}
      flexDirection="column"
      gap={gap}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      {items.map((m, index) => (
        <View key={m.id} style={{ width: "100%" }}>
          {renderRow(m, index, <Sortable.Handle><DragHandle /></Sortable.Handle>)}
        </View>
      ))}
    </Sortable.Flex>
  );
}
