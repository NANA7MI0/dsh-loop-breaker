/**
 * 思考语言检测：判断模型是不是在用简体中文思考。
 *
 * 两类命中：
 *   ① 繁体专用字出现——只收「简体完全不同形」的字，出现就算是繁体
 *   ② 剥掉代码/路径/URL 之后，一个汉字都没有、字母却很多——纯英文思考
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
    .replace(/\`\`\`[\s\S]*?\`\`\`/g, " ")
    .replace(/\`[^\`\n]*\`/g, " ")
    .replace(/https?:\/\/[^\s)]+/g, " ")
    .replace(/(^|[\s(])\/[\w.@-]+(\/[\w.@-]+)+/g, " ")
    .replace(/[\w.-]+\.(js|mjs|cjs|ts|tsx|jsx|json|yml|yaml|md|sh|py|txt|log|toml|ini)\b/g, " ");
}

/** 统计汉字数和拉丁字母数。 */
export function countScripts(text) {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (text.match(/[a-zA-Z]/g) || []).length;
  return { cjk, latin };
}

/**
 * 判断这段思考是不是该拦。
 * @param text 累积的思考文本
 * @param minLatin 纯英文判定门槛：拉丁字母数超过它、且汉字为 0，才算纯英文
 */
export function detectThinkingLanguage(text, opts = {}) {
  const minLatin = typeof opts === "number" ? opts : Number(opts.minLatin ?? 80);
  const minTraditional = Number(opts.minTraditional ?? 8);
  const traditionalRatio = Number(opts.traditionalRatio ?? 0.08);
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
