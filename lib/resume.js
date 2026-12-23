/**
 * 掐断之后要让本轮继续，而不是停下来等用户输入。
 *
 * 做法：在 `agent/turn-stopping`（本轮边界提交前）调 `agent.steer(...)` 推一条输入，
 * 机器就会再跑一步。
 *
 * 三种提醒：
 *   · 复读   → 叫它直接执行
 *   · 语言   → 叫它用简体中文思考
 *   · 升级   → 连续多轮被打断，叫它先落盘再压缩
 *
 * 同时命中复读和语言时推**两条**：先报复读，紧接着报语言。
 * 升级的判据是连续轮数（一轮里被打断几次只算一轮，下一轮没打断就清零）。
 */
import { createUserMessage } from "@deepseek-ai/dsh-llm";

/** 取某个会话的轮次状态，没有就建一个。 */
function roundsOf(state, sessionId) {
  let r = state.rounds.get(sessionId);
  if (!r) {
    r = { consecutive: 0, thisRoundHit: false };
    state.rounds.set(sessionId, r);
  }
  return r;
}

/** 记一次命中：标记本轮被打断过，顺便记住命中了哪些。 */
export function markHit(state, sessionId, hits) {
  roundsOf(state, sessionId).thisRoundHit = true;
  state.lastHit.set(sessionId, Array.isArray(hits) ? hits : [hits]);
}

/**
 * 轮末结算：本轮被打断过就 consecutive+1，没被打断就清零。
 * @returns 结算后的连续轮数
 */
export function settleRound(state, sessionId) {
  const r = roundsOf(state, sessionId);
  if (r.thisRoundHit) {
    r.consecutive += 1;
    r.thisRoundHit = false;
  } else {
    r.consecutive = 0;
  }
  return r.consecutive;
}

/** 把一个命中转成人话。 */
function describe(hit) {
  if (!hit) return { text: "重复", type: "重复" };
  if (hit.kind === "fragment") return { text: hit.detail ?? "短句复读", type: "短句复读" };
  if (hit.kind === "cycle") return { text: "周期性循环 " + hit.span + " 字符", type: "周期性循环" };
  if (hit.kind === "restated") {
    return { text: hit.detail ?? "与上一步重复 " + Math.round((hit.similarity ?? 0) * 100) + "%", type: "跨步复述" };
  }
  if (hit.kind === "lang") {
    const l = hit.lang ?? {};
    if (l.kind === "mixed") {
      return {
        text: "中英混杂（英文 " + Math.round((l.ratio ?? 0) * 100) + "%，连续英文 " + (l.words ?? 0) + " 词）",
        type: "中英混杂",
      };
    }
    return {
      text: l.kind === "traditional" ? "出现繁体字「" + (l.sample ?? "") + "」" : "整段是英文",
      type: l.kind === "traditional" ? "繁体" : "英文",
    };
  }
  return { text: "重复", type: "重复" };
}

/** 语言提醒的文案（stream-guard 的下一步注入与 reviveTurn 共用一份）。 */
export function langReminderText(hit, config) {
  const d = describe(hit);
  return config.langText.replace("{类型}", d.type).replace("{命中}", d.text);
}

export function reviveTurn(state, agent, config) {
  const sessionId = agent.session.id;
  // 一轮结束：连续英文步数清零（保底计数只在一轮之内累计）
  if (state.langStreak instanceof Map) state.langStreak.set(sessionId, 0);

  const consecutive = settleRound(state, sessionId);

  if (!state.pending.has(sessionId)) return;
  state.pending.delete(sessionId);
  if (state.langHint instanceof Map) state.langHint.delete(sessionId);

  const hits = state.lastHit.get(sessionId) ?? [];
  state.lastHit.delete(sessionId);
  const stallReason = state.stallHits?.get(sessionId);
  state.stallHits?.delete(sessionId);

  const repeated = hits.filter((h) => h.kind === "fragment" || h.kind === "cycle" || h.kind === "restated");
  const lang = hits.find((h) => h.kind === "lang");

  const messages = [];

  // ① 复读：先报
  if (repeated.length > 0) {
    const detail = repeated.map(describe).map((d) => d.text).join(" + ");
    if (consecutive >= config.escalateAfter) {
      messages.push({
        text: config.escalateText.replace("{次数}", String(consecutive)).replace("{命中}", detail),
        summary: config.escalateSummary,
      });
      console.log("[loop-breaker] 连续 " + consecutive + " 轮被打断，升级提醒：会话=" + sessionId);
      state.rounds.delete(sessionId);
    } else {
      messages.push({
        text: config.resumeText.replace("{命中}", detail),
        summary: config.resumeSummary,
      });
      console.log("[loop-breaker] 复读，续跑一步（连续第 " + consecutive + " 轮）：会话=" + sessionId);
    }
  }

  // ② 语言：紧接着报
  if (lang) {
    const d = describe(lang);
    messages.push({
      text: config.langText.replace("{类型}", d.type).replace("{命中}", d.text),
      summary: config.langSummary,
    });
    console.log("[loop-breaker] 思考语言不对，提醒用简体中文：会话=" + sessionId + " 类型=" + d.type);
  }

  // ②.5 严格中文闸门解除：叫它继续执行
  if (hits.some((h) => h && h.kind === "gate")) {
    messages.push({ text: "【思考语言】已用简体中文思考，严格中文闸门解除，继续执行。", summary: "严格中文闸门解除" });
  }

  // ③ 空转：连续几步只推理、没有产出
  if (stallReason !== undefined) {
    messages.push({
      text: config.stallText.replace("{步数}", String(config.maxThinkingSteps)),
      summary: config.stallSummary,
    });
    console.log("[loop-breaker] 纯推理空转，提醒落地 | 会话=" + sessionId + " | 原因=" + stallReason);
  }

  // ④ 兜底：命中但两类都没归进去（理论上不会到这儿）
  if (messages.length === 0) {
    const detail = hits.map(describe).map((d) => d.text).join(" + ") || "重复";
    messages.push({
      text: config.resumeText.replace("{命中}", detail),
      summary: config.resumeSummary,
    });
    console.log("[loop-breaker] 兜底提醒：会话=" + sessionId);
  }

  for (const m of messages) {
    agent.steer(
      createUserMessage({
        content: [{ type: "text", text: m.text }],
        source: {
          kind: "plugin:dsh-loop-breaker",
          form: "notice",
          summary: m.summary,
        },
      })
    );
  }
}
