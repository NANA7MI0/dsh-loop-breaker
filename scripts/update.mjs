#!/usr/bin/env node
// 一键安装 / 更新 dsh-loop-breaker：先过版本门，再从 GitHub Release 取最新包装进 profile。
// 不依赖 git；只要有 node 和 dsh 命令即可。
// 用法：node scripts/update.mjs [--check] [--profile web]
//   --check  只做版本门与「最新版是多少」的检查，不下载、不安装
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const CHECK_ONLY = args.includes("--check");
const profileIdx = args.indexOf("--profile");
const PROFILE = profileIdx >= 0 && args[profileIdx + 1] ? args[profileIdx + 1] : "web";
const REPO = "NANA7MI0/dsh-loop-breaker";

/** 解析版本号；预发布段按字符串比较。 */
function parse(v) {
  const m = String(v).trim().match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || "" };
}
function cmp(a, b) {
  const pa = parse(a), pb = parse(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i];
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}
function satisfies(version, range) {
  const r = String(range || "").trim();
  if (!r) return { ok: true };
  const lower = r.match(/>=\s*([0-9][0-9A-Za-z.\-]*)/);
  const upper = r.match(/<\s*([0-9][0-9A-Za-z.\-]*)/);
  const caret = r.match(/^\^\s*([0-9][0-9A-Za-z.\-]*)/);
  if (lower) { const c = cmp(version, lower[1]); if (c === null) return { ok: false, why: "无法解析版本" }; if (c < 0) return { ok: false, why: `需要 >= ${lower[1]}` }; }
  if (upper) { const c = cmp(version, upper[1]); if (c === null) return { ok: false, why: "无法解析版本" }; if (c >= 0) return { ok: false, why: `需要 < ${upper[1]}` }; }
  if (caret) { const c = cmp(version, caret[1]); if (c === null) return { ok: false, why: "无法解析版本" }; if (c < 0) return { ok: false, why: `需要 >= ${caret[1]}` }; }
  return { ok: true };
}
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } }

/** 引擎版本：优先 dsh-base，其次 runtime.json。 */
function engineVersion() {
  const home = process.env.DSH_HOME || path.join(process.env.HOME || "/root", ".dsh");
  for (const p of ["/opt/dsh/node_modules/@deepseek-ai/dsh-base/package.json", path.join(home, "dsh-app", "runtime.json")]) {
    const j = readJson(p);
    if (!j) continue;
    if (typeof j.version === "string" && /^\d+\.\d+\.\d+/.test(j.version)) return j.version;
    if (j.engine && typeof j.engine.version === "string") return j.engine.version;
  }
  return null;
}

const pkg = readJson(path.join(process.cwd(), "package.json")) || readJson(new URL("../package.json", import.meta.url)) || {};
const range = (pkg.engines && pkg.engines.dsh) || "";
const ev = engineVersion();

console.log("插件 : " + (pkg.name || "dsh-loop-breaker") + "@" + (pkg.version || "?"));
console.log("范围 : engines.dsh = " + (range || "（未声明）"));
console.log("引擎 : " + (ev || "（读不到）"));

// 版本门
if (ev) {
  const verdict = satisfies(ev, range);
  if (!verdict.ok) {
    console.error("");
    console.error("✖ 版本门：当前引擎 " + ev + " 不在适配范围（" + range + "）：" + (verdict.why || ""));
    console.error("  这次不安装。等插件发布支持该引擎的版本后，再跑这个脚本。");
    process.exit(1);
  }
} else {
  console.warn("⚠ 读不到引擎版本，跳过版本门（继续）");
}

// 查最新 Release。GitHub 对匿名 API 限流很紧（403），有 token 就用 token。
function ghToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  const home = process.env.DSH_HOME || path.join(process.env.HOME || "/root", ".dsh");
  try { return fs.readFileSync(path.join(home, "gh-token"), "utf8").trim(); } catch { return ""; }
}
const token = ghToken();
const ghHeaders = { Accept: "application/vnd.github+json", "User-Agent": "dsh-loop-breaker-updater" };
if (token) ghHeaders.Authorization = "token " + token;

let latest = null;
try {
  const res = await fetch("https://api.github.com/repos/" + REPO + "/releases/latest", { headers: ghHeaders });
  if (!res.ok) throw new Error("HTTP " + res.status);
  latest = await res.json();
} catch (e) {
  // 匿名被限流时退一步：用 latest 页面的重定向拿版本号（不需要 API）。
  try {
    const res = await fetch("https://github.com/" + REPO + "/releases/latest", { redirect: "follow" });
    const m = res.url.match(/\/tag\/v?([0-9][0-9A-Za-z.\-]*)$/);
    if (!m) throw new Error("拿不到版本号");
    const v = m[1];
    latest = { tag_name: "v" + v, assets: [{ name: "dsh-loop-breaker-" + v + ".tgz", browser_download_url: "https://github.com/" + REPO + "/releases/download/v" + v + "/dsh-loop-breaker-" + v + ".tgz" }] };
  } catch (e2) {
    console.error("✖ 查询最新版本失败：" + String(e.message || e).slice(0, 100) + " / " + String(e2.message || e2).slice(0, 100));
    console.error("  可手动下载 Release 里的 tgz，再跑：dsh plugin --profile " + PROFILE + " add <tgz 路径>");
    process.exit(1);
  }
}

const tag = String(latest.tag_name || "").replace(/^v/, "");
const asset = (latest.assets || []).find((a) => a.name && a.name.endsWith(".tgz"));
console.log("最新 : " + (tag || "?") + (asset ? "（" + asset.name + "）" : "（没有 tgz 附件）"));

if (CHECK_ONLY) {
  console.log("");
  console.log("✓ 版本门通过；--check 模式，不下载、不安装。");
  process.exit(0);
}

if (!asset) {
  console.error("✖ 这个 Release 没有 tgz 附件，无法自动安装。");
  process.exit(1);
}

// 已是最新就只提示
const current = String(pkg.version || "");
if (current && tag && cmp(current, tag) === 0) {
  console.log("");
  console.log("已是最新（" + current + "），无需安装。");
  process.exit(0);
}

// 下载到临时目录
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "loop-breaker-"));
const tgzPath = path.join(tmpDir, asset.name);
console.log("下载 : " + asset.browser_download_url);
try {
  const res = await fetch(asset.browser_download_url, { headers: { "User-Agent": "dsh-loop-breaker-updater" } });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(tgzPath, buf);
  console.log("  已下载 " + Math.round(buf.length / 1024) + " KB → " + tgzPath);
} catch (e) {
  console.error("✖ 下载失败：" + String(e.message || e).slice(0, 120));
  process.exit(1);
}

// 装进 profile
try {
  console.log("安装 : dsh plugin --profile " + PROFILE + " add " + tgzPath);
  execFileSync("dsh", ["plugin", "--profile", PROFILE, "add", tgzPath], { stdio: "inherit" });
} catch (e) {
  console.error("✖ 安装失败：" + String(e.message || e).slice(0, 200));
  console.error("  可手动执行：dsh plugin --profile " + PROFILE + " add " + tgzPath);
  process.exit(1);
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* 清不掉无害 */ }
}

console.log("");
console.log("✓ 安装完成。重开 App（或让宿主重载插件）后生效。");