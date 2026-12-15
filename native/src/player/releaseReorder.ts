export const ROW_HEIGHT = 72;

/** Returns the destination index when a dragged row is released at `dy` pixels below its origin. */
export function computeDropTarget(
  index: number,
  dy: number,
  listLength: number,
  rowHeight: number = ROW_HEIGHT,
): number {
  return Math.max(0, Math.min(listLength - 1, Math.round(index + dy / rowHeight)));
}
