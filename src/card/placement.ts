export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type Side = "above" | "below" | "right" | "left" | "overlay";
type Point = readonly [number, number];

export const width = (rect: Bounds) => rect.right - rect.left;
export const height = (rect: Bounds) => rect.bottom - rect.top;

export function place(
  anchor: Bounds,
  work: Bounds,
  wantedWidth: number,
  wantedHeight: number,
  gap: number,
  previous: Side | undefined,
  minHeight: number,
  cursor: Point,
): { side: Side; rect: Bounds } {
  const workWidth = width(work);
  const workHeight = height(work);
  const available: Record<Side, Point> = {
    above: [workWidth, anchor.top - gap - work.top],
    below: [workWidth, work.bottom - anchor.bottom - gap],
    right: [work.right - anchor.right - gap, workHeight],
    left: [anchor.left - gap - work.left, workHeight],
    overlay: [workWidth, workHeight],
  };
  const fits = (side: Side) => {
    const [w, h] = available[side];
    return w >= wantedWidth && h >= wantedHeight;
  };
  const minWidth = Math.min(wantedWidth, Math.floor(workWidth / 3));
  const usable = (side: Side) => {
    const [w, h] = available[side];
    return w >= minWidth && h >= minHeight;
  };
  const area = (side: Side) => {
    const [w, h] = available[side];
    return Math.max(0, Math.min(w, wantedWidth)) * Math.max(0, Math.min(h, wantedHeight));
  };

  const order: Side[] = ["above", "below", "right", "left"];
  let side = previous && fits(previous) ? previous : order.find(fits);
  if (!side) {
    side = previous && previous !== "overlay" && usable(previous)
      ? previous
      : order.filter(usable).reduce<Side>(
        (best, next) => best === "overlay" || area(next) >= area(best) ? next : best, "overlay",
      );
  }
  const [spaceWidth, spaceHeight] = available[side];
  const w = Math.max(1, Math.min(spaceWidth, wantedWidth));
  const h = Math.max(1, Math.min(spaceHeight, wantedHeight));
  const clampX = (x: number) => Math.max(work.left, Math.min(work.right - w, x));
  const clampY = (y: number) => Math.max(work.top, Math.min(work.bottom - h, y));
  const origin: Record<Side, Point> = {
    above: [anchor.left, anchor.top - gap - h],
    below: [anchor.left, anchor.bottom + gap],
    right: [anchor.right + gap, anchor.top],
    left: [anchor.left - gap - w, anchor.top],
    overlay: [cursor[0] + gap * 2, cursor[1] + gap * 3],
  };
  const left = clampX(origin[side][0]);
  const top = clampY(origin[side][1]);
  return { side, rect: { left, top, right: left + w, bottom: top + h } };
}

export function pinAbove(
  rect: Bounds,
  side: Side,
  previous: Side | undefined,
  pinnedTop: number | undefined,
  limit: number,
): Bounds {
  if (side === "above" && previous === "above" && pinnedTop !== undefined &&
      pinnedTop + height(rect) <= limit) {
    return { ...rect, top: pinnedTop, bottom: pinnedTop + height(rect) };
  }
  return rect;
}
