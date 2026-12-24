/*
 * Tiny dependency-free ZIP writer (store method, UTF-8 filenames).
 * Enough for packaging WAV/JSON/text voice sample packs in the browser.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SoulprintZip = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const CRC_TABLE = (function () {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function toBytes(data) {
    if (data instanceof Uint8Array) return data;
    if (typeof data === "string") return new TextEncoder().encode(data);
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    throw new Error("ZIP 文件内容必须是字符串、ArrayBuffer 或 Uint8Array");
  }

  /**
   * @param {{name:string,data:Uint8Array|string|ArrayBuffer}[]} files
   * @param {Date} [when]
   * @returns {Uint8Array} a complete ZIP archive
   */
  function makeZip(files, when) {
    const now = when instanceof Date ? when : new Date();
    const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((Math.floor(now.getSeconds() / 2)) & 31);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    let centralSize = 0;

    files.forEach(function (file) {
      const name = String(file.name || "").replace(/\\/g, "/").replace(/^\/+/, "");
      if (!name) throw new Error("ZIP 条目缺少文件名");
      const nameBytes = encoder.encode(name);
      const data = toBytes(file.data);
      const crc = crc32(data);

      const local = new Uint8Array(30 + nameBytes.length);
      const ld = new DataView(local.buffer);
      ld.setUint32(0, 0x04034b50, true);
      ld.setUint16(4, 20, true);
      ld.setUint16(6, 0x0800, true);
      ld.setUint16(8, 0, true);
      ld.setUint16(10, dosTime, true);
      ld.setUint16(12, dosDate, true);
      ld.setUint32(14, crc, true);
      ld.setUint32(18, data.length, true);
      ld.setUint32(22, data.length, true);
      ld.setUint16(26, nameBytes.length, true);
      ld.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      localParts.push(local, data);

      const central = new Uint8Array(46 + nameBytes.length);
      const cd = new DataView(central.buffer);
      cd.setUint32(0, 0x02014b50, true);
      cd.setUint16(4, 20, true);
      cd.setUint16(6, 20, true);
      cd.setUint16(8, 0x0800, true);
      cd.setUint16(10, 0, true);
      cd.setUint16(12, dosTime, true);
      cd.setUint16(14, dosDate, true);
      cd.setUint32(16, crc, true);
      cd.setUint32(20, data.length, true);
      cd.setUint32(24, data.length, true);
      cd.setUint16(28, nameBytes.length, true);
      cd.setUint16(30, 0, true);
      cd.setUint16(32, 0, true);
      cd.setUint16(34, 0, true);
      cd.setUint16(36, 0, true);
      cd.setUint32(38, 0, true);
      cd.setUint32(42, offset, true);
      central.set(nameBytes, 46);
      centralParts.push(central);

      offset += local.length + data.length;
      centralSize += central.length;
    });

    const eocd = new Uint8Array(22);
    const ed = new DataView(eocd.buffer);
    ed.setUint32(0, 0x06054b50, true);
    ed.setUint16(4, 0, true);
    ed.setUint16(6, 0, true);
    ed.setUint16(8, files.length, true);
    ed.setUint16(10, files.length, true);
    ed.setUint32(12, centralSize, true);
    ed.setUint32(16, offset, true);
    ed.setUint16(20, 0, true);

    const all = localParts.concat(centralParts, [eocd]);
    let total = 0;
    all.forEach(function (p) { total += p.length; });
    const out = new Uint8Array(total);
    let pos = 0;
    all.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }

  return { makeZip: makeZip, crc32: crc32 };
});
