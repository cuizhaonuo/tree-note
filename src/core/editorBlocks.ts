// 结点编辑时的分块模型：图片 Markdown 单独占一行，编辑时显示成图片而不是文字。
//
// 一个结点的文本被拆成若干块：文本块可以直接编辑，图片块只显示图片。
// 写回时再拼成原来的 Markdown，所以文件格式不变。

export type EditorBlock =
  | { id: string; kind: "text"; text: string }
  | { id: string; kind: "image"; alt: string; src: string };

const IMAGE_LINE_RE = /^!\[([^\]\n]*)\]\(([^)\s]+)\)$/;
/** 只把可以安全展示的地址当成图片，其它保持原样，和 InlineMarkdown 的规则一致。 */
const SAFE_SRC_RE = /^(https?:|\/|\.{0,2}\/)/i;

/** 从 text 拆出文本块和图片块；一行只有一张图片时才是图片块。 */
export function splitEditorBlocks(text: string, nextId: () => string): EditorBlock[] {
  const blocks: EditorBlock[] = [];
  let lines: string[] = [];
  const flush = () => {
    if (lines.length === 0) return;
    blocks.push({ id: nextId(), kind: "text", text: lines.join("\n") });
    lines = [];
  };

  for (const line of text.split("\n")) {
    const match = IMAGE_LINE_RE.exec(line);
    if (match && SAFE_SRC_RE.test(match[2])) {
      flush();
      blocks.push({ id: nextId(), kind: "image", alt: match[1], src: match[2] });
    } else {
      lines.push(line);
    }
  }
  flush();
  return blocks;
}

/** 把块拼回 Markdown。末尾为了继续输入而补的空文本块不算内容。 */
export function serializeEditorBlocks(blocks: readonly EditorBlock[]): string {
  const parts = blocks.map((block) =>
    block.kind === "text" ? block.text : "![" + block.alt + "](" + block.src + ")",
  );
  const last = blocks.at(-1);
  if (blocks.length > 1 && last?.kind === "text" && last.text === "") parts.pop();
  return parts.join("\n");
}

export interface ImageSpec {
  alt: string;
  src: string;
}

/**
 * 在文本块 blockId 的 [start, end) 处插入图片块。图片独占一行：
 * 光标前后的文字会各自成为文本块，边界上多出来的换行被去掉，避免空行。
 * 返回新的块列表，以及插入后应该聚焦的文本块（图片后面没有文字时在末尾补一个空块）。
 * 找不到文本块时返回 null。
 */
export function insertImageBlocks(
  blocks: readonly EditorBlock[],
  blockId: string,
  start: number,
  end: number,
  images: readonly ImageSpec[],
  nextId: () => string,
): { blocks: EditorBlock[]; focusId: string } | null {
  const index = blocks.findIndex((block) => block.id === blockId && block.kind === "text");
  if (index === -1 || images.length === 0) return null;
  const block = blocks[index] as Extract<EditorBlock, { kind: "text" }>;
  const from = Math.min(Math.max(start, 0), block.text.length);
  const to = Math.min(Math.max(end, from), block.text.length);
  const before = stripTrailingNewline(block.text.slice(0, from));
  const after = stripLeadingNewline(block.text.slice(to));

  const inserted: EditorBlock[] = [];
  if (before !== "") inserted.push({ id: nextId(), kind: "text", text: before });
  for (const image of images) inserted.push({ id: nextId(), kind: "image", alt: image.alt, src: image.src });

  let focusId: string | null = null;
  if (after !== "") {
    const tail: EditorBlock = { id: nextId(), kind: "text", text: after };
    inserted.push(tail);
    focusId = tail.id;
  }

  const next = [...blocks.slice(0, index), ...inserted, ...blocks.slice(index + 1)];
  if (focusId === null) {
    // 后面还有块（比如另一张图片）就找它后面的文本块；都没有就在末尾补一个空块继续输入。
    const following = next.slice(index + inserted.length).find((candidate) => candidate.kind === "text");
    if (following) {
      focusId = following.id;
    } else {
      const tail: EditorBlock = { id: nextId(), kind: "text", text: "" };
      next.push(tail);
      focusId = tail.id;
    }
  }
  return { blocks: next, focusId };
}

function stripTrailingNewline(text: string): string {
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

function stripLeadingNewline(text: string): string {
  return text.startsWith("\n") ? text.slice(1) : text;
}
