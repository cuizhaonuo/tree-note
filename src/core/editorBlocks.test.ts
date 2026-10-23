import { describe, expect, it } from "vitest";
import { insertImageBlocks, serializeEditorBlocks, splitEditorBlocks } from "./editorBlocks";

/** 和界面一样，用一个连续计数器生成块 id。 */
function ids(): () => string {
  let n = 0;
  return () => "b" + ++n;
}

const IMAGE = "![图片](/api/images/a.png)";

describe("splitEditorBlocks", () => {
  it("把独占一行的图片拆成图片块，其余文字合并成文本块", () => {
    const blocks = splitEditorBlocks("第一行\n" + IMAGE + "\n第二行", ids());
    expect(blocks.map((block) => block.kind)).toEqual(["text", "image", "text"]);
    expect(blocks[0]).toMatchObject({ kind: "text", text: "第一行" });
    expect(blocks[1]).toMatchObject({ kind: "image", alt: "图片", src: "/api/images/a.png" });
    expect(blocks[2]).toMatchObject({ kind: "text", text: "第二行" });
  });

  it("和文字混在一行的图片留在文本里，不拆块", () => {
    const blocks = splitEditorBlocks("看这张 " + IMAGE, ids());
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: "text" });
  });

  it("空文本仍然有一个可编辑的文本块", () => {
    const blocks = splitEditorBlocks("", ids());
    expect(blocks).toEqual([{ id: "b1", kind: "text", text: "" }]);
  });

  it("拆块再拼回来，内容完全不变", () => {
    for (const text of ["", "只有文字", "第一行\n第二行", IMAGE, "文字\n" + IMAGE, "a\n\n" + IMAGE + "\nb\n"]) {
      expect(serializeEditorBlocks(splitEditorBlocks(text, ids()))).toBe(text);
    }
  });
});

describe("insertImageBlocks", () => {
  it("在光标处把文本块分成前后两块，图片独占一行", () => {
    const nextId = ids();
    const blocks = splitEditorBlocks("abcdef", nextId);
    const result = insertImageBlocks(blocks, blocks[0].id, 3, 3, [{ alt: "图片", src: "/x.png" }], nextId)!;
    expect(serializeEditorBlocks(result.blocks)).toBe("abc\n![图片](/x.png)\ndef");
  });

  it("在末尾插入时补一个空文本块，光标落在图片后面", () => {
    const nextId = ids();
    const blocks = splitEditorBlocks("abc", nextId);
    const result = insertImageBlocks(blocks, blocks[0].id, 3, 3, [{ alt: "图片", src: "/x.png" }], nextId)!;
    expect(serializeEditorBlocks(result.blocks)).toBe("abc\n![图片](/x.png)");
    const focus = result.blocks.find((block) => block.id === result.focusId);
    expect(focus).toMatchObject({ kind: "text", text: "" });
  });

  it("去掉光标边界上多出来的换行，不产生空行", () => {
    const nextId = ids();
    const blocks = splitEditorBlocks("a\nb", nextId);
    const result = insertImageBlocks(blocks, blocks[0].id, 2, 2, [{ alt: "图片", src: "/x.png" }], nextId)!;
    expect(serializeEditorBlocks(result.blocks)).toBe("a\n![图片](/x.png)\nb");
  });

  it("一次插入多张图片时按顺序排列", () => {
    const nextId = ids();
    const blocks = splitEditorBlocks("a", nextId);
    const result = insertImageBlocks(
      blocks,
      blocks[0].id,
      1,
      1,
      [{ alt: "图片", src: "/1.png" }, { alt: "图片", src: "/2.png" }],
      nextId,
    )!;
    expect(serializeEditorBlocks(result.blocks)).toBe("a\n![图片](/1.png)\n![图片](/2.png)");
  });

  it("找不到文本块时返回 null", () => {
    expect(insertImageBlocks([], "missing", 0, 0, [{ alt: "图片", src: "/x.png" }], ids())).toBeNull();
  });
});
