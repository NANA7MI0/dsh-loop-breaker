#!/usr/bin/env node
// 一键更新 dsh-loop-breaker：先过版本门，再拉代码、装依赖。
// 用法：node scripts/update.mjs [--check]
//   --check  只检查版本与远端，不拉代码
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");
const CHECK_ONLY = process.argv.includes("--check");

/** 解析版本号，返回可比较的数组；预发布段按字符串比较。 */
function parse(v) {
  const m = String(v).trim().match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || "" };
}

function cmp(a, b) {
  const pa = parse(a), pb = parse(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i];
  }
  // 有预发布段的版本 < 同号正式版；两个预发布按字典序
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

/** 判断 version 是否满足简单范围（>=a <b 或 ^a 或精确）。 */
function satisfies(version, range) {
  const r = String(range || "").trim();
  if (!r) return { ok: true };
  const lower = r.match(/>=\s*([0-9][0-9A-Za-z.\-]*)/);
  const upper = r.match(/<\s*([0-9][0-9A-Za-z.\-]*)/);
  const caret = r.match(/^\^\s*([0-9][0-9A-Za-z.\-]*)/);
  if (lower) {
    const c = cmp(version, lower[1]);
    if (c === null) return { ok: false, why: "无法解析版本或范围" };
    if (c < 0) return { ok: false, why: `需要 >= ${lower[1]}` };
  }
  if (upper) {
    const c = cmp(version, upper[1]);
    if (c === null) return { ok: false, why: "无法解析版本或范围" };
    if (c >= 0) return { ok: false, why: `需要 < ${upper[1]}` };
  }
  if (caret) {
    const c = cmp(version, caret[1]);
    if (c === null) return { ok: false, why: "无法解析版本或范围" };
    if (c < 0) return { ok: false, why: `需要 >= ${caret[1]}` };
  }
  return { ok: true };
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

/** 探测引擎版本：优先 dsh-base，其次 dsh-app 的 runtime 文件。 */
function engineVersion() {
  const candidates = [
    "/opt/dsh/node_modules/@deepseek-ai/dsh-base/package.json",
    path.join(process.env.DSH_HOME || path.join(process.env.HOME || "/root", ".dsh"), "dsh-app", "runtime.json"),
  ];
  for (const p of candidates) {
    const j = readJson(p);
    if (!j) continue;
    if (typeof j.version === "string" && /^\d+\.\d+\.\d+/.test(j.version)) return j.version;
    if (j.engine && typeof j.engine.version === "string") return j.engine.version;
  }
  return null;
}

const pkg = readJson(path.join(REPO, "package.json")) || {};
const range = (pkg.engines && pkg.engines.dsh) || "";
const ev = engineVersion();

console.log("插件 : " + (pkg.name || "dsh-loop-breaker") + "@" + (pkg.version || "?"));
console.log("范围 : engines.dsh = " + (range || "（未声明）"));
console.log("引擎 : " + (ev || "（读不到）"));

// 版本门：读得到引擎版本才拦；读不到就警告后继续（PC 上可能没有 /opt/dsh）。
if (ev) {
  const verdict = satisfies(ev, range);
  if (!verdict.ok) {
    console.error("");
    console.error("✖ 版本门：当前引擎 " + ev + " 不在适配范围（" + range + "）：" + (verdict.why || ""));
    console.error("  这次不更新。等插件发布支持该引擎的版本后，再跑这个脚本。");
    process.exit(1);
  }
} else {
  console.warn("⚠ 读不到引擎版本，跳过版本门（继续更新）");
}

// 有未提交改动就停：git pull 会覆盖它们。
try {
  const st = execFileSync("git", ["-C", REPO, "status", "--porcelain"], { encoding: "utf8" }).trim();
  if (st) {
    console.error("");
    console.error("✖ 仓库有未提交改动，先处理再更新：");
    console.error(st.split("\n").slice(0, 10).map((l) => "  " + l).join("\n"));
    process.exit(1);
  }
} catch (e) {
  console.error("✖ git 不可用：" + String(e.message || e).slice(0, 120));
  process.exit(1);
}

if (CHECK_ONLY) {
  console.log("");
  console.log("✓ 版本门通过；--check 模式，不拉代码。");
  process.exit(0);
}

console.log("");
try {
  const out = execFileSync("git", ["-C", REPO, "pull", "--ff-only"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  console.log(out.trim() || "（git pull 无输出）");
} catch (e) {
  const msg = String((e.stderr || e.message || e)).trim();
  if (/Already up to date/i.test(msg)) console.log("已是最新。");
  else { console.error("✖ git pull 失败：" + msg.slice(0, 300)); process.exit(1); }
}

// 依赖变了才装（package.json 的 mtime 比 node_modules 新）
const pkgMtime = (() => { try { return fs.statSync(path.join(REPO, "package.json")).mtimeMs; } catch { return 0; } })();
const nmMtime = (() => { try { return fs.statSync(path.join(REPO, "node_modules")).mtimeMs; } catch { return 0; } })();
if (pkgMtime > nmMtime) {
  console.log("依赖有更新，执行 npm install …");
  try { execFileSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: REPO, stdio: "inherit" }); }
  catch { console.warn("⚠ npm install 失败，可手动跑一次"); }
}

console.log("");
console.log("✓ 更新完成。重启 App（或让宿主重载 dsh-loop-breaker）后生效。");