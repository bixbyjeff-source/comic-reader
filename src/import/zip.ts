import { inflateSync } from 'fflate';

// A tiny lazy ZIP reader. It reads only the "central directory" (the file list at
// the end of the archive), then pulls out single entries on demand using
// Blob.slice(). So a 300 MB comic is never loaded into memory all at once.
export interface ZipEntry {
  name: string;
  method: number;
  compSize: number;
  size: number;
  offset: number;
  encrypted: boolean;
}

const utf8 = new TextDecoder('utf-8');

export class ZipFile {
  constructor(private blob: Blob, public entries: ZipEntry[]) {}

  async read(e: ZipEntry): Promise<Uint8Array> {
    if (e.encrypted) throw new Error('This archive is password-protected.');
    const head = new DataView(await this.blob.slice(e.offset, e.offset + 30).arrayBuffer());
    if (head.getUint32(0, true) !== 0x04034b50) throw new Error('Corrupt ZIP (bad entry header).');
    const start = e.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const data = new Uint8Array(await this.blob.slice(start, start + e.compSize).arrayBuffer());
    if (e.method === 0) return data;
    if (e.method === 8) return inflateSync(data);
    throw new Error(`Unsupported ZIP compression method (${e.method}).`);
  }
}

export async function openZip(blob: Blob): Promise<ZipFile> {
  const tailLen = Math.min(blob.size, 65557);
  const tail = await blob.slice(blob.size - tailLen).arrayBuffer();
  const tv = new DataView(tail);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a valid ZIP/CBZ file.');
  const count = tv.getUint16(eocd + 10, true);
  const cdSize = tv.getUint32(eocd + 12, true);
  const cdOffset = tv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('ZIP64 archives are not supported.');

  const cd = await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
  const v = new DataView(cd);
  const entries: ZipEntry[] = [];
  let pos = 0;
  for (let n = 0; n < count && pos + 46 <= cd.byteLength; n++) {
    if (v.getUint32(pos, true) !== 0x02014b50) throw new Error('Corrupt ZIP (bad directory).');
    const flags = v.getUint16(pos + 8, true);
    const nameLen = v.getUint16(pos + 28, true);
    entries.push({
      encrypted: (flags & 1) !== 0,
      method: v.getUint16(pos + 10, true),
      compSize: v.getUint32(pos + 20, true),
      size: v.getUint32(pos + 24, true),
      offset: v.getUint32(pos + 42, true),
      name: utf8.decode(new Uint8Array(cd, pos + 46, nameLen)),
    });
    pos += 46 + nameLen + v.getUint16(pos + 30, true) + v.getUint16(pos + 32, true);
  }
  return new ZipFile(blob, entries);
}
