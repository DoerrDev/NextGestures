import assert from "node:assert/strict";
import { test } from "node:test";
import { height, pinAbove, place } from "../src/card/placement.ts";

const rect = (left, top, right, bottom) => ({ left, top, right, bottom });
const work = rect(0, 0, 1920, 1040);
const cursor = [500, 500];
const inside = (a, b) => a.left >= b.left && a.top >= b.top && a.right <= b.right && a.bottom <= b.bottom;
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const layout = (anchor, w, h, side) => place(anchor, work, w, h, 6, side, 60, cursor);

test("prefers above", () => {
  const anchor = rect(100, 500, 400, 520);
  const card = layout(anchor, 300, 100);
  assert.equal(card.side, "above");
  assert.equal(card.rect.bottom, 494);
  assert(!overlaps(card.rect, anchor));
});

test("uses below near the top edge", () => {
  const anchor = rect(100, 20, 400, 40);
  const card = layout(anchor, 300, 100);
  assert.equal(card.side, "below");
  assert(inside(card.rect, work) && !overlaps(card.rect, anchor));
});

test("clamps to the right edge", () => {
  const card = layout(rect(1800, 500, 1900, 520), 400, 100);
  assert(inside(card.rect, work));
  assert.equal(card.rect.right, 1920);
});

test("uses the side of a tall selection", () => {
  const anchor = rect(100, 30, 900, 1000);
  const card = layout(anchor, 400, 300);
  assert.equal(card.side, "right");
  assert(inside(card.rect, work) && !overlaps(card.rect, anchor));
});

test("keeps the same side while the result fits", () => {
  assert.equal(layout(rect(100, 300, 400, 320), 300, 200, "above").side, "above");
});

test("changes side when a growing result no longer fits", () => {
  const card = layout(rect(100, 300, 400, 320), 300, 400, "above");
  assert.equal(card.side, "below");
  assert(inside(card.rect, work));
});

test("caps the result to the available scrolling area", () => {
  const anchor = rect(100, 400, 400, 420);
  const card = layout(anchor, 300, 2000);
  assert.equal(card.side, "right");
  assert(inside(card.rect, work) && !overlaps(card.rect, anchor));
});

test("overlays a full-screen selection", () => {
  const card = layout(work, 300, 200);
  assert.equal(card.side, "overlay");
  assert(inside(card.rect, work));
});

test("keeps the top edge fixed when a completed result shrinks above the selection", () => {
  const anchor = rect(300, 600, 600, 624);
  const loading = layout(anchor, 300, 145);
  const done = layout(anchor, 300, 85, loading.side);
  const pinned = pinAbove(done.rect, done.side, loading.side, loading.rect.top, anchor.top - 6);
  assert.equal(pinned.top, loading.rect.top);
  assert.equal(height(pinned), 85);
  assert(!overlaps(pinned, anchor));
  const expanded = layout(anchor, 300, 200, loading.side);
  assert.equal(pinAbove(expanded.rect, expanded.side, loading.side, loading.rect.top, anchor.top - 6).top,
    expanded.rect.top);
});
