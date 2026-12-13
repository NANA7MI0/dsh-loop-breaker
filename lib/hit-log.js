// 命中记录：一行一条 JSON，供离线分析器统计。
// 只在命中时写（一次拦截一行），量很小；写失败不影响拦截本身。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** 日志路径：$DSH_HOME/loop-breaker/hits.jsonl。 */
export function hitLogPath(home) {
  const base = home || process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
  return path.join(base, "loop-breaker", "hits.jsonl");
}

/** 追加一条命中记录；entry 至少含 sessionId 与 kind。 */
export function appendHit(home, entry) {
  const p = hitLogPath(home);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.appendFileSync(p, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
}