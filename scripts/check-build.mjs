import { access, readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const requiredFiles = [
  "wrangler.toml",
  "public/index.html",
  "public/app.js",
  "public/db.js",
  "public/styles.css",
  "public/sw.js",
  "public/manifest.webmanifest",
  "public/icon.svg",
  "public/terms.html",
  "public/privacy.html",
  "worker/src/index.js",
  "worker/src/session.js"
];

for (const file of requiredFiles) {
  try {
    await access(resolve(file));
  } catch {
    console.error(`[build] 필수 파일을 찾을 수 없습니다: ${file}`);
    process.exitCode = 1;
  }
}
if (process.exitCode) process.exit(process.exitCode);

const wrangler = await readFile("wrangler.toml", "utf8");
if (!wrangler.includes('name = "hoon-ai-animation-studio-shell-v3"')) {
  console.error('[build] wrangler.toml의 Worker 이름이 hoon-ai-animation-studio-shell-v3가 아닙니다.');
  process.exit(1);
}
if (!wrangler.includes('directory = "./public"')) {
  console.error('[build] 정적 자산 경로는 ./public 이어야 합니다. 프로젝트 루트(.)를 지정하면 node_modules가 포함될 수 있습니다.');
  process.exit(1);
}

for (const file of [
  "public/app.js",
  "public/db.js",
  "public/sw.js",
  "worker/src/index.js",
  "worker/src/session.js"
]) {
  const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`[build] JavaScript 문법 검사 실패: ${file}`);
    process.exit(result.status ?? 1);
  }
}

console.log("[build] public 정적 파일 및 Worker 필수 파일 검사 통과");
console.log("[build] JavaScript 문법 검사 통과");
console.log("[build] 정적 파일은 Wrangler가 public/에서 제공하며, 별도 dist 번들은 만들지 않습니다.");
