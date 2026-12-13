import { detectThinkingLanguage } from "./thinking-lang.js";

/**
 * 两套判定，谁先命中谁生效。
 *
 * ① 查表（来自 dsh-repeat-guard）：思考段里出现独占一行的空话短句就命中。
 *    快、可控、可增删表项，适合「好。执行。继续。」这类明确词。
 *
 * ② 周期性（来自 dsh-loop-guard）：末尾出现完全重复的片段就算命中。
 *    能抓查表抓不到的，比如每句都不一样但整体在转圈的情况。
 */

/** 默认短句表：模型退化时反复吐的空话，连标点一起写。 */
export const DEFAULT_FRAGMENTS = [
  "好。", "好的。", "是。", "是的。", "行。", "嗯。", "可以。",
  "明白。", "收到。", "了解。", "执行。", "继续。", "确认。",
  "完成。", "搞定。", "写。", "查。", "看。", "做。", "查询。",
  "ok.", "okay.", "sure.", "alright.", "right.", "yes.", "done.",
  "got it.", "let me go.", "let me do it.", "check it.",
];

/** 在 line 的 at 处能匹配到的最长表项长度。 */
function longestFragmentAt(line, at, fragments) {
  let size = 0;
  for (const fragment of fragments) {
    if (fragment.length > size && line.startsWith(fragment, at)) {
      size = fragment.length;
    }
  }
  return size;
}

/** 这一行算几次命中；0 表示不是命中行。 */
function countHits(line, fragments, inlineRepeat) {
  if (fragments.has(line)) return 1;
  if (!inlineRepeat) return 0;
  let at = 0;
  let parts = 0;
  while (at < line.length) {
    const size = longestFragmentAt(line, at, fragments);
    if (size === 0) return 0;
    at += size;
    parts += 1;
  }
  return parts > 1 ? parts : 0;
}

/**
 * 查表判定：连续命中 threshold 次就返回那一行原文。
 * @returns {string|null}
 */
export function findDegenerateLine(text, fragments, threshold, inlineRepeat) {
  let run = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const hits = line === "" ? 0 : countHits(line.toLowerCase(), fragments, inlineRepeat);
    if (hits === 0) {
      run = 0;
      continue;
    }
    run += hits;
    if (run >= threshold) return line;
  }
  return null;
}

/** 末尾连续相同字符的长度（周期性判定要先排除「aaaa」这种）。 */
function trailingRunLength(text) {
  const last = text[text.length - 1];
  let n = 0;
  for (let i = text.length - 1; i >= 0 && text[i] === last; i--) n++;
  return n;
}

/**
 * 周期性判定：末尾是否存在长度为 period 的完全重复，返回重复的字符跨度。
 *
 * 逐步试 1..maxPeriod 的周期长度，取最短的那个：末尾 period 个字符当模板，
 * 往回逐字比对，连续匹配够 minSpan 就算成立。
 *
 * @returns {number} 命中的跨度（字符数），0 表示没命中。
 */
export function trailingCycle(text, maxPeriod, minSpan) {
  if (maxPeriod < 1) return 0;
  const len = text.length;
  const tailRun = trailingRunLength(text);
  for (let period = 1; period <= maxPeriod; period++) {
    // 单字符重复不是「循环」，是卡在一个字上——交给查表那条路处理。
    if (tailRun >= period) continue;
    const need = Math.max(minSpan, 2 * period) - period;
    const limit = Math.min(len - period, need);
    let matched = 0;
    while (matched < limit && text[len - period - 1 - matched] === text[len - 1 - matched]) matched++;
    if (matched >= need) return matched + period;
  }
  return 0;
}

/**
 * 合并判定：先查表（快），再查周期（严）。
 *
 * @returns {{ kind: "fragment", detail: string } | { kind: "cycle", span: number } | null}
 */
/**
 * 所有命中的检测，返回数组。
 *
 * 三套都跑，不复用「命中就返回」那种短路——一段思考可能既在复读、又是繁体，
 * 两边都该提。返回空数组表示都没命中。
 */
export function detectAll(accumulated, config) {
  const hits = [];
  if (config.fragments.size > 0) {
    const line = findDegenerateLine(accumulated, config.fragments, config.threshold, config.inlineRepeat);
    if (line !== null) hits.push({ kind: "fragment", detail: line });
  }
  if (config.cycleEnabled) {
    const span = trailingCycle(accumulated, config.maxPeriod, config.minSpan);
    if (span > 0) hits.push({ kind: "cycle", span });
  }
  if (config.langCheckEnabled) {
    const lang = detectThinkingLanguage(accumulated, config.minEnglishLetters ?? 30);
    if (lang) hits.push({ kind: "lang", lang });
  }
  return hits;
}

/** 兼容旧调用：取第一个命中。 */
export function detect(accumulated, config) {
  const hits = detectAll(accumulated, config);
  return hits.length ? hits[0] : null;
}
