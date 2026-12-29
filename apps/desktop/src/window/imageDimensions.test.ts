import { expect, it } from "vite-plus/test";

import { sourceDimensions } from "./imageDimensions.ts";

const MAX_PIXELS = 1_048_576;
const SOURCE_PNG = Buffer.alloc(24);
Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(SOURCE_PNG);
SOURCE_PNG.writeUInt32BE(1, 16);
SOURCE_PNG.writeUInt32BE(1, 20);

function sourceGif(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(26);
  buffer.write("GIF89a", 0, "ascii");
  buffer.writeUInt16LE(width, 6);
  buffer.writeUInt16LE(height, 8);
  buffer[13] = 0x2c;
  buffer.writeUInt16LE(width, 18);
  buffer.writeUInt16LE(height, 20);
  buffer[23] = 2;
  buffer[25] = 0x3b;
  return buffer;
}

function sourceJpeg(width: number, height: number): Buffer {
  const buffer = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 7, 8, 0, 0, 0, 0]);
  buffer.writeUInt16BE(height, 7);
  buffer.writeUInt16BE(width, 9);
  return buffer;
}

function sourceIco(embedded: Buffer): Buffer {
  const buffer = Buffer.alloc(22 + embedded.byteLength);
  buffer.writeUInt16LE(1, 2);
  buffer.writeUInt16LE(1, 4);
  buffer.writeUInt32LE(embedded.byteLength, 14);
  buffer.writeUInt32LE(22, 18);
  embedded.copy(buffer, 22);
  return buffer;
}

function makeUnsafePng(): Buffer {
  const buffer = Buffer.from(SOURCE_PNG);
  buffer.writeUInt32BE(4096, 16);
  buffer.writeUInt32BE(4096, 20);
  return buffer;
}

it.each([
  ["PNG", SOURCE_PNG, { width: 1, height: 1 }],
  ["GIF", sourceGif(16, 32), { width: 16, height: 32 }],
  ["JPEG", sourceJpeg(16, 32), { width: 16, height: 32 }],
  ["ICO with PNG", sourceIco(SOURCE_PNG), { width: 256, height: 256 }],
])("reads the size of a %s", (_label, buffer, size) => {
  expect(sourceDimensions(buffer, MAX_PIXELS)).toEqual(size);
});

it.each([
  ["GIF", sourceGif(4096, 4096)],
  ["ICO with PNG", sourceIco(makeUnsafePng())],
  ["SVG", Buffer.from('<svg width="1" height="1"/>')],
])("refuses an unsafe or unsupported %s", (_label, buffer) => {
  expect(sourceDimensions(buffer, MAX_PIXELS)).toBeNull();
});
