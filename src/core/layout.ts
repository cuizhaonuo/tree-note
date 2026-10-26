// 布局：用 d3-hierarchy 的 tidy tree 算法把树自上而下排开。
//
// 结点宽度默认固定，界面手动调整过的结点从 widths 传入自己的宽度；
// 高度由界面测量后传入（多行文本高度不同，手动调整的高度作为下限）。
// 同一深度的结点排在同一行，行高取这一层最高的结点。
// 兄弟结点从左到右按时间排列。被折叠的结点的后代不参与布局，也不占位置。

import { hierarchy, tree } from "d3-hierarchy";
import { sortedChildren } from "./chronology";
import type { TreeNode } from "./note";

export interface LayoutOptions {
  nodeWidth: number;
  /** 兄弟结点之间的水平间距。 */
  horizontalGap: number;
  /** 相邻两层之间的垂直间距。 */
  verticalGap: number;
  /** 尚未测量到高度的结点使用这个高度。 */
  defaultHeight: number;
}

export interface NodeBox {
  node: TreeNode;
  depth: number;
  /** 左上角坐标，根结点的中心线在 x = 0。 */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Link {
  parent: NodeBox;
  child: NodeBox;
}

export interface TreeLayout {
  boxes: NodeBox[];
  links: Link[];
  /** 所有结点的包围盒。 */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export function layoutTree(
  root: TreeNode,
  heights: ReadonlyMap<string, number>,
  options: LayoutOptions,
  collapsed: ReadonlySet<string>,
  widths: ReadonlyMap<string, number> = new Map(),
): TreeLayout {
  const { nodeWidth, horizontalGap, verticalGap, defaultHeight } = options;
  const heightOf = (node: TreeNode) => heights.get(node.id) ?? defaultHeight;
  const widthOf = (node: TreeNode) => widths.get(node.id) ?? nodeWidth;

  const h = hierarchy(root, (node) => (collapsed.has(node.id) ? undefined : sortedChildren(node)));
  // 用实际宽度决定相邻结点的间距：两个结点的中心至少相距各自宽度的一半再加 horizontalGap。
  // 不同父结点的相邻结点保持 d3 默认的两倍间距，让不同的子树看起来分得开。
  // 行的 y 另行计算，所以 nodeSize 的第二维用 1 占位。
  tree<TreeNode>()
    .nodeSize([1, 1])
    .separation((a, b) => {
      const gap = (widthOf(a.data) + widthOf(b.data)) / 2 + horizontalGap;
      return a.parent === b.parent ? gap : gap * 2;
    })(h);

  const rowHeights: number[] = [];
  h.each((d) => {
    rowHeights[d.depth] = Math.max(rowHeights[d.depth] ?? 0, heightOf(d.data));
  });
  const rowTops: number[] = [];
  let top = 0;
  for (const rowHeight of rowHeights) {
    rowTops.push(top);
    top += rowHeight + verticalGap;
  }

  const boxById = new Map<string, NodeBox>();
  const boxes: NodeBox[] = [];
  h.each((d) => {
    const width = widthOf(d.data);
    const box: NodeBox = {
      node: d.data,
      depth: d.depth,
      x: (d.x ?? 0) - width / 2,
      y: rowTops[d.depth],
      width,
      height: heightOf(d.data),
    };
    boxById.set(d.data.id, box);
    boxes.push(box);
  });

  const links: Link[] = h.links().map(({ source, target }) => ({
    parent: boxById.get(source.data.id)!,
    child: boxById.get(target.data.id)!,
  }));

  const bounds = {
    minX: Math.min(...boxes.map((b) => b.x)),
    minY: 0,
    maxX: Math.max(...boxes.map((b) => b.x + b.width)),
    maxY: Math.max(...boxes.map((b) => b.y + b.height)),
  };

  return { boxes, links, bounds };
}
