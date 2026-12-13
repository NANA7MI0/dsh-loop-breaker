import z from "@deepseek-ai/schemastery";
import { DEFAULT_FRAGMENTS } from "./detect.js";

export { DEFAULT_FRAGMENTS };

/** 连续命中多少次才拦（默认 3：连 3 次才算真复读）。 */
export const DEFAULT_THRESHOLD = 3;
/** 默认关闭行内重复检测：只认独占一行的整句。 */
export const DEFAULT_INLINE_REPEAT = false;
/** 周期性判定：最长考虑多长的周期（字符）。 */
export const DEFAULT_MAX_PERIOD = 160;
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
/** 纯英文判定门槛：剥掉代码后字母数超过它、且汉字为 0，才算纯英文。30 个字母约 6 个词，够判断了。 */
export const DEFAULT_MIN_ENGLISH_LETTERS = 30;

/** 纯推理空转：连续多少步只有思考、没有正文与工具调用才提醒（默认 3）。 */
export const DEFAULT_MAX_THINKING_STEPS = 3;
/** 单步思考少于这么多字符不参与判定。 */
export const DEFAULT_MIN_REASONING_CHARS = 2048;
/** 与上一步思考的包含率达到多少算「复述材料」（默认 0.8，0 关闭）。 */
export const DEFAULT_SIMILARITY_THRESHOLD = 0.8;
/** 每个会话最多提醒几次，防止反复干预。 */
export const DEFAULT_MAX_FIRES = 4;
/** 空转提醒文案。 */
export const DEFAULT_STALL_TEXT =
  "你连续 {步数} 步只在推理、没有产出（既没有正文也不调用工具）。停止空转，直接执行下一步或把结论落盘。";
export const DEFAULT_STALL_SUMMARY = "已打断纯推理空转";

/** 思考语言不对时的提醒。 */
export const DEFAULT_LANG_TEXT =
  "上一段思考不是简体中文（{类型}），已截断。接下来请用简体中文思考；" +
  "代码、命令、路径、报错原文照抄原文不用翻。";
export const DEFAULT_LANG_SUMMARY = "已打断非中文思考";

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
  minEnglishLetters: z.number().default(DEFAULT_MIN_ENGLISH_LETTERS).volatile(),
  langText: z.string().default(DEFAULT_LANG_TEXT).volatile(),
  langSummary: z.string().default(DEFAULT_LANG_SUMMARY).volatile(),
  resumeText: z.string().default(DEFAULT_RESUME_TEXT).volatile(),
  escalateText: z.string().default(DEFAULT_ESCALATE_TEXT).volatile(),
  resumeSummary: z.string().default(DEFAULT_RESUME_SUMMARY).volatile(),
  escalateSummary: z.string().default(DEFAULT_ESCALATE_SUMMARY).volatile(),
  maxThinkingSteps: z.number().default(DEFAULT_MAX_THINKING_STEPS).volatile(),
  minReasoningChars: z.number().default(DEFAULT_MIN_REASONING_CHARS).volatile(),
  similarityThreshold: z.number().default(DEFAULT_SIMILARITY_THRESHOLD).volatile(),
  maxFires: z.number().default(DEFAULT_MAX_FIRES).volatile(),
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
    minEnglishLetters: value.minEnglishLetters,
    langText: value.langText,
    langSummary: value.langSummary,
    resumeText: value.resumeText,
    escalateText: value.escalateText,
    resumeSummary: value.resumeSummary,
    escalateSummary: value.escalateSummary,
    maxThinkingSteps: value.maxThinkingSteps,
    minReasoningChars: value.minReasoningChars,
    similarityThreshold: value.similarityThreshold,
    maxFires: value.maxFires,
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
      minEnglishLetters: config.minEnglishLetters.get(),
      langText: config.langText.get(),
      langSummary: config.langSummary.get(),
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
  let resetPending = true;

  ctx.inject(["settings"], (settingsCtx) => {
    const settings = settingsCtx.settings;
    settingsCtx.effect(() => settings.configure({ auto: false }, ctx.fiber));
    write = (count) => {
      const revision = settings.describe().find((e) => e.ns === ENTRY_ID)?.revision;
      settings.update(ENTRY_ID, { count }, revision).catch(() => {});
    };
  });

  return {
    read,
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
