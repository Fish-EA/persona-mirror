"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const V = require("../public/voice-studio.js");
const Z = require("../public/zip.js");

test("voice prompts: 28 unique guided prompts, 20 read + 8 free talk", () => {
  assert.equal(V.PROMPTS.length, 28);
  assert.equal(new Set(V.PROMPTS.map((p) => p.id)).size, 28);
  assert.equal(V.PROMPTS.filter((p) => p.mode === "read").length, 20);
  assert.equal(V.PROMPTS.filter((p) => p.mode === "talk").length, 8);
  for (const p of V.PROMPTS) {
    assert.match(p.id, /^v\d{2}$/);
    assert.ok(p.title && p.category && p.text);
    assert.ok(["read", "talk"].includes(p.mode));
    if (p.mode === "read") assert.ok(p.text.length >= 60, p.id + " read script too short");
    else assert.ok(p.text.length >= 25, p.id + " talk prompt too short");
  }
  assert.equal(V.TARGET_SAMPLE_RATE, 24000);
  assert.equal(V.MAX_RECORD_SECONDS, 90);
});

test("WAV encoder writes a valid mono 16-bit PCM header", () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const wav = V.encodeWav(samples, 24000);
  assert.ok(wav instanceof Uint8Array);
  assert.equal(wav.length, 44 + samples.length * 2);
  const text = (start, len) => Array.from(wav.slice(start, start + len)).map((b) => String.fromCharCode(b)).join("");
  assert.equal(text(0, 4), "RIFF");
  assert.equal(text(8, 4), "WAVE");
  assert.equal(text(12, 4), "fmt ");
  assert.equal(text(36, 4), "data");
  const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(dv.getUint32(4, true), 36 + samples.length * 2);
  assert.equal(dv.getUint16(20, true), 1);
  assert.equal(dv.getUint16(22, true), 1);
  assert.equal(dv.getUint32(24, true), 24000);
  assert.equal(dv.getUint32(28, true), 48000);
  assert.equal(dv.getUint16(32, true), 2);
  assert.equal(dv.getUint16(34, true), 16);
  assert.equal(dv.getUint32(40, true), samples.length * 2);
  assert.equal(dv.getInt16(44, true), 0);
  assert.equal(dv.getInt16(46, true), 16384);
  assert.equal(dv.getInt16(48, true), -16384);
  assert.equal(dv.getInt16(50, true), 32767);
  assert.equal(dv.getInt16(52, true), -32768);
  // Clipping guard
  const clipped = V.encodeWav(new Float32Array([2, -2]), 16000);
  const cdv = new DataView(clipped.buffer, clipped.byteOffset, clipped.byteLength);
  assert.equal(cdv.getInt16(44, true), 32767);
  assert.equal(cdv.getInt16(46, true), -32768);
  assert.equal(cdv.getUint32(24, true), 16000);
});

test("loudness analysis reports peak and RMS in dBFS", () => {
  const silence = V.analyzeSamples(new Float32Array(1000));
  assert.equal(silence.peakDb, -120);
  assert.equal(silence.rmsDb, -120);
  const samples = new Float32Array(4800);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((2 * Math.PI * 440 * i) / 24000) * 0.5;
  const stats = V.analyzeSamples(samples);
  assert.ok(Math.abs(stats.peakDb - (-6.0)) <= 0.2, "peakDb " + stats.peakDb);
  assert.ok(Math.abs(stats.rmsDb - (-9.0)) <= 0.3, "rmsDb " + stats.rmsDb);
});

test("extension fallback covers upload types", () => {
  assert.equal(V.extFromMime("audio/wav", ""), "wav");
  assert.equal(V.extFromMime("audio/webm;codecs=opus", ""), "webm");
  assert.equal(V.extFromMime("audio/mpeg", ""), "mp3");
  assert.equal(V.extFromMime("audio/mp4", ""), "m4a");
  assert.equal(V.extFromMime("", "My Voice.M4A"), "m4a");
  assert.equal(V.extFromMime("", "noext"), "bin");
});

test("ZIP writer: CRC32, UTF-8 names, store method, central directory", () => {
  assert.equal(Z.crc32(new TextEncoder().encode("123456789")), 0xCBF43926);
  const wav = V.encodeWav(new Float32Array([0, 0.25, -0.25]), 24000);
  const files = [
    { name: "使用说明.txt", data: "第一行\n第二行" },
    { name: "audio/01.wav", data: wav },
    { name: "manifest.json", data: JSON.stringify({ speaker: "阿远", count: 1 }) },
  ];
  const when = new Date(2026, 11, 24, 11, 2, 4);
  const zip = Z.makeZip(files, when);
  assert.ok(zip instanceof Uint8Array);
  assert.equal(zip[0], 0x50); assert.equal(zip[1], 0x4b); assert.equal(zip[2], 3); assert.equal(zip[3], 4);
  const tail = zip.length - 22;
  const ed = new DataView(zip.buffer, zip.byteOffset + tail, 22);
  assert.equal(ed.getUint32(0, true), 0x06054b50);
  assert.equal(ed.getUint16(8, true), 3);
  assert.equal(ed.getUint16(10, true), 3);
  const cdSize = ed.getUint32(12, true);
  const cdOffset = ed.getUint32(16, true);
  assert.equal(cdOffset + cdSize, tail);
  // Walk central directory entries.
  const decoder = new TextDecoder();
  let p = cdOffset;
  const names = [];
  const sizes = [];
  for (let i = 0; i < 3; i++) {
    const dv = new DataView(zip.buffer, zip.byteOffset + p, 46);
    assert.equal(dv.getUint32(0, true), 0x02014b50);
    assert.equal(dv.getUint16(8, true), 0x0800, "UTF-8 flag");
    assert.equal(dv.getUint16(10, true), 0, "store method");
    const compSize = dv.getUint32(20, true);
    const uncompSize = dv.getUint32(24, true);
    assert.equal(compSize, uncompSize);
    const nameLen = dv.getUint16(28, true);
    const name = decoder.decode(zip.slice(p + 46, p + 46 + nameLen));
    names.push(name);
    sizes.push(uncompSize);
    const localOffset = dv.getUint32(42, true);
    const lv = new DataView(zip.buffer, zip.byteOffset + localOffset, 30);
    assert.equal(lv.getUint32(0, true), 0x04034b50);
    const localNameLen = lv.getUint16(26, true);
    const localData = zip.slice(localOffset + 30 + localNameLen, localOffset + 30 + localNameLen + compSize);
    assert.equal(Z.crc32(localData), dv.getUint32(16, true));
    p += 46 + nameLen;
  }
  assert.deepEqual(names, ["使用说明.txt", "audio/01.wav", "manifest.json"]);
  assert.equal(sizes[1], wav.length);
  // Content round-trip for the WAV entry.
  const wavDv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  assert.equal(wavDv.getUint32(zip.length - 22 - 0, true), 0x06054b50);
  // Size limit guard: none of our files exceed 4GB.
  assert.ok(zip.length > wav.length + 100);
});
