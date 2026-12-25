/**
 * 思考语言检测：判断模型是不是在用简体中文思考。
 *
 * 三类命中：
 *   ① 繁体专用字出现——只收「简体完全不同形」的字，出现就算是繁体
 *   ② 剥掉代码/路径/URL 之后，一个汉字都没有、字母却很多——纯英文思考
 *   ③ 汉字和英文混在一起，夹整句英文或英文占比过高——中英混杂思考
 *
 * 不误伤的前提：
 *   · 繁体表里不收简繁同形字（我、面、本、行、理、果、示、能、限、出、常、案、系、端、硬、置、功、泛、更、新、升、版）
 *   · 判英文前先剥掉代码块、行内代码、URL、文件路径、带扩展名的文件名
 */

/**
 * 繁体专用字。
 * 只收「简体写法与它完全不同」的字；简繁同形的一个都不收，否则简体文本也会命中。
 */
export const TRADITIONAL_MARKERS = new Set(
  [
    "這個裡説麼們來過還發給對開關",
    "數網絡終設備統軟體資訓檔時問題現據點擊選擇確認頁",
    "應該錯誤異處執測試驗證結顯聯繫於",
    "設選項權廣轉換變級釋實際",
    "為與將從間態響請輸視隱"
  ].join("")
);

/** 剥掉代码块、行内代码、URL、路径、带扩展名的文件名，只留自然语言。 */
export function stripNonProse(text) {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    // 流式输出中代码块还没闭合（结尾的 ``` 还没来）：同样当代码剥掉，否则里面的命令会被当成英文散文。
    .replace(/```[\s\S]*$/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    // 流式中途还没闭合的行内代码。
    .replace(/`[^`\n]*$/g, " ")
    .replace(/https?:\/\/[^\s)]+/g, " ")
    // 命令替换、变量、token 串、裸域名都算合法英文。
    .replace(/\$\([^)]*\)/g, " ")
    .replace(/\$\{[^}]*\}/g, " ")
    .replace(/\bghp_[A-Za-z0-9_]+\b/g, " ")
    .replace(/\bgithub_pat_[A-Za-z0-9_]+\b/g, " ")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, " ")
    .replace(/\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|cn|dev|ai|sh)\b/gi, " ")
    .replace(/(^|[\s(])\/[\w.@-]+(\/[\w.@-]+)+/g, " ")
    .replace(/(?:~|\.{1,2})\/[\w.@-]+(?:\/[\w.@-]+)*/g, " ")
    .replace(/[\w.-]+\.(js|mjs|cjs|ts|tsx|jsx|json|yml|yaml|md|sh|py|txt|log|toml|ini)\b/g, " ")
    // 代码标识符（snake_case、camelCase、PascalCase）不算英文自然语言：
    .replace(/\b[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+\b/g, " ")
    .replace(/\b[a-z][a-z0-9]*(?:[A-Z][A-Za-z0-9]*)+\b/g, " ")
    .replace(/\b[A-Z][a-z0-9]+(?:[A-Z][A-Za-z0-9]*)+\b/g, " ");
}

/** 统计汉字数和拉丁字母数。 */
export function countScripts(text) {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (text.match(/[a-zA-Z]/g) || []).length;
  return { cjk, latin };
}

/** 中英混杂：连续多少个英文词、合计多少字母，才算夹了一整句英文。 */
const MIXED_RUN_WORDS = 8;
const MIXED_RUN_LATIN = 40;
/** 中英混杂：拉丁字母 ÷（拉丁字母 + 汉字 × 2）达到这个占比，且拉丁字母不少于 MIXED_MIN_LATIN。 */
const MIXED_RATIO = 0.55;
const MIXED_MIN_LATIN = 60;

/** 剥掉代码后，找最长的一串连续英文词（ASCII 标点/数字不断串，遇到汉字等非 ASCII 字符断开）；按英文词计数。 */
function longestLatinRun(prose) {
  let bestWords = 0;
  let bestLetters = 0;
  let words = 0;
  let letters = 0;
  const flush = () => {
    if (words > bestWords || (words === bestWords && letters > bestLetters)) {
      bestWords = words;
      bestLetters = letters;
    }
    words = 0;
    letters = 0;
  };
  const isLetter = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  let i = 0;
  while (i < prose.length) {
    const code = prose.charCodeAt(i);
    if (code >= 128) {
      flush();
      i += 1;
      continue;
    }
    if (isLetter(code)) {
      let count = 0;
      while (i < prose.length) {
        const c = prose.charCodeAt(i);
        if (isLetter(c)) { count += 1; i += 1; }
        else if ((c === 39 || c === 45) && i + 1 < prose.length && isLetter(prose.charCodeAt(i + 1))) { i += 1; }
        else break;
      }
      words += 1;
      letters += count;
      continue;
    }
    i += 1;
  }
  flush();
  return { words: bestWords, letters: bestLetters };
}

/**
 * 判断这段思考是不是该拦。
 * @param text 累积的思考文本
 * @param opts 数字＝纯英文门槛（兼容旧调用）；对象可用 minLatin / minMixedWords / minMixedRunLatin / mixedRatio / mixedMinLatin 覆盖
 */
export function detectThinkingLanguage(text, opts = {}) {
  const cfg = typeof opts === "number" ? { minLatin: opts } : opts ?? {};
  const minLatin = Number(cfg.minLatin ?? 80);
  const minTraditional = Number(cfg.minTraditional ?? 8);
  const traditionalRatio = Number(cfg.traditionalRatio ?? 0.08);
  const mixedWords = Number(cfg.minMixedWords ?? MIXED_RUN_WORDS);
  const mixedRunLatin = Number(cfg.minMixedRunLatin ?? MIXED_RUN_LATIN);
  const mixedRatio = Number(cfg.mixedRatio ?? MIXED_RATIO);
  const mixedMinLatin = Number(cfg.mixedMinLatin ?? MIXED_MIN_LATIN);
  const prose = stripNonProse(text);

  // 繁体不能「出现一个字就判」：中文思考里偶尔冒一个繁体字是常态，
  // 按单位置判会让每一步都命中、每步都被切，形成死循环（2026-12-14 实测）。
  // 改成双门槛：繁体字绝对数够多，且占汉字比例够高。
  let traditional = 0;
  for (const ch of prose) {
    if (TRADITIONAL_MARKERS.has(ch)) traditional += 1;
  }
  const { cjk, latin } = countScripts(prose);
  if (traditional >= minTraditional && traditional / Math.max(1, cjk) >= traditionalRatio) {
    return { kind: "traditional", count: traditional, ratio: traditional / Math.max(1, cjk) };
  }

  if (cjk === 0 && latin > minLatin) {
    return { kind: "english", latin };
  }

  if (cjk > 0 && latin > 0) {
    const run = longestLatinRun(prose);
    const ratio = latin / (latin + cjk * 2);
    if ((run.words >= mixedWords && run.letters >= mixedRunLatin) || (latin >= mixedMinLatin && ratio >= mixedRatio)) {
      return {
        kind: "mixed",
        latin,
        cjk,
        ratio: Math.round(ratio * 100) / 100,
        words: run.words,
        letters: run.letters,
      };
    }
  }

  return null;
}

/**
 * 这个模型是否在「语言检查豁免」名单里。
 *
 * 名单写法（统一转小写、去首尾空白；数组或 Set 都行）：
 *   · "provider/model" —— 精确匹配该 provider 下的该 model（model 自身可含 "/"）
 *   · "provider/*"     —— 整组 provider 豁免
 *   · 裸 "model"       —— 只按 model 匹配：任意 provider 下这个模型名（不拿它当 provider）
 * 缺 provider 或 model 时不豁免（保持原行为）。
 * 豁免只跳过语言检查；复读 / 周期 / 空转 / 正文刷屏照常。
 */
export function isLangExempt(provider, model, list) {
  const p = String(provider ?? "").trim().toLowerCase();
  const m = String(model ?? "").trim().toLowerCase();
  if (!p || !m) return false;
  const raw = list instanceof Set ? list : Array.isArray(list) ? list : [];
  for (const rawItem of raw) {
    const item = String(rawItem ?? "").trim().toLowerCase();
    if (!item) continue;
    const slash = item.indexOf("/");
    if (slash >= 0) {
      const prov = item.slice(0, slash);
      const mod = item.slice(slash + 1);
      if (prov === p && (mod === "*" || mod === m)) return true;
    } else if (item === m) {
      return true;
    }
  }
  return false;
}
