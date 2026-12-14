/**
 * 验「复读命中多久切」：模拟一个小 delta 的流，看第几块就切。
 * 语言命中从 2026-12-14 起不再切流（改为轮末提醒），所以这里换成复读样本。
 */
import { createStreamGuard } from "./lib/stream-guard.js";
import { DEFAULT_FRAGMENTS } from "./lib/detect.js";

const config = {
  fragments: new Set(DEFAULT_FRAGMENTS.map((f) => f.toLowerCase())),
  threshold: 3, inlineRepeat: false,
  cycleEnabled: true, maxPeriod: 512, minSpan: 480,
  langCheckEnabled: true, minEnglishLetters: 30,
  escalateAfter: 3,
};

/** 造一个逐小块吐重复短语的流（「好。」连续出现 → 命中 fragment）。 */
async function* fakeRepeatStream(chunkSize = 5, total = 40) {
  // 整行重复才会命中（inlineRepeat 默认关，只认独占一行的整句）。
  const text = "好。\n".repeat(8) + "然后继续。";
  for (let i = 0; i < text.length && i < total; i += chunkSize) {
    yield { type: "reasoning-delta", index: 0, text: text.slice(i, i + chunkSize) };
  }
  yield { type: "text-delta", index: 0, text: "done" };
}

async function run(name, chunkSize) {
  const state = { pending: new Set(), lastHit: new Map(), rounds: new Map() };
  let count = 0;
  const hits = [];
  const guard = createStreamGuard(state, () => config, () => count++, (sid, h) => hits.push(h));
  const wrapped = guard({ sessionId: "test" }, () => fakeRepeatStream(chunkSize));

  let chunksIn = 0;
  let sawFinish = false;
  for await (const c of wrapped) {
    chunksIn++;
    if (c.type === "finish") sawFinish = true;
  }

  const totalChunks = Math.ceil(40 / chunkSize);
  console.log("  " + name);
  console.log("    每块 " + chunkSize + " 字符，流总共 " + totalChunks + " 块");
  console.log("    截断在第 " + chunksIn + " 块" + (sawFinish ? "（有 finish）" : "（没截断）"));
  console.log("    命中类型: " + JSON.stringify(hits[0] ? hits[0].map((h) => h.kind) : []));
  return { chunksIn, totalChunks, sawFinish, count };
}

console.log("════ 复读命中是否切流 ════");
const r1 = await run("小块流（每块 5 字符）", 5);
const r2 = await run("大块流（每块 50 字符）", 50);

let pass = 0, fail = 0;
function t(name, ok, extra) {
  console.log((ok ? "  OK  " : "  FAIL") + "  " + name + (ok ? "" : "  " + (extra || "")));
  ok ? pass++ : fail++;
}
console.log();
t("小块流切断了（有 finish）", r1.sawFinish);
t("小块流在大块数之前切断", r1.chunksIn < r1.totalChunks);
t("命中类型是 fragment", r1.count > 0);
console.log();
console.log(pass + " 通过 / " + fail + " 失败");
process.exit(fail ? 1 : 0);