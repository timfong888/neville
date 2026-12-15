import React, { type ReactNode, useState } from "react";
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
  // Sortable.Flex positions items absolutely using their measured intrinsic size.
  // width:"100%" on an absolute item resolves against a content-sized wrapper (no explicit
  // width), not the container. Measuring the container and passing an explicit pixel width
  // guarantees every item spans the full container regardless of text length or drag state.
  const [itemWidth, setItemWidth] = useState<number | undefined>(undefined);

  return (
    <View
      style={{ width: "100%" }}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0) setItemWidth(w);
      }}
    >
      <Sortable.Flex
        customHandle
        showDropIndicator
        dropIndicatorStyle={{ height: 2, borderStyle: "solid", borderRadius: 0 }}
        flexDirection="column"
        width="fill"
        gap={gap}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      >
        {items.map((m, index) => (
          <View key={m.id} style={itemWidth !== undefined ? { width: itemWidth } : { width: "100%" }}>
            {renderRow(m, index, <Sortable.Handle><DragHandle /></Sortable.Handle>)}
          </View>
        ))}
      </Sortable.Flex>
    </View>
  );
}
