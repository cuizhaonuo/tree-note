// 用户上传的图片：按内容哈希存成文件，笔记里用标准的 Markdown 图片语法引用。
//
// 图片放在用户笔记目录下的 images/ 子目录里，文件名是内容的 sha256 加扩展名：
// 同一张图重复粘贴只占一份空间，文件名也天然不会冲突。
// 文件内容不可变，所以可以放心地让浏览器长期缓存。

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/** 笔记目录下存放图片的子目录名。 */
export const IMAGE_DIR = "images";

/** 单张图片的大小上限。 */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** 允许的图片类型：只认内容，不相信请求头里的 Content-Type。 */
type ImageType = { mime: string; ext: string };

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

const IMAGE_NAME_RE = /^[a-f0-9]{64}\.(png|jpg|gif|webp)$/;

/** 根据文件头判断图片类型；不是支持的图片时返回 undefined。 */
export function detectImageType(bytes: Uint8Array): ImageType | undefined {
  const startsWith = (signature: number[], offset = 0) =>
    bytes.length >= offset + signature.length && signature.every((byte, i) => bytes[offset + i] === byte);
  const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", ext: "png" };
  if (startsWith([0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg" };
  if (startsWith(ascii("GIF87a")) || startsWith(ascii("GIF89a"))) return { mime: "image/gif", ext: "gif" };
  if (startsWith(ascii("RIFF")) && startsWith(ascii("WEBP"), 8)) return { mime: "image/webp", ext: "webp" };
  return undefined;
}

/** 校验图片文件名（内容哈希 + 扩展名）；笔记接口不会碰这个目录，路径里也不允许有其它东西。 */
export function isValidImageName(name: string): boolean {
  return IMAGE_NAME_RE.test(name);
}

/** 文件名对应的 MIME 类型；调用前先用 isValidImageName 校验。 */
export function imageMime(name: string): string {
  return MIME_BY_EXT[name.slice(name.lastIndexOf(".") + 1)];
}

export type SaveImageResult =
  | { ok: true; name: string }
  | { ok: false; reason: "too-large" | "unsupported" };

/** 把图片写进用户目录下的 images/；返回文件名，重复上传同一张图得到同一个名字。 */
export async function saveImage(userDir: string, bytes: Uint8Array): Promise<SaveImageResult> {
  if (bytes.byteLength > MAX_IMAGE_BYTES) return { ok: false, reason: "too-large" };
  const type = detectImageType(bytes);
  if (!type) return { ok: false, reason: "unsupported" };

  const name = `${createHash("sha256").update(bytes).digest("hex")}.${type.ext}`;
  const dir = path.join(userDir, IMAGE_DIR);
  await fs.mkdir(dir, { recursive: true });
  // 文件名由内容决定，内容相同就是同一个文件；直接覆盖即可。
  await fs.writeFile(path.join(dir, name), bytes);
  return { ok: true, name };
}

/** 读取一张图片；文件名不合法或文件不存在时返回 undefined。 */
export async function readImage(
  userDir: string,
  name: string,
): Promise<{ bytes: ArrayBuffer; mime: string } | undefined> {
  if (!isValidImageName(name)) return undefined;
  let buffer: Buffer;
  try {
    buffer = await fs.readFile(path.join(userDir, IMAGE_DIR, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  // 只把 Buffer 真正用到的那一段交出去：它的底层 ArrayBuffer 可能更大。
  const bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
  return { bytes, mime: imageMime(name) };
}
