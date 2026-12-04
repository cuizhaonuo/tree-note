// 结点大小的本地记忆：手动拖过边框的宽高按笔记记在浏览器里，切换笔记、刷新页面后还在。
//
// 结点 id 每次解析都重新生成，所以用“从根往下的路径 + 结点时间”作键：重新打开同一篇笔记时
// 路径和时间都不变，就能找回原来的大小。路径上换成了别的结点（时间对不上）时不套用，
// 免得把大小安到错误的结点上。大小属于界面状态，不写进 .md 文件。
//
// localStorage 不可用（比如被浏览器禁用）时当作没有记录，不影响正常使用。

import type { TreeNode } from "../core/note";

export interface NodeSizeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface NodeSizes {
  /** 结点 id → 手动设置的宽度。 */
  widths: ReadonlyMap<string, number>;
  /** 结点 id → 手动设置的最低高度。 */
  heights: ReadonlyMap<string, number>;
}

const STORAGE_PREFIX = "tree-note:node-sizes";

/** 每篇笔记、每个用户一份：localStorage 按站点共享，不同账号的同名笔记不能互相套用。 */
export function nodeSizesStorageKey(user: string, fileName: string): string {
  return `${STORAGE_PREFIX}:${user}:${fileName}`;
}

/** 结点 id → 存储用的键。 */
function nodeKeys(root: TreeNode): Map<string, string> {
  const keys = new Map<string, string>();
  const visit = (node: TreeNode, path: readonly number[]) => {
    keys.set(node.id, `${path.join(".")}@${node.time}`);
    node.children.forEach((child, index) => {
      visit(child, [...path, index]);
    });
  };
  visit(root, []);
  return keys;
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function readEntries(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** 读出这篇笔记里手动设置过的大小，按当前解析出的结点 id 返回。 */
export function loadNodeSizes(storage: NodeSizeStorage, storageKey: string, root: TreeNode): NodeSizes {
  const widths = new Map<string, number>();
  const heights = new Map<string, number>();
  let raw: string | null;
  try {
    raw = storage.getItem(storageKey);
  } catch {
    return { widths, heights };
  }
  const entries = readEntries(raw);
  for (const [id, key] of nodeKeys(root)) {
    const entry = entries[key];
    if (!entry || typeof entry !== "object") continue;
    const width = positive((entry as Record<string, unknown>).w);
    const height = positive((entry as Record<string, unknown>).h);
    if (width !== undefined) widths.set(id, width);
    if (height !== undefined) heights.set(id, height);
  }
  return { widths, heights };
}

/** 把当前树里手动设置过的大小写回存储；已经删掉的结点不会留下记录。 */
export function saveNodeSizes(
  storage: NodeSizeStorage,
  storageKey: string,
  root: TreeNode,
  sizes: NodeSizes,
): void {
  const entries: Record<string, { w?: number; h?: number }> = {};
  for (const [id, key] of nodeKeys(root)) {
    const width = sizes.widths.get(id);
    const height = sizes.heights.get(id);
    if (width === undefined && height === undefined) continue;
    entries[key] = {
      ...(width !== undefined ? { w: width } : {}),
      ...(height !== undefined ? { h: height } : {}),
    };
  }
  try {
    storage.setItem(storageKey, JSON.stringify(entries));
  } catch {
    // 存不下就算了：这次打开期间的大小仍然有效。
  }
}

/** 笔记改名后，把记录搬到新文件名下；这样重命名不会丢掉已经调整过的大小。 */
export function moveNodeSizes(storage: NodeSizeStorage, fromKey: string, toKey: string): void {
  try {
    const raw = storage.getItem(fromKey);
    if (raw === null) return;
    storage.setItem(toKey, raw);
    storage.removeItem(fromKey);
  } catch {
    // 存储不可用时什么也做不了，当前打开期间的大小仍然有效。
  }
}

/** 删除笔记后清掉它的记录，免得以后同名的笔记继承旧的大小。 */
export function forgetNodeSizes(storage: NodeSizeStorage, storageKey: string): void {
  try {
    storage.removeItem(storageKey);
  } catch {
    // 同上。
  }
}

/** 浏览器里的存储；被禁用时读不到也写不进去，不抛错。 */
export const browserNodeSizeStorage: NodeSizeStorage = {
  getItem(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // 同上。
    }
  },
  removeItem(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // 同上。
    }
  },
};
