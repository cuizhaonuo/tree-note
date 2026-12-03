import { describe, expect, it } from "vitest";
import { parseNote } from "./format";
import { layoutTree, type LayoutOptions, type TreeLayout } from "./layout";
import { findNode, type Note, type TreeNode } from "./note";
import { describeMoveGap, findMoveGap, isUnchangedSpot, moveGaps, type MoveGap } from "./moveTargets";

const LAYOUT: LayoutOptions = {
  nodeWidth: 220,
  horizontalGap: 28,
  verticalGap: 48,
  defaultHeight: 56,
};

const TREE = `# 落点

- [事件 2026-09-30 09:00] 根
  - [事件 2026-09-30 10:00] A
    - [事件 2026-09-30 10:05] A1
  - [事件 2026-09-30 10:10] B
    - [事件 2026-09-30 10:15] B1
  - [事件 2026-09-30 10:20] C
  - [事件 2026-09-30 10:30] D
`;

function open(): Note {
  const result = parseNote(TREE);
  if (!result.ok) throw new Error(result.error.message);
  return result.note;
}

function node(note: Note, text: string): TreeNode {
  const found = findNode(note.root, (n) => n.text === text);
  if (!found) throw new Error(`no node with text ${text}`);
  return found;
}

function layoutOf(note: Note, collapsed: ReadonlySet<string> = new Set()): TreeLayout {
  return layoutTree(note.root, new Map(), LAYOUT, collapsed);
}

function boxOf(layout: TreeLayout, text: string) {
  const box = layout.boxes.find((b) => b.node.text === text);
  if (!box) throw new Error(`no box for ${text}`);
  return box;
}

function gapsFor(note: Note, draggedText: string, collapsed: ReadonlySet<string> = new Set()) {
  const dragged = node(note, draggedText);
  return { dragged, gaps: moveGaps(note.root, layoutOf(note, collapsed), dragged.id, LAYOUT.horizontalGap) };
}

function gapAt(gaps: readonly MoveGap[], parentId: string, index: number): MoveGap {
  const found = gaps.find((gap) => gap.parentId === parentId && gap.index === index);
  if (!found) throw new Error(`no gap for ${parentId} at ${index}`);
  return found;
}

describe("moveGaps", () => {
  it("makes gaps before, between and after the visible children, excluding the dragged node", () => {
    const note = open();
    const { dragged, gaps } = gapsFor(note, "D");
    const layout = layoutOf(note);
    const b = boxOf(layout, "B");
    const c = boxOf(layout, "C");

    const rootGaps = gaps.filter((gap) => gap.parentId === note.root.id);
    expect(rootGaps.map((gap) => gap.index)).toEqual([0, 1, 2, 3]);
    expect(rootGaps.map((gap) => gap.empty)).toEqual([false, false, false, false]);
    expect(rootGaps[2].x).toBe((b.x + b.width + c.x) / 2);
    expect(rootGaps[2].y).toBe(c.y);
    expect(rootGaps[2].height).toBe(LAYOUT.defaultHeight);
    expect(gaps.some((gap) => gap.parentId === dragged.id)).toBe(false);
  });

  it("does not make any gap inside the dragged subtree", () => {
    const note = open();
    const a = node(note, "A");
    const a1 = node(note, "A1");
    const { gaps } = gapsFor(note, "A");
    expect(gaps.every((gap) => gap.parentId !== a.id && gap.parentId !== a1.id)).toBe(true);
    expect(gaps.filter((gap) => gap.parentId === note.root.id).map((gap) => gap.index)).toEqual([0, 1, 2, 3]);
  });

  it("gives a collapsed parent one append target instead of its hidden children", () => {
    const note = open();
    const b = node(note, "B");
    const { gaps } = gapsFor(note, "D", new Set([b.id]));
    const bGaps = gaps.filter((gap) => gap.parentId === b.id);
    expect(bGaps).toHaveLength(1);
    expect(bGaps[0].empty).toBe(true);
    expect(bGaps[0].index).toBe(1);
  });
});

describe("describeMoveGap", () => {
  it("names the siblings around the insertion line", () => {
    const note = open();
    const d = node(note, "D");
    const c = node(note, "C");
    const { gaps } = gapsFor(note, "D");
    expect(describeMoveGap(note.root, gapAt(gaps, note.root.id, 0), d.id)).toBe("插入到「A」之前");
    expect(describeMoveGap(note.root, gapAt(gaps, note.root.id, 1), d.id)).toBe("插入到「A」与「B」之间");
    expect(describeMoveGap(note.root, gapAt(gaps, note.root.id, 2), d.id)).toBe("插入到「B」与「C」之间");
    expect(describeMoveGap(note.root, gapAt(gaps, note.root.id, 3), d.id)).toBe("插入到「C」之后");
    expect(describeMoveGap(note.root, gapAt(gaps, c.id, 0), d.id)).toBe("成为「C」的子结点");
  });
});

describe("isUnchangedSpot", () => {
  it("recognizes the dragged node's current gap and rejects other gaps", () => {
    const note = open();
    const d = node(note, "D");
    const c = node(note, "C");
    const { gaps } = gapsFor(note, "D");
    expect(isUnchangedSpot(note.root, d.id, gapAt(gaps, note.root.id, 3))).toBe(true);
    expect(isUnchangedSpot(note.root, d.id, gapAt(gaps, note.root.id, 2))).toBe(false);
    expect(isUnchangedSpot(note.root, d.id, gapAt(gaps, c.id, 0))).toBe(false);
  });

  it("works for a node at the front", () => {
    const note = open();
    const a = node(note, "A");
    const { gaps } = gapsFor(note, "A");
    expect(isUnchangedSpot(note.root, a.id, gapAt(gaps, note.root.id, 0))).toBe(true);
    expect(isUnchangedSpot(note.root, a.id, gapAt(gaps, note.root.id, 1))).toBe(false);
  });
});

describe("findMoveGap", () => {
  it("hits the nearest gap within the screen-pixel threshold", () => {
    const note = open();
    const { gaps } = gapsFor(note, "D");
    const target = gapAt(gaps, note.root.id, 2);
    expect(findMoveGap(gaps, target.x, target.y + target.height / 2, 1, 36, 24)).toBe(target);
    expect(findMoveGap(gaps, target.x + 50, target.y + target.height / 2, 1, 36, 24)).toBeNull();
    expect(findMoveGap(gaps, target.x, target.y - 10, 1, 36, 24)).toBe(target);
    expect(findMoveGap(gaps, target.x, target.y - 40, 1, 36, 24)).toBeNull();
  });

  it("keeps the threshold in screen pixels when zoomed", () => {
    const note = open();
    const { gaps } = gapsFor(note, "D");
    const target = gapAt(gaps, note.root.id, 2);
    expect(findMoveGap(gaps, target.x + 10, target.y + target.height / 2, 2, 36, 24)).toBe(target);
    expect(findMoveGap(gaps, target.x + 30, target.y + target.height / 2, 2, 36, 24)).toBeNull();
  });
});
