// 服务器端的笔记库：数据目录下每篇笔记一个 `.md` 文件，文件名由标题生成。

import { createHash } from "node:crypto";
import type { Dirent, Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { noteFileName } from "../core/fileName";
import { IMAGE_DIR } from "./images";

/** 版本号取文件内容的哈希，外部改动（手动拷入、git 恢复）也会被识别为版本变化。 */
export function versionOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export interface NoteEntry {
  name: string;
  lastModified: number;
}

/** 列出目录顶层的所有 `.md` 文件，最近修改的排在前面。 */
export async function listNotes(dir: string): Promise<NoteEntry[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const notes: NoteEntry[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue;
    const stat = await fs.stat(path.join(dir, entry.name));
    notes.push({ name: entry.name, lastModified: stat.mtimeMs });
  }
  return notes.sort((a, b) => b.lastModified - a.lastModified);
}

/** 统计目录顶层 `.md` 文件的个数和总字节数（包括 images/ 里图片的字节数）；目录不存在时都是 0。 */
export async function dirStats(dir: string): Promise<{ count: number; bytes: number }> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { count: 0, bytes: 0 };
    throw error;
  }
  let count = 0;
  let bytes = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue;
    let stat: Stats;
    try {
      stat = await fs.stat(path.join(dir, entry.name));
    } catch (error) {
      // 与并发删除竞态：readdir 后文件被删则跳过
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    count += 1;
    bytes += stat.size;
  }
  bytes += await imageBytes(path.join(dir, IMAGE_DIR));
  return { count, bytes };
}

/** images/ 目录里所有文件的总字节数；目录不存在时是 0。 */
async function imageBytes(dir: string): Promise<number> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  let bytes = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    try {
      bytes += (await fs.stat(path.join(dir, entry.name))).size;
    } catch (error) {
      // 与并发删除竞态：readdir 后文件被删则跳过
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
  return bytes;
}

/** 读取笔记全文；文件不存在时返回 undefined。 */
export async function readNote(dir: string, name: string): Promise<string | undefined> {
  try {
    return await fs.readFile(path.join(dir, name), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** 新建一篇笔记，文件名由标题生成，重名时加 `-2` 等后缀。 */
export async function createNote(dir: string, title: string, text: string): Promise<{ name: string; version: string }> {
  const name = noteFileName(title, await fs.readdir(dir));
  await fs.writeFile(path.join(dir, name), text, "utf8");
  return { name, version: versionOf(text) };
}

/**
 * 写回一篇笔记。给了新标题且文件名变化时，在同一次操作里完成重命名（规则和原来一样）；
 * 只差大小写时直接写回原文件：在不区分大小写的文件系统上新旧是同一个文件，先建后删会把它删掉。
 * 文件不存在时返回 undefined。
 */
export async function writeNote(
  dir: string,
  name: string,
  text: string,
  title?: string,
): Promise<{ name: string; version: string } | undefined> {
  if ((await readNote(dir, name)) === undefined) return undefined;
  if (title !== undefined) {
    const others = (await fs.readdir(dir)).filter((entry) => entry !== name);
    const renamed = noteFileName(title, others);
    if (renamed.toLowerCase() !== name.toLowerCase()) {
      await fs.writeFile(path.join(dir, renamed), text, "utf8");
      await fs.rm(path.join(dir, name));
      return { name: renamed, version: versionOf(text) };
    }
  }
  await fs.writeFile(path.join(dir, name), text, "utf8");
  return { name, version: versionOf(text) };
}

/** 删除一篇笔记；文件不存在时返回 false。 */
export async function deleteNote(dir: string, name: string): Promise<boolean> {
  try {
    await fs.rm(path.join(dir, name));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
