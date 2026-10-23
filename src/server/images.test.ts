import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_IMAGE_BYTES, detectImageType, imageMime, isValidImageName, readImage, saveImage } from "./images";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]);
const GIF = new TextEncoder().encode("GIF89a......");
const WEBP = new Uint8Array([...new TextEncoder().encode("RIFF"), 0, 0, 0, 0, ...new TextEncoder().encode("WEBPVP8 ")]);

describe("detectImageType", () => {
  it("recognizes PNG, JPEG, GIF and WebP by their file signatures", () => {
    expect(detectImageType(PNG)).toEqual({ mime: "image/png", ext: "png" });
    expect(detectImageType(JPEG)).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(detectImageType(GIF)).toEqual({ mime: "image/gif", ext: "gif" });
    expect(detectImageType(WEBP)).toEqual({ mime: "image/webp", ext: "webp" });
  });

  it("rejects anything else, including an empty buffer and markup", () => {
    expect(detectImageType(new Uint8Array())).toBeUndefined();
    expect(detectImageType(new TextEncoder().encode("<svg></svg>"))).toBeUndefined();
    expect(detectImageType(new TextEncoder().encode("GIF88a"))).toBeUndefined();
  });
});

describe("image names", () => {
  it("accepts only a content hash plus a supported extension", () => {
    expect(isValidImageName("a".repeat(64) + ".png")).toBe(true);
    expect(isValidImageName("a".repeat(64) + ".jpg")).toBe(true);
    expect(isValidImageName("a".repeat(64) + ".webp")).toBe(true);
    expect(isValidImageName("a".repeat(64) + ".svg")).toBe(false);
    expect(isValidImageName("../" + "a".repeat(64) + ".png")).toBe(false);
    expect(isValidImageName("A".repeat(64) + ".png")).toBe(false);
  });

  it("maps extensions to their MIME type", () => {
    expect(imageMime("x.png")).toBe("image/png");
    expect(imageMime("x.jpg")).toBe("image/jpeg");
    expect(imageMime("x.gif")).toBe("image/gif");
    expect(imageMime("x.webp")).toBe("image/webp");
  });
});

describe("saveImage/readImage", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "tree-note-images-"));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("stores by content hash and reads the exact bytes back", async () => {
    const saved = await saveImage(dir, PNG);
    expect(saved).toMatchObject({ ok: true });
    if (!saved.ok) return;
    expect(saved.name).toMatch(/^[a-f0-9]{64}\.png$/);
    // 原图和它的副本得到同一个文件名。
    expect(await saveImage(dir, PNG.slice())).toEqual(saved);
    expect(await fs.readdir(path.join(dir, "images"))).toEqual([saved.name]);

    const image = await readImage(dir, saved.name);
    expect(image?.mime).toBe("image/png");
    expect(new Uint8Array(image!.bytes)).toEqual(PNG);
  });

  it("refuses unsupported content and files over the size limit", async () => {
    expect(await saveImage(dir, new TextEncoder().encode("plain text"))).toEqual({ ok: false, reason: "unsupported" });

    const huge = new Uint8Array(MAX_IMAGE_BYTES + 1);
    huge.set(PNG);
    expect(await saveImage(dir, huge)).toEqual({ ok: false, reason: "too-large" });
    await expect(fs.readdir(path.join(dir, "images"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("returns undefined for a missing file or an invalid name", async () => {
    expect(await readImage(dir, "a".repeat(64) + ".png")).toBeUndefined();
    expect(await readImage(dir, "../note.md")).toBeUndefined();
  });
});
