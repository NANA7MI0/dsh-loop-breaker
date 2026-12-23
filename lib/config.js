import z from "@deepseek-ai/schemastery";
import { DEFAULT_FRAGMENTS } from "./detect.js";

export { DEFAULT_FRAGMENTS };

/** 连续命中多少次才拦（默认 3：连 3 次才算真复读）。 */
export const DEFAULT_THRESHOLD = 3;
/** 默认关闭行内重复检测：只认独占一行的整句。 */
export const DEFAULT_INLINE_REPEAT = false;
/**
 * 周期性判定：最长考虑多长的周期（字符）。
 * 512 与设置面板的上限一致；放宽不降低门槛——周期越长，要求重复的跨度也越长
 * （见 trailingCycle 的 need = max(minSpan, 2 * period) - period）。
 */
export const DEFAULT_MAX_PERIOD = 512;
/** 周期性判定：至少要重复多长的跨度才算循环。 */
export const DEFAULT_MIN_SPAN = 480;

/**
 * 连续被打断多少次之后升级提醒。
 * 偶尔一次是模型偷懒；连着好几次，通常说明上下文已经太长、注意力涣散了。
 */
export const DEFAULT_ESCALATE_AFTER = 3;


/**
 * 一次打断的提醒。**强硬版**：明确叫它停、叫它直接执行。
 */
export const DEFAULT_RESUME_TEXT =
  "你正在重复相同的推理而没有行动（命中：{命中}）。停止空转，直接执行下一步，不要再复述。";

/**
 * 连续多次被打断之后的升级提醒。
 * 一次打断是模型偷懒；连着几次通常不是任务本身难，是上下文太长。
 * 这时候光叫它「直接执行」没用，得让它先把状态存下来。
 */
export const DEFAULT_ESCALATE_TEXT =
  "你已经连续 {次数} 次因思考复读被打断。这不是任务本身难，是上下文太长、注意力散了。" +
  "先停下手上的事：把当前进展落盘（写文件或记录结论），压缩上下文，然后再继续。";


/** 思考语言检查：false 关掉。 */
export const DEFAULT_LANG_CHECK = true;
/** 严格中文闸门：默认关。打开后连续 2 步非中文思考会切流并封锁下一步操作，直到用简体中文思考。 */
export const DEFAULT_LANG_GATE = false;
/** 纯英文判定门槛：剥掉代码后字母数超过它、且汉字为 0，才算纯英文。30 个字母约 6 个词，够判断了。 */
export const DEFAULT_MIN_ENGLISH_LETTERS = 30;

/** 纯推理空转：连续多少步只有思考、没有正文与工具调用才提醒（默认 3）。 */
export const DEFAULT_MAX_THINKING_STEPS = 3;
/** 单步思考少于这么多字符不参与判定（空转与跨调用复述共用这道门槛）。 */
export const DEFAULT_MIN_REASONING_CHARS = 2048;
/**
 * 跨调用复述阈值：上一步思考有多少重现到本步才算「复述」（默认 0.8，0 关闭）。
 * 算法是 4 字符窗口去重后的包含率（较小集合被较大集合覆盖的比例），
 * 流层与轮末空转判定共用这一个值。
 */
export const DEFAULT_SIMILARITY_THRESHOLD = 0.8;
/** 每个会话最多提醒几次，防止反复干预。 */
export const DEFAULT_MAX_FIRES = 4;
/** 空转提醒文案。 */
export const DEFAULT_STALL_TEXT =
  "你连续 {步数} 步只在推理、没有产出（既没有正文也不调用工具）。停止空转，直接执行下一步或把结论落盘。";
export const DEFAULT_STALL_SUMMARY = "已打断纯推理空转";

/** 思考语言不对时的提醒。 */
export const DEFAULT_LANG_TEXT =
  "【思考语言强制要求】上一段思考不是中文（{类型}）。接下来强制用简体中文思考，不许用英文或繁体；" +
  "代码、命令、路径、报错原文照抄原文，其他不用翻。";
export const DEFAULT_LANG_SUMMARY = "已打断非中文思考";

/**
 * 豁免「思考语言检查」的模型：小模型（本地部署的千问）没法用中文思考。
 * 写法：`provider/model` 精确、`provider/*` 整组、裸 `model` 只按模型名匹配；
 * 缺 provider 或 model 不豁免；比较忽略大小写与首尾空白。
 * 默认只豁免本地那个模型（Qwen4-35B Sakura），云端千问 API 照旧检查。
 */
export const DEFAULT_LANG_EXEMPT_MODELS = ["qwen4-sakura/qwen4-35b-a3b-ud-iq3_xxs"];

/** 折叠行摘要；客户端拿它渲染折叠的 context 行，不是用户气泡。 */
export const DEFAULT_RESUME_SUMMARY = "已打断思考循环";
export const DEFAULT_ESCALATE_SUMMARY = "已打断多次，建议落盘";

export const Config = z.object({
  fragments: z.array(z.string()).default([...DEFAULT_FRAGMENTS]).volatile(),
  threshold: z.number().default(DEFAULT_THRESHOLD).volatile(),
  inlineRepeat: z.boolean().default(DEFAULT_INLINE_REPEAT).volatile(),
  cycleEnabled: z.boolean().default(true).volatile(),
  maxPeriod: z.number().default(DEFAULT_MAX_PERIOD).volatile(),
  minSpan: z.number().default(DEFAULT_MIN_SPAN).volatile(),
  escalateAfter: z.number().default(DEFAULT_ESCALATE_AFTER).volatile(),
  langCheckEnabled: z.boolean().default(DEFAULT_LANG_CHECK).volatile(),
  langGateEnabled: z.boolean().default(DEFAULT_LANG_GATE).volatile(),
  minEnglishLetters: z.number().default(DEFAULT_MIN_ENGLISH_LETTERS).volatile(),
  langText: z.string().default(DEFAULT_LANG_TEXT).volatile(),
  langSummary: z.string().default(DEFAULT_LANG_SUMMARY).volatile(),
  langExemptModels: z.array(z.string()).default([...DEFAULT_LANG_EXEMPT_MODELS]).volatile(),
  resumeText: z.string().default(DEFAULT_RESUME_TEXT).volatile(),
  escalateText: z.string().default(DEFAULT_ESCALATE_TEXT).volatile(),
  resumeSummary: z.string().default(DEFAULT_RESUME_SUMMARY).volatile(),
  escalateSummary: z.string().default(DEFAULT_ESCALATE_SUMMARY).volatile(),
  maxThinkingSteps: z.number().default(DEFAULT_MAX_THINKING_STEPS).volatile(),
  minReasoningChars: z.number().default(DEFAULT_MIN_REASONING_CHARS).volatile(),
  similarityThreshold: z.number().default(DEFAULT_SIMILARITY_THRESHOLD).volatile(),
  maxFires: z.number().default(DEFAULT_MAX_FIRES).volatile(),
  // 正文刷屏：正文里出现周期性重复（同一段话反复刷）时从流内截断。
  // 只认周期性循环、不认短语池——正文里「好的/可以」太常见，按短语池判会误伤。
  textRepeatEnabled: z.boolean().default(true).volatile(),
  textRepeatSummary: z.string().default('已打断正文刷屏').volatile(),
  stallText: z.string().default(DEFAULT_STALL_TEXT).volatile(),
  stallSummary: z.string().default(DEFAULT_STALL_SUMMARY).volatile(),
  count: z.number().default(0).volatile(),
});

function compile(value) {
  return {
    fragments: new Set(value.fragments.map((f) => f.toLowerCase())),
    threshold: value.threshold,
    inlineRepeat: value.inlineRepeat,
    cycleEnabled: value.cycleEnabled,
    maxPeriod: value.maxPeriod,
    minSpan: value.minSpan,
    escalateAfter: value.escalateAfter,
    langCheckEnabled: value.langCheckEnabled,
    langGateEnabled: value.langGateEnabled,
    minEnglishLetters: value.minEnglishLetters,
    langText: value.langText,
    langSummary: value.langSummary,
    langExemptModels: new Set(value.langExemptModels.map((s) => String(s ?? "").trim().toLowerCase()).filter(Boolean)),
    resumeText: value.resumeText,
    escalateText: value.escalateText,
    resumeSummary: value.resumeSummary,
    escalateSummary: value.escalateSummary,
    maxThinkingSteps: value.maxThinkingSteps,
    minReasoningChars: value.minReasoningChars,
    similarityThreshold: value.similarityThreshold,
    maxFires: value.maxFires,
    textRepeatEnabled: value.textRepeatEnabled,
    textRepeatSummary: value.textRepeatSummary,
    stallText: value.stallText,
    stallSummary: value.stallSummary,
  };
}

const ENTRY_ID = "dsh-loop-breaker";

export function createRuntime(ctx, config) {
  const read = () =>
    compile({
      fragments: config.fragments.get(),
      threshold: config.threshold.get(),
      inlineRepeat: config.inlineRepeat.get(),
      cycleEnabled: config.cycleEnabled.get(),
      maxPeriod: config.maxPeriod.get(),
      minSpan: config.minSpan.get(),
      escalateAfter: config.escalateAfter.get(),
      langCheckEnabled: config.langCheckEnabled.get(),
      langGateEnabled: config.langGateEnabled.get(),
      minEnglishLetters: config.minEnglishLetters.get(),
      langText: config.langText.get(),
      langSummary: config.langSummary.get(),
      langExemptModels: config.langExemptModels.get(),
      resumeText: config.resumeText.get(),
      escalateText: config.escalateText.get(),
      resumeSummary: config.resumeSummary.get(),
      escalateSummary: config.escalateSummary.get(),
      maxThinkingSteps: config.maxThinkingSteps.get(),
      minReasoningChars: config.minReasoningChars.get(),
      similarityThreshold: config.similarityThreshold.get(),
      maxFires: config.maxFires.get(),
      stallText: config.stallText.get(),
      stallSummary: config.stallSummary.get(),
    });

  let write;
  let writeGate;
  let resetPending = true;

  ctx.inject(["settings"], (settingsCtx) => {
    const settings = settingsCtx.settings;
    settingsCtx.effect(() => settings.configure({ auto: false }, ctx.fiber));
    write = (count) => {
      const revision = settings.describe().find((e) => e.ns === ENTRY_ID)?.revision;
      settings.update(ENTRY_ID, { count }, revision).catch(() => {});
    };
    writeGate = async (enabled) => {
      // 同一个命名空间的 count 也在频繁更新，revision 可能刚变：冲突时重读 revision 重试。
      let lastError;
      for (let i = 0; i < 5; i++) {
        const revision = settings.describe().find((e) => e.ns === ENTRY_ID)?.revision;
        try {
          await settings.update(ENTRY_ID, { langGateEnabled: enabled }, revision);
          return true;
        } catch (err) {
          lastError = err;
          if (!/changed since it was read/.test(String(err && err.message || err))) throw err;
          await new Promise((r) => setTimeout(r, 30));
        }
      }
      throw lastError;
    };
  });

  return {
    read,
    async setLangGate(enabled) {
      if (!writeGate) return false;
      try { await writeGate(enabled); return true; } catch { return false; }
    },
    countHit() {
      if (resetPending) {
        resetPending = false;
        if (write) write(0);
        return;
      }
      const current = config.count.get();
      if (write) write(current + 1);
    },
  };
}
