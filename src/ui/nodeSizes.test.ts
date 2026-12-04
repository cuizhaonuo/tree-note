// 结点大小的本地记忆：用内存里的假存储验证按笔记保存、重新解析后按路径和时间找回、
// 对不上或数据损坏时忽略，以及存储不可用时不影响使用。

import { describe, expect, it } from "vitest";
import type { TreeNode } from "../core/note";
import { forgetNodeSizes, loadNodeSizes, moveNodeSizes, nodeSizesStorageKey, saveNodeSizes } from "./nodeSizes";

function node(id: string, time: string, children: TreeNode[] = []): TreeNode {
  return { id, kind: "event", time, text: id, children };
}

function memoryStore() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

const KEY = nodeSizesStorageKey("alice", "日记.md");

describe("结点大小的本地记忆", () => {
  it("重新解析同一篇笔记后，按路径和时间找回宽高", () => {
    const store = memoryStore();
    const before = node("a", "2026-10-01 09:00", [node("b", "2026-10-01 10:00")]);
    saveNodeSizes(store, KEY, before, {
      widths: new Map([
        ["a", 300],
        ["b", 180],
      ]),
      heights: new Map([["b", 120]]),
    });

    // 重新解析会生成新的 id，路径和时间不变。
    const after = node("x", "2026-10-01 09:00", [node("y", "2026-10-01 10:00")]);
    const sizes = loadNodeSizes(store, KEY, after);

    expect(sizes.widths.get("x")).toBe(300);
    expect(sizes.widths.get("y")).toBe(180);
    expect(sizes.heights.get("y")).toBe(120);
    expect(sizes.heights.has("x")).toBe(false);
  });

  it("不同笔记的同名路径互不影响", () => {
    const store = memoryStore();
    const tree = node("a", "2026-10-01 09:00");
    saveNodeSizes(store, KEY, tree, { widths: new Map([["a", 300]]), heights: new Map() });

    const sizes = loadNodeSizes(store, nodeSizesStorageKey("alice", "另一篇.md"), node("b", "2026-10-01 09:00"));

    expect(sizes.widths.size).toBe(0);
  });

  it("路径上换成了别的结点（时间不同）时不套用旧的大小", () => {
    const store = memoryStore();
    saveNodeSizes(store, KEY, node("a", "2026-10-01 09:00"), {
      widths: new Map([["a", 300]]),
      heights: new Map(),
    });

    const sizes = loadNodeSizes(store, KEY, node("b", "2026-10-02 11:00"));

    expect(sizes.widths.size).toBe(0);
  });

  it("结点被删掉以后再保存，不留下它的记录", () => {
    const store = memoryStore();
    const before = node("a", "2026-10-01 09:00", [node("b", "2026-10-01 10:00")]);
    saveNodeSizes(store, KEY, before, {
      widths: new Map([
        ["a", 300],
        ["b", 180],
      ]),
      heights: new Map(),
    });

    const after = node("a", "2026-10-01 09:00");
    saveNodeSizes(store, KEY, after, { widths: new Map([["a", 300]]), heights: new Map() });

    // 把被删掉的结点重新放回同一个位置，也不应该再找回它的大小。
    const restored = loadNodeSizes(
      store,
      KEY,
      node("a", "2026-10-01 09:00", [node("b", "2026-10-01 10:00")]),
    );
    expect(restored.widths.get("a")).toBe(300);
    expect(restored.widths.has("b")).toBe(false);
  });

  it("存储里是坏数据时当作没有记录", () => {
    const store = memoryStore();
    const tree = node("a", "2026-10-01 09:00");

    store.setItem(KEY, "不是 JSON");
    expect(loadNodeSizes(store, KEY, tree).widths.size).toBe(0);

    store.setItem(KEY, JSON.stringify({ "@2026-10-01 09:00": { w: "300", h: -1 } }));
    const sizes = loadNodeSizes(store, KEY, tree);
    expect(sizes.widths.size).toBe(0);
    expect(sizes.heights.size).toBe(0);
  });

  it("笔记改名后记录跟着搬到新文件名下", () => {
    const store = memoryStore();
    saveNodeSizes(store, KEY, node("a", "2026-10-01 09:00"), {
      widths: new Map([["a", 300]]),
      heights: new Map(),
    });

    const renamed = nodeSizesStorageKey("alice", "日记（新）.md");
    moveNodeSizes(store, KEY, renamed);

    expect(loadNodeSizes(store, renamed, node("b", "2026-10-01 09:00")).widths.get("b")).toBe(300);
    expect(loadNodeSizes(store, KEY, node("b", "2026-10-01 09:00")).widths.size).toBe(0);
  });

  it("删除笔记后清掉记录", () => {
    const store = memoryStore();
    saveNodeSizes(store, KEY, node("a", "2026-10-01 09:00"), {
      widths: new Map([["a", 300]]),
      heights: new Map(),
    });

    forgetNodeSizes(store, KEY);

    expect(store.getItem(KEY)).toBeNull();
  });

  it("localStorage 不可用时不抛错", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    const tree = node("a", "2026-10-01 09:00");

    expect(() => saveNodeSizes(broken, KEY, tree, { widths: new Map([["a", 300]]), heights: new Map() })).not.toThrow();
    expect(() => moveNodeSizes(broken, KEY, `${KEY}:renamed`)).not.toThrow();
    expect(() => forgetNodeSizes(broken, KEY)).not.toThrow();
    expect(loadNodeSizes(broken, KEY, tree).widths.size).toBe(0);
  });
});
