// 语言拦截的流层测试：假流模拟模型思考，验证「判英文 → 截断 → 补 finish」整条路径。
import { createStreamGuard, makeLangAssembleHandler } from "./lib/stream-guard.js";
import { DEFAULT_FRAGMENTS } from "./lib/detect.js";
import { detectThinkingLanguage, stripNonProse } from "./lib/thinking-lang.js";
import { createRuntime } from "./lib/config.js";
import { createLangGateTool } from "./lib/lang-gate-tool.js";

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
console.log("════ 场景十二：同一轮连续 2 步英文 → 第 2 步当场切流，计数归零 ════");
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
  t("第 1 步没切流", r1.out.some(c => c.type === "finish"), false);
  t("第 2 步切流（补了 finish）", r2.out.some(c => c.type === "finish"), true);
  t("第 2 步排了提醒", r2.state.pending.has("s-streak"), true);
  t("第 2 步记了下一步的系统提示提醒", r2.state.langHint.get("s-streak") === "语言:英文", true);
  t("计数归零", r2.state.langStreak.get("s-streak"), 0);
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
  const rz = await runOn(state, "s-reset", zh);
  const afterZh = rz.state.langStreak.get("s-reset");
  const r2 = await runOn(state, "s-reset", en);
  t("中文一步不命中语言", rz.hits.length, 0);
  t("中文一步把计数清零", afterZh, 0);
  t("再英文一步也不切流", r2.out.some(c => c.type === "finish"), false);
  t("计数回到 1", r2.state.langStreak.get("s-reset"), 1);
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
console.log("════ 场景十九：每步常驻语言提示 + 命中后冷却 5 步 ════");
{
  const state = freshState();
  const h = makeLangAssembleHandler(state);
  const asm = () => ({ sections: [{ name: "sys", order: 0, text: "x" }], contexts: [], variables: {} });
  const idle = await h(asm(), { session: { id: "s-always" } });
  t("无命中也带常驻提示", idle.sections.length === 2 && idle.sections[1].text.includes("本步思考必须全程使用简体中文"), true);
  const en = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "reasoning-delta", index: 0, text: "One more sentence to be safe. " },
  ];
  await runOn(state, "s-always", en);
  t("命中设了 5 步冷却", state.langBoost.get("s-always"), 5);
  const first = await h(asm(), { session: { id: "s-always" } });
  t("下一步用具体命中提醒", first.sections[1].text === "语言:英文", true);
  const guard = createStreamGuard(state, () => config, () => {}, () => {});
  let boostTexts = 0;
  let lastText = "";
  for (let i = 0; i < 5; i++) {
    for await (const c of guard({ sessionId: "s-always" }, () => source([]))) { /* 空流：消耗一步冷却 */ }
    const out = await h(asm(), { session: { id: "s-always" } });
    lastText = out.sections[1].text;
    if (out.sections[1].text.includes("继续用简体中文思考")) boostTexts += 1;
  }
  t("冷却期强化文案出现 4 次", boostTexts, 4);
  t("冷却结束回到常驻文案", lastText.includes("本步思考必须全程使用简体中文"), true);
}

console.log();
console.log("════ 场景二十：代码标识符不算英文混杂，英文句子仍命中 ════");
{
  const sample = "现在实现 stream-guard.js 的闸门逻辑。先写常量 + 内部函数 + 关键分支修改。\n\n当前 stream-guard.js 相关位置（1.6.17 改后）：\n- 常量 LANG_ALWAYS_TEXT 等在 makeLangAssembleHandler 之前。\n- guardStream 内部：\n  - 参数 (downstream, sessionId, state, readConfig, countHit, onHit, exempt)\n  - variable";
  t("代码标识符不误伤", detectThinkingLanguage(sample, 30), null);
  t("英文句子仍命中", detectThinkingLanguage("This English sentence is clearly written in full English and should still be caught.", 30)?.kind, "english");
}

console.log();
console.log("════ 场景二十一：严格中文闸门（默认关；开启后封锁下一步操作）════");
{
  const en = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "reasoning-delta", index: 0, text: "One more sentence to be safe. " },
  ];
  const off = freshState();
  await runOn(off, "s-off", en);
  await runOn(off, "s-off", en);
  t("默认关闭不进入封锁", off.langGate instanceof Map && off.langGate.has("s-off"), false);
  const gcfg = { ...config, langGateEnabled: true };
  const state = freshState();
  await runOn(state, "s-gate", en, {}, gcfg);
  t("第 1 步不封锁", state.langGate instanceof Map && state.langGate.has("s-gate"), false);
  const r2 = await runOn(state, "s-gate", en, {}, gcfg);
  t("第 2 步不切流直接进封锁", r2.out.filter(c => c.type === "reasoning-delta").length, 4);
  t("进入封锁", state.langGate instanceof Map && state.langGate.has("s-gate"), true);
  const h = makeLangAssembleHandler(state);
  const asm = await h({ sections: [{ name: "sys", order: 0, text: "x" }], contexts: [], variables: {} }, { session: { id: "s-gate" } });
  t("封锁期提示只有中文才不中断", asm.sections[1].text.includes("只有思考全程使用简体中文"), true);
  const r3 = await runOn(state, "s-gate", [
    { type: "reasoning-delta", index: 0, text: "这是一段正常的中文思考，用来通过闸门检查。" },
    { type: "text-delta", index: 0, text: "不该输出的正文" },
    { type: "tool-call-delta", index: 0, id: "c1", name: "bash", argumentsDelta: "{}" },
  ], {}, gcfg);
  const kinds = r3.out.map(c => c.type).join(",");
  t("封锁步只放行思考", kinds.includes("reasoning-delta") && !kinds.includes("text-delta") && !kinds.includes("tool-call"), true);
  t("中文思考后解除封锁", state.langGate.has("s-gate"), false);
  const state2 = freshState();
  await runOn(state2, "s-cap", en, {}, gcfg);
  await runOn(state2, "s-cap", en, {}, gcfg);
  for (let i = 0; i < 5; i++) { await runOn(state2, "s-cap", en, {}, gcfg); if (!state2.langGate.has("s-cap")) break; }
  t("连续 5 步仍非中文后自动放行", state2.langGate.has("s-cap"), false);
  t("放行后带说明", (state2.langHint.get("s-cap") || "").includes("已连续 5 步没有用简体中文思考"), true);
}

console.log();
console.log("════ 场景二十二：封锁期按真实流块丢弃正文/工具块，只放行思考块 ════");
{
  const en = [
    { type: "reasoning-delta", index: 0, text: "Let me think about this carefully. " },
    { type: "reasoning-delta", index: 0, text: "I should check the imports first and then decide. " },
    { type: "reasoning-delta", index: 0, text: "This is still English and keeps going. " },
    { type: "reasoning-delta", index: 0, text: "One more sentence to be safe. " },
  ];
  const gcfg = { ...config, langGateEnabled: true };
  const state = freshState();
  await runOn(state, "s-gate2", en, {}, gcfg);
  await runOn(state, "s-gate2", en, {}, gcfg);
  t("进入封锁", state.langGate instanceof Map && state.langGate.has("s-gate2"), true);
  await runOn(state, "s-gate2", en, {}, gcfg);
  const rB = await runOn(state, "s-gate2", en, {}, gcfg);
  t("封锁中连续第二次命中不切流", rB.out.filter(c => c.type === "reasoning-delta").length, 4);
  t("封锁中仍保持封锁", state.langGate.has("s-gate2"), true);
  await runOn(state, "s-gate2", [{ type: "reasoning-delta", index: 0, text: "Let me think." }], {}, gcfg);
  t("短英文未达检测门槛不解锁", state.langGate.has("s-gate2"), true);
  const chunks = [
    { type: "block-start", index: 0, blockType: "reasoning" },
    { type: "reasoning-delta", index: 0, text: "这段思考用简体中文写，足够通过闸门检查。" },
    { type: "block-end", index: 0, block: { type: "reasoning", text: "这段思考用简体中文写，足够通过闸门检查。" } },
    { type: "block-start", index: 1, blockType: "text" },
    { type: "text-delta", index: 1, text: "不该输出的正文" },
    { type: "block-end", index: 1, block: { type: "text", text: "不该输出的正文" } },
    { type: "block-start", index: 2, blockType: "tool-call" },
    { type: "tool-call-delta", index: 2, id: "c1", name: "bash", argumentsDelta: "{}" },
    { type: "block-end", index: 2, block: { type: "tool-call", id: "c1", name: "bash", arguments: "{}" } },
    { type: "finish", reason: { kind: "stop" } },
  ];
  const rr = await runOn(state, "s-gate2", chunks, {}, gcfg);
  const kinds = rr.out.map(c => c.type + (c.blockType ? ":" + c.blockType : c.block ? ":" + c.block.type : "")).join(",");
  t("丢弃正文块", kinds.includes("text"), false);
  t("丢弃工具块", kinds.includes("tool-call"), false);
  t("保留思考块", kinds.includes("reasoning"), true);
  t("中文思考后解锁", state.langGate.has("s-gate2"), false);
}

console.log();
console.log("════ 场景二十三：严格闸门的设置写入与 lang_gate 工具 ════");
{
  let gateValue = false;
  let applied = null;
  let shouldFail = false;
  const settings = {
    configure() {},
    describe() { return [{ ns: "dsh-loop-breaker", revision: 7 }]; },
    async update(ns, patch, rev) {
      if (shouldFail) throw new Error("write failed");
      applied = { ns, patch, rev };
      gateValue = patch.langGateEnabled;
    },
  };
  const base = {
    fragments: [], threshold: 3, inlineRepeat: false, cycleEnabled: true, maxPeriod: 512, minSpan: 480,
    escalateAfter: 3, langCheckEnabled: true, minEnglishLetters: 30, langText: "语言:{类型}", langSummary: "已打断非中文思考",
    langExemptModels: [], resumeText: "x", escalateText: "x", resumeSummary: "x", escalateSummary: "x",
    maxThinkingSteps: 3, minReasoningChars: 2048, similarityThreshold: 0.8, maxFires: 4,
    textRepeatEnabled: true, textRepeatSummary: "x", stallText: "x", stallSummary: "x", count: 0,
    langGateEnabled: false,
  };
  const cfg = {};
  for (const k of Object.keys(base)) cfg[k] = { get: () => (k === "langGateEnabled" ? gateValue : base[k]) };
  const fakeCtx = { inject(names, cb) { cb({ settings, effect(fn) { fn(); return () => {}; } }); } };
  const runtime = createRuntime(fakeCtx, cfg);
  t("默认关闭", runtime.read().langGateEnabled, false);
  t("setLangGate(true) 成功", await runtime.setLangGate(true), true);
  t("写入字段正确", applied && applied.patch.langGateEnabled === true && applied.ns === "dsh-loop-breaker" && applied.rev === 7, true);
  t("读回已开启", runtime.read().langGateEnabled, true);
  await runtime.setLangGate(false);
  t("读回已关闭", runtime.read().langGateEnabled, false);
  shouldFail = true;
  t("写入失败返回 false", await runtime.setLangGate(true), false);
  t("失败后仍是关闭", runtime.read().langGateEnabled, false);
  let toolState = false;
  const tool = createLangGateTool({ read: () => ({ langGateEnabled: toolState }), setLangGate: async (v) => { toolState = v; return true; } });
  t("工具名 lang_gate", tool.name, "lang_gate");
  t("工具默认查状态", (await tool.execute({})).text, "严格中文闸门：已关闭");
  t("工具开启", (await tool.execute({ enabled: true })).text, "严格中文闸门：已开启");
  t("工具关闭", (await tool.execute({ enabled: false })).text, "严格中文闸门：已关闭");
}

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
if (fail > 0) process.exitCode = 1;
