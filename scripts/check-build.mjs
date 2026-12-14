import { access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const requiredFiles = ["index.html","app.js","db.js","styles.css","sw.js","manifest.webmanifest","wrangler.toml","worker/src/index.js","worker/src/session.js"];
for (const file of requiredFiles) {
  try { await access(resolve(file)); }
  catch { console.error(`[build] 필수 파일을 찾을 수 없습니다: ${file}`); process.exitCode = 1; }
}
if (process.exitCode) process.exit(process.exitCode);

for (const file of ["app.js","db.js","sw.js","worker/src/index.js","worker/src/session.js"]) {
  const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
  if (result.status !== 0) { console.error(`[build] JavaScript 문법 검사 실패: ${file}`); process.exit(result.status ?? 1); }
}
console.log("[build] 필수 파일 및 JavaScript 문법 검사 통과");
console.log("[build] 별도 dist 번들을 만들지 않으며, 실제 Worker 배포는 Wrangler가 수행합니다.");
