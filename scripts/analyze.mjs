#!/usr/bin/env node
// 离线分析器：读命中日志（$DSH_HOME/loop-breaker/hits.jsonl），统计拦截情况。
// 只读，不改任何状态；没有日志时输出「还没有拦截记录」并返回 0。
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const home = process.argv[2] || process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
const logPath = path.join(home, "loop-breaker", "hits.jsonl");

let lines = [];
try { lines = fs.readFileSync(logPath, "utf8").split("\n").filter(Boolean); } catch { /* 文件不存在 */ }

if (!lines.length) {
  console.log("还没有拦截记录。");
  process.exit(0);
}

const rows = [];
for (const l of lines) { try { rows.push(JSON.parse(l)); } catch { /* 坏行跳过 */ } }

const byKind = new Map();
const bySession = new Map();
for (const r of rows) {
  for (const k of r.kinds || ["unknown"]) byKind.set(k, (byKind.get(k) || 0) + 1);
  const s = r.sessionId || "无会话";
  bySession.set(s, (bySession.get(s) || 0) + 1);
}

console.log("拦截总数：" + rows.length);
console.log("");
console.log("按形态：");
for (const [k, n] of [...byKind].sort((a, b) => b[1] - a[1])) console.log("  " + k + ": " + n);
console.log("");
console.log("按会话（前 10）：");
for (const [s, n] of [...bySession].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log("  " + s + ": " + n);
console.log("");
console.log("最近 10 条：");
for (const r of rows.slice(-10)) {
  console.log("  " + (r.at || "") + " | " + (r.kinds || []).join("+") + " | " + String(r.detail || "").slice(0, 80));
}