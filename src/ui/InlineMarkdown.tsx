// 渲染结点文本中的行内 Markdown：**加粗**、[链接](url)、`行内代码`，以及图片 ![说明](url)。
// 只生成 React 元素，不使用 innerHTML。
//
// 图片单独占一行（样式里是 display: block）：结点宽度固定，截图按宽度缩放。
// 图片是异步加载的，加载完成后结点高度会变，所以用 onImageLoad 通知画布重新测量。

import type { ReactNode } from "react";

const INLINE_RE =
  /`([^`\n]+)`|\*\*([^*\n]+?)\*\*|!\[([^\]\n]*)\]\(([^)\s]+)\)|\[([^\]\n]+)\]\(([^)\s]+)\)/g;
const SAFE_URL_RE = /^(https?:|mailto:|\/|\.{0,2}\/|#)/i;

export function InlineMarkdown({ text, onImageLoad }: { text: string; onImageLoad?: () => void }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE_RE)) {
    const index = match.index;
    if (index > last) parts.push(text.slice(last, index));
    const [whole, code, bold, imageAlt, imageSrc, linkText, href] = match;
    if (code !== undefined) {
      parts.push(<code key={index}>{code}</code>);
    } else if (bold !== undefined) {
      parts.push(<strong key={index}>{bold}</strong>);
    } else if (imageSrc !== undefined) {
      if (SAFE_URL_RE.test(imageSrc)) {
        parts.push(
          <img
            key={index}
            className="node-image"
            src={imageSrc}
            alt={imageAlt}
            // 加载完成或失败都可能改变结点高度，都通知画布重新测量。
            onLoad={onImageLoad}
            onError={onImageLoad}
          />,
        );
      } else {
        parts.push(whole);
      }
    } else if (SAFE_URL_RE.test(href)) {
      parts.push(
        <a key={index} href={href} target="_blank" rel="noopener noreferrer">
          {linkText}
        </a>,
      );
    } else {
      parts.push(whole);
    }
    last = index + whole.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}
