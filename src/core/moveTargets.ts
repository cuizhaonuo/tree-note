// 拖动移动结点的落点：从布局算出可插入的空隙，判断鼠标命中哪个，并给出提示文字。
// 这里只有树和布局坐标，不碰 DOM；界面负责把插入线画出来。
//
// 空隙的 index 是“目标父结点的孩子列表里、去掉被拖动结点之后”的序号。
// moveNode 命令用同一个口径，所以拖到第 index 个空隙就等于命令的 index。

import { sortedChildren } from "./chronology";
import type { TreeLayout } from "./layout";
import { parentMap } from "./navigation";
import { findNode, type TreeNode } from "./note";

/** 可以放下的位置：目标父结点 + 它在孩子里的序号。 */
export interface MoveGap {
  parentId: string;
  index: number;
  /** 树坐标里的插入线中心 x。 */
  x: number;
  /** 插入线顶端 y；没有可见孩子的父结点下面是一个小圆点。 */
  y: number;
  height: number;
  /** 父结点没有可见的孩子：放在它下面，成为它的孩子（追加到末尾）。 */
  empty: boolean;
}

/** 空父结点下面的小圆点离结点底边多远，以及命中区域多高。 */
const EMPTY_GAP_OFFSET = 8;
const EMPTY_GAP_HEIGHT = 22;

/**
 * 所有可插入的位置：每个可见父结点的孩子之间、最前、最后，
 * 以及没有可见孩子的父结点下面。被拖动结点的子树不产生目标。
 */
export function moveGaps(
  root: TreeNode,
  layout: TreeLayout,
  draggedId: string,
  horizontalGap: number,
): MoveGap[] {
  const boxes = new Map(layout.boxes.map((box) => [box.node.id, box]));
  const dragged = findNode(root, (n) => n.id === draggedId);
  if (!dragged) return [];
  const subtree = new Set<string>();
  const collect = (node: TreeNode) => {
    subtree.add(node.id);
    for (const child of node.children) collect(child);
  };
  collect(dragged);

  const gaps: MoveGap[] = [];
  for (const box of layout.boxes) {
    if (subtree.has(box.node.id)) continue;
    const kids = sortedChildren(box.node)
      .filter((child) => child.id !== draggedId && boxes.has(child.id))
      .map((child) => boxes.get(child.id)!);
    if (kids.length === 0) {
      gaps.push({
        parentId: box.node.id,
        index: sortedChildren(box.node).filter((child) => child.id !== draggedId).length,
        x: box.x + box.width / 2,
        y: box.y + box.height + EMPTY_GAP_OFFSET,
        height: EMPTY_GAP_HEIGHT,
        empty: true,
      });
      continue;
    }
    const rowHeight = Math.max(...kids.map((child) => child.height));
    const first = kids[0];
    const last = kids[kids.length - 1];
    gaps.push({
      parentId: box.node.id,
      index: 0,
      x: first.x - horizontalGap / 2,
      y: first.y,
      height: rowHeight,
      empty: false,
    });
    for (let i = 1; i < kids.length; i++) {
      gaps.push({
        parentId: box.node.id,
        index: i,
        x: (kids[i - 1].x + kids[i - 1].width + kids[i].x) / 2,
        y: kids[i].y,
        height: rowHeight,
        empty: false,
      });
    }
    gaps.push({
      parentId: box.node.id,
      index: kids.length,
      x: last.x + last.width + horizontalGap / 2,
      y: last.y,
      height: rowHeight,
      empty: false,
    });
  }
  return gaps;
}

/** 找离鼠标最近的插入线；阈值按屏幕像素给，缩小时不会变得更难点。 */
export function findMoveGap(
  gaps: readonly MoveGap[],
  x: number,
  y: number,
  scale: number,
  hitX: number,
  hitY: number,
): MoveGap | null {
  const maxDx = hitX / (scale || 1);
  const maxDy = hitY / (scale || 1);
  let best: MoveGap | null = null;
  let bestScore = Infinity;
  for (const gap of gaps) {
    const dy = y < gap.y ? gap.y - y : y > gap.y + gap.height ? y - (gap.y + gap.height) : 0;
    if (dy > maxDy) continue;
    const dx = Math.abs(x - gap.x);
    if (dx > maxDx) continue;
    const score = dx + dy * 0.6;
    if (score < bestScore) {
      bestScore = score;
      best = gap;
    }
  }
  return best;
}

/** 插入线对应的提示，例如“插入到「B」与「C」之间”。 */
export function describeMoveGap(root: TreeNode, gap: MoveGap, draggedId: string): string {
  const parent = findNode(root, (n) => n.id === gap.parentId);
  if (!parent) return "";
  const siblings = sortedChildren(parent).filter((child) => child.id !== draggedId);
  if (gap.empty || siblings.length === 0) return "成为「" + shortText(parent.text) + "」的子结点";
  if (gap.index <= 0) return "插入到「" + shortText(siblings[0].text) + "」之前";
  if (gap.index >= siblings.length) return "插入到「" + shortText(siblings[siblings.length - 1].text) + "」之后";
  return "插入到「" + shortText(siblings[gap.index - 1].text) + "」与「" + shortText(siblings[gap.index].text) + "」之间";
}

/** 拖回原来的位置时不改时间，也不记撤销。 */
export function isUnchangedSpot(root: TreeNode, draggedId: string, gap: MoveGap): boolean {
  const oldParent = parentMap(root).get(draggedId);
  if (!oldParent || oldParent.id !== gap.parentId) return false;
  return sortedChildren(oldParent).findIndex((child) => child.id === draggedId) === gap.index;
}

function shortText(text: string): string {
  const first = text.split("\n")[0] || "（空结点）";
  return first.length > 18 ? first.slice(0, 18) + "…" : first;
}
