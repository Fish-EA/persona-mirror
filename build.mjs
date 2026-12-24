#!/usr/bin/env node
/* Inline CSS + JS + favicon into one portable HTML file: dist/soulprint.html */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(root, "public");
const dist = path.join(root, "dist");

const read = (name) => fs.readFileSync(path.join(pub, name), "utf8");
let html = read("index.html");
const css = read("styles.css");
const questions = read("questions.js");
const engine = read("engine.js");
const voiceStudio = read("voice-studio.js");
const zip = read("zip.js");
const app = read("app.js");
const favicon = fs.readFileSync(path.join(pub, "favicon.svg")).toString("base64");

function mustReplace(source, regex, replacement, label) {
  if (!regex.test(source)) throw new Error("Build failed: could not find " + label);
  return source.replace(regex, () => replacement);
}

html = mustReplace(
  html,
  /<link rel="icon" href="\.\/favicon\.svg" type="image\/svg\+xml">/,
  `<link rel="icon" href="data:image/svg+xml;base64,${favicon}" type="image/svg+xml">`,
  "favicon link"
);
html = mustReplace(
  html,
  /<link rel="stylesheet" href="\.\/styles\.css">/,
  `<style>\n${css}\n</style>`,
  "stylesheet link"
);
html = mustReplace(
  html,
  /<script src="\.\/questions\.js"><\/script>\s*<script src="\.\/engine\.js"><\/script>\s*<script src="\.\/voice-studio\.js"><\/script>\s*<script src="\.\/zip\.js"><\/script>\s*<script src="\.\/app\.js"><\/script>/,
  [questions, engine, voiceStudio, zip, app].map((code) => `<script>\n${code.replace(/<\/script/gi, "<\\/script")}\n</script>`).join("\n"),
  "script tags"
);

fs.mkdirSync(dist, { recursive: true });
const outFile = path.join(dist, "soulprint.html");
fs.writeFileSync(outFile, html, "utf8");
const kb = (Buffer.byteLength(html, "utf8") / 1024).toFixed(1);
console.log(`Built ${path.relative(root, outFile)} (${kb} KB) — one file, no external requests.`);
