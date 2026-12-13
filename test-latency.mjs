/**
 * 验「语言命中立即切」：模拟一个小 delta 的流，看第几块就切。
 */
import { createStreamGuard } from "./lib/stream-guard.js";
import { DEFAULT_FRAGMENTS } from "./lib/detect.js";

const config = {
  fragments: new Set(DEFAULT_FRAGMENTS.map((f) => f.toLowerCase())),
  threshold: 3, inlineRepeat: false,
  cycleEnabled: true, maxPeriod: 160, minSpan: 480,
  langCheckEnabled: true, minEnglishLetters: 30,
  escalateAfter: 3,
};

/** 造一个逐小块吐英文的流。 */
async function* fakeEnglishStream(chunkSize = 5, total = 400) {
  const text = "I need to check the file structure first then decide what to change and make the edits accordingly ".repeat(10);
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
  const wrapped = guard({ sessionId: "test" }, () => fakeEnglishStream(chunkSize));

  let chunksIn = 0;
  let sawFinish = false;
  for await (const c of wrapped) {
    chunksIn++;
    if (c.type === "finish") sawFinish = true;
  }

  const totalChunks = Math.ceil(400 / chunkSize);
  console.log("  " + name);
  console.log("    每块 " + chunkSize + " 字符，流总共 " + totalChunks + " 块");
  console.log("    截断在第 " + chunksIn + " 块" + (sawFinish ? "（有 finish）" : "（没截断）"));
  console.log("    命中类型: " + JSON.stringify(hits[0] ? hits[0].map((h) => h.kind) : []));
  return { chunksIn, totalChunks, sawFinish, count };
}

console.log("════ 语言命中是否立即切 ════");
const r1 = await run("小块流（每块 5 字符）", 5);
const r2 = await run("大块流（每块 50 字符）", 50);

console.log();
let pass = 0, fail = 0;
function t(name, cond) {
  console.log((cond ? "  OK  " : "  FAIL") + "  " + name);
  cond ? pass++ : fail++;
}
// 注意：chunksIn 包含 yield 的 chunk + block-end + finish，所以是「命中块数 + 2」
t("小块流也截断了", r1.sawFinish);
t("小块流 30 字母门槛下第 8 块左右就切", r1.chunksIn <= 10);
t("大块流第 1 块就切", r2.chunksIn <= 3);

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
process.exit(fail > 0 ? 1 : 0);
