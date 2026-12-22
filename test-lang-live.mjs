// 语言拦截的流层测试：假流模拟模型思考，验证「判英文 → 截断 → 补 finish」整条路径。
import { createStreamGuard, makeLangAssembleHandler } from "./lib/stream-guard.js";
import { DEFAULT_FRAGMENTS } from "./lib/detect.js";
import { detectThinkingLanguage, stripNonProse } from "./lib/thinking-lang.js";

const config = {
  fragments: new Set(), threshold: 3, inlineRepeat: false, cycleEnabled: true,
  maxPeriod: 160, minSpan: 480, langCheckEnabled: true, minEnglishLetters: 30,
  langExemptModels: ["qwen4-sakura/qwen4-35b-a3b-ud-iq3_xxs"],
  escalateAfter: 3, resumeText: "复读:{命中}", escalateText: "升级:{次数}", langText: "语言:{类型}",
  resumeSummary: "已打断思考循环", escalateSummary: "已打断多次", langSummary: "已打断非中文思考",
  maxThinkingSteps: 3, minReasoningChars: 2048, similarityThreshold: 0.8, maxFires: 4,
  stallText: "空转:{步数}", stallSummary: "已打断纯推理空转",
};

let pass = 0, fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? "  OK  " : "  FAIL") + "  " + name);
  if (!ok) { console.log("      实际: " + JSON.stringify(got)); console.log("      期望: " + JSON.stringify(want)); }
  ok ? pass++ : fail++;
}

function freshState() {
  return { pending: new Set(), lastHit: new Map(), rounds: new Map(), stalls: new Map(), stallHits: new Map() };
}
async function* source(chunks) { for (const c of chunks) yield c; }

async function runOn(state, sid, chunks, opts = {}, cfg = config) {
  const hits = [];
  const guard = createStreamGuard(state, () => cfg, () => {}, (sid2, h) => hits.push(...h));
  const out = [];
  for await (const c of guard({ sessionId: sid, ...opts }, () => source(chunks))) out.push(c);
  return { out, state, hits };
}
async function run(chunks, opts = {}, cfg = config) {
  return runOn(freshState(), "s-lang", chunks, opts, cfg);
}

console.log("════ 场景一：英文思考超过门槛 → 应截断 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "reasoning-delta", index: 0, text: "One more sentence to be safe. " },
  ];
  const r = await run(chunks);
  const last = r.out[r.out.length - 1];
  t("命中了语言", r.hits.map(h => h.kind), ["lang"]);
  // 2026-12-14 起语言命中不再切流：切流会让模型永远走不出「被切→再思考→又被切」的环。
  t("不切流（最后不是 finish）", last && last.type !== "finish", true);
  t("没有补 block-end", r.out.some(c => c.type === "block-end"), false);
  t("排了续跑提醒", r.state.pending.has("s-lang"), true);
  console.log("      输出块数 " + r.out.length + "，最后两块 " + JSON.stringify(r.out.slice(-2)));
}

console.log();
console.log("════ 场景二：英文太短 → 不截断 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "Hi there. " },
    { type: "reasoning-delta", index: 0, text: "好，继续用中文。 " },
  ];
  const r = await run(chunks);
  t("没命中", r.hits.length, 0);
  t("没有 finish", r.out.some(c => c.type === "finish"), false);
  t("原样透传", r.out.length, 2);
}

console.log();
console.log("════ 场景三：繁体思考 → 应截断 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "我先看一下這個文件的結構與實際情況，" },
    { type: "reasoning-delta", index: 0, text: "然後決定要改哪裡、怎麼驗證，這樣比較穩妥。" },
    { type: "reasoning-delta", index: 0, text: "還要確認設定頁面的選項與行為一致。" },
  ];
  const r = await run(chunks);
  const last = r.out[r.out.length - 1];
  t("命中了语言", r.hits.map(h => h.kind), ["lang"]);
  t("不切流（最后不是 finish）", last && last.type !== "finish", true);
  console.log("      命中详情 " + JSON.stringify(r.hits));
}

console.log();
console.log("════ 场景四：中文思考 → 不截断 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "先确认当前状态，再决定下一步做什么。" },
    { type: "reasoning-delta", index: 0, text: "这里没有重复，也没有外文。" },
  ];
  const r = await run(chunks);
  t("没命中", r.hits.length, 0);
  t("没有 finish", r.out.some(c => c.type === "finish"), false);
}

console.log();
console.log("════ 场景五：本地千问（qwen4-sakura）→ 豁免语言检查，不拦 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "reasoning-delta", index: 0, text: "One more sentence to be safe. " },
  ];
  const r = await run(chunks, { provider: "qwen4-sakura", model: "qwen4-35b-a3b-ud-iq3_xxs" });
  t("没命中语言", r.hits.length, 0);
  t("没排提醒", r.state.pending.has("s-lang"), false);
  t("原样透传（4 块）", r.out.length, 4);
  t("没有补 finish", r.out.some(c => c.type === "finish"), false);
}

console.log();
console.log("════ 场景六：云端千问（qwen）同模型名 → 照拦 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "reasoning-delta", index: 0, text: "One more sentence to be safe. " },
  ];
  const r = await run(chunks, { provider: "qwen", model: "qwen4-35b-a3b-ud-iq3_xxs" });
  t("命中了语言", r.hits.map(h => h.kind), ["lang"]);
  t("排了提醒", r.state.pending.has("s-lang"), true);
}

console.log();
console.log("════ 场景七：豁免模型下，查表复读仍截断 ════");
{
  // 复读不归语言检查管：即使这个模型豁免了语言，三行「好。/执行。/继续。」照样要被查表拦下。
  const repCfg = { ...config, fragments: new Set(DEFAULT_FRAGMENTS.map((f) => f.toLowerCase())) };
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this step.\n" },
    { type: "reasoning-delta", index: 0, text: "好。\n" },
    { type: "reasoning-delta", index: 0, text: "执行。\n" },
    { type: "reasoning-delta", index: 0, text: "继续。\n" },
    { type: "reasoning-delta", index: 0, text: "still going in English here." },
  ];
  const r = await run(chunks, { provider: "qwen4-sakura", model: "qwen4-35b-a3b-ud-iq3_xxs" }, repCfg);
  t("命中含 fragment（没被豁免掉）", r.hits.some((h) => h.kind === "fragment"), true);
  t("没有因英文报 lang", r.hits.some((h) => h.kind === "lang"), false);
  t("截断了（补了 finish）", r.out.some((c) => c.type === "finish"), true);
}

console.log();
console.log("════ 场景八：豁免模型下，纯推理空转仍提醒 ════");
{
  const st = freshState();
  const stCfg = { ...config, minReasoningChars: 10, maxThinkingSteps: 3 };
  const opts = { provider: "qwen4-sakura", model: "qwen4-35b-a3b-ud-iq3_xxs" };
  const texts = [
    "先确认当前状态，再决定下一步做什么，这里没有重复的句子。",
    "检查一下输入参数的范围，然后看看输出格式对不对，再动手。",
    "把刚才的结论和实测结果对一下，确认没有遗漏，再继续推进。",
  ];
  for (const text of texts) {
    await runOn(st, "s-ex-stall", [{ type: "reasoning-delta", index: 0, text }], opts, stCfg);
  }
  t("记了空转", st.stallHits.get("s-ex-stall"), "reasoning-only");
  t("排了提醒", st.pending.has("s-ex-stall"), true);
}

console.log();
console.log("════ 场景九：豁免模型下，正文刷屏仍截断 ════");
{
  const unit = "这一句是正文里反复刷屏的内容，用来模拟模型卡在同一个说法上不断重复输出。" +
    "正常情况下不会出现这么长的一段完全一样的文字，所以它被判定为刷屏是合理的。";
  const spam = (unit + "补充一句让单段超过门槛，确保周期判定有机会启动。").repeat(5);
  const chunks = [];
  for (let i = 0; i < spam.length; i += 80) chunks.push({ type: "text-delta", index: 0, text: spam.slice(i, i + 80) });
  const r = await run(chunks, { provider: "qwen4-sakura", model: "qwen4-35b-a3b-ud-iq3_xxs" }, { ...config, maxPeriod: 512, textRepeatEnabled: true, textRepeatSummary: "已打断正文刷屏" });
  t("命中 cycle", r.hits.some((h) => h.kind === "cycle"), true);
  t("截断了（补了 finish）", r.out.some((c) => c.type === "finish"), true);
}

console.log();
console.log("════ 场景十：语言提醒走 system-prompt/assemble，不碰被冻结的 options ════");
{
  const state = freshState();
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "reasoning-delta", index: 0, text: "One more sentence to be safe. " },
  ];
  const r = await runOn(state, "s-lang", chunks);
  t("记了待注入提醒", (r.state.langHint instanceof Map) && r.state.langHint.get("s-lang") === "语言:英文", true);
  t("pending 里兜底排队", r.state.pending.has("s-lang"), true);
  const h = makeLangAssembleHandler(state);
  const assembled = { sections: [{ name: "sys", order: 0, text: "x" }], contexts: [], variables: {} };
  const out = await h(assembled, { session: { id: "s-lang" } });
  t("系统提示多了一段提醒", out.sections.length === 2 && out.sections[1].text === "语言:英文" && out.sections[1].interpolate === false, true);
  const guard = createStreamGuard(state, () => config, () => {}, () => {});
  const opts2 = Object.freeze({ sessionId: "s-lang", messages: Object.freeze([{ role: "user", content: [{ type: "text", text: "上文" }] }]) });
  let threw = false;
  try { for await (const c of guard(opts2, () => source([]))) { /* 空流 */ } } catch { threw = true; }
  t("冻结的 options 不炸", threw, false);
  t("请求进来后清掉 hint 与 pending", r.state.langHint.has("s-lang") || r.state.pending.has("s-lang"), false);
  t("仍然记了命中", r.hits.map(h => h.kind), ["lang"]);
}

console.log();
console.log("════ 场景十一：英文思考后本步已有正文回复 → 不提醒 ════");
{
  const state = freshState();
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "text-delta", index: 0, text: "已经回复完了。" },
  ];
  const r = await runOn(state, "s-reply", chunks);
  t("不记待注入提醒", (r.state.langHint instanceof Map) && r.state.langHint.has("s-reply"), false);
  t("不排 pending", r.state.pending.has("s-reply"), false);
}

console.log();
console.log("════ 场景十二：同一轮连续 3 步英文 → 第 3 步当场切流，计数归零 ════");
{
  const state = freshState();
  const en = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "reasoning-delta", index: 0, text: "One more sentence to be safe. " },
  ];
  const r1 = await runOn(state, "s-streak", en);
  const r2 = await runOn(state, "s-streak", en);
  const r3 = await runOn(state, "s-streak", en);
  t("前两步没切流", r1.out.some(c => c.type === "finish") || r2.out.some(c => c.type === "finish"), false);
  t("第 3 步切流（补了 finish）", r3.out.some(c => c.type === "finish"), true);
  t("第 3 步排了提醒", r3.state.pending.has("s-streak"), true);
  t("第 3 步记了下一步的系统提示提醒", r3.state.langHint.get("s-streak") === "语言:英文", true);
  t("计数归零", r3.state.langStreak.get("s-streak"), 0);
}

console.log();
console.log("════ 场景十三：中间夹一步中文思考 → 连续计数清零，不触发保底 ════");
{
  const state = freshState();
  const en = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "reasoning-delta", index: 0, text: "One more sentence to be safe. " },
  ];
  const zh = [{ type: "reasoning-delta", index: 0, text: "这是一段正常的中文思考，用来把连续英文的计数打断。" }];
  await runOn(state, "s-reset", en);
  await runOn(state, "s-reset", en);
  const rz = await runOn(state, "s-reset", zh);
  const afterZh = rz.state.langStreak.get("s-reset");
  const r3 = await runOn(state, "s-reset", en);
  t("中文一步不命中语言", rz.hits.length, 0);
  t("中文一步把计数清零", afterZh, 0);
  t("再英文一步也不切流", r3.out.some(c => c.type === "finish"), false);
  t("计数回到 1", r3.state.langStreak.get("s-reset"), 1);
}

console.log();
console.log("════ 场景十四：中英混杂思考（夹整句英文）→ 命中语言 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "我先梳理一下现在的逻辑，然后决定怎么改。" },
    { type: "reasoning-delta", index: 0, text: "The current guard only detects a fully English block, so we should add a mixed language check before the next turn. " },
  ];
  const r = await run(chunks);
  t("命中了语言", r.hits.map(h => h.kind), ["lang"]);
  t("类型是中英混杂", r.hits[0] && r.hits[0].lang && r.hits[0].lang.kind, "mixed");
  t("不切流（最后不是 finish）", r.out[r.out.length - 1] && r.out[r.out.length - 1].type !== "finish", true);
}

console.log();
console.log("════ 场景十五：中文思考夹少量英文术语 → 不命中 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "这里用 subagent 派个活，reasoning_effort 传 low，provider 和 model 一起给；再检查 loop-breaker 的检测有没有误伤中文术语。" },
  ];
  const r = await run(chunks);
  t("没命中", r.hits.length, 0);
}

console.log();
console.log("════ 场景十六：中文里英文术语堆太多（占比过半）→ 命中中英混杂 ════");
{
  const chunks = [
    { type: "reasoning-delta", index: 0, text: "先改 provider、model、reasoning、effort、session、token、storage、config、plugin、profile、message、content、schema、version、context、prompt。" },
  ];
  const r = await run(chunks);
  t("命中了语言", r.hits.map(h => h.kind), ["lang"]);
  t("类型是中英混杂", r.hits[0] && r.hits[0].lang && r.hits[0].lang.kind, "mixed");
}

console.log();
console.log("════ 场景十七：只靠「连续英文词串」门槛命中（拉丁字母不到 60）════");
{
  const sample = "先看一下这段日志：Check the file path and then run the test now please，再决定要不要改。";
  const direct = detectThinkingLanguage(sample, 30);
  t("直接判定为中英混杂", direct && direct.kind, "mixed");
  t("连续英文词数是 11", direct && direct.words, 11);
  t("连续英文字母数是 42", direct && direct.letters, 42);
  const r = await run([{ type: "reasoning-delta", index: 0, text: sample }]);
  t("流层命中了语言", r.hits.map(h => h.kind), ["lang"]);
  t("类型是中英混杂", r.hits[0] && r.hits[0].lang && r.hits[0].lang.kind, "mixed");
}

console.log();
console.log("════ 场景十八：中文夹技术词和 ~/ 路径 → 不误伤 ════");
{
  const sample = "我要看当前会话的持久化目录（session-e525c61b）。上面的 bash grep 因引号错误失败（错误：unterminated double quote）。改用 Python 脚本读 json 并查找字符串更安全。另外，这个会话事件文件在 ~/.dsh/sessions/--root-workspace--/session-e525c61b- 里面。";
  const direct = detectThinkingLanguage(sample, 30);
  t("直接判定不命中", direct, null);
  t("~/ 路径被剥离", stripNonProse("看 ~/.dsh/sessions/--root-workspace--/x 里的内容").includes("sessions"), false);
  const r = await run([{ type: "reasoning-delta", index: 0, text: sample }]);
  t("流层不命中", r.hits.length, 0);
}

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
if (fail > 0) process.exitCode = 1;
