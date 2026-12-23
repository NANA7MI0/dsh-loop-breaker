/**
 * `llm/stream` 监听器：包一层上游流，思考段命中退化就补完流并提前结束。
 *
 * 思考段（reasoning-delta）跑查表、周期性、语言和跨调用复述四类判定；
 * 正文段（text-delta）只做刷屏检测，正常内容原样透传。
 *
 * 命中的处理分三种：
 *
 *   · **语言命中**（繁体 / 纯英文）——**立即截断，不往下探**。
 *     英文思考不存在「这句刚好是最后一句、属正常收尾」这回事，
 *     多探一格只会让模型多吐一段。
 *
 *   · **跨调用复述**（上一步的推理材料重现到本步）——**同样立即截断**。
 *     整段材料重述说明不是收尾，再探一格只会继续复述。
 *
 *   · **单步复读**（查表 / 周期性）——往下探一格再决定。
 *     因为「好。」这类短句经常就是思考的最后一句，探到后面换成正文或收尾，
 *     说明它是正常结束，不该拦。
 */
import { detectAll } from "./detect.js";
import { isLangExempt, stripNonProse } from "./thinking-lang.js";
import { LoopDetector } from "./stall-detector.js";
import { CrossCallDetector } from "./cross-call.js";
import { langReminderText } from "./resume.js";

/** 跨调用复述的分数转成人话，日志与提醒共用一份措辞。 */
function restateDetail(score) {
  return "与上一步重复 " + Math.round(score * 100) + "%";
}

/** 把一个命中转成人话。 */
function describe(hit) {
  if (hit.kind === "fragment") return hit.detail;
  if (hit.kind === "cycle") return "周期性循环 " + hit.span + " 字符";
  if (hit.kind === "lang") {
    const l = hit.lang ?? {};
    if (l.kind === "traditional") return "繁体「" + l.sample + "」";
    return l.kind === "mixed" ? "中英混杂" : "整段英文";
  }
  if (hit.kind === "restated") return hit.detail ?? restateDetail(hit.similarity ?? 0);
  return "重复";
}

async function* guardStream(downstream, sessionId, state, readConfig, countHit, onHit, exempt) {
  const iterator = downstream[Symbol.asyncIterator]();
  // 命中语言豁免的模型（本地小模型）时，只把语言检查临时关掉；复读/周期/空转/正文刷屏照常。
  const readCfg = () => {
    const c = readConfig();
    return exempt && exempt(c) ? { ...c, langCheckEnabled: false } : c;
  };
  let accumulated = "";
  let deltaCount = 0;
  let hasOutput = false;
  // 正文累积：只用于「正文刷屏」这一类判定，不复用思考段的累积。
  let textAcc = "";
  // 语言命中：不再立即切流（那样每步都切、提醒又引发下一轮，形成死循环），
  // 只记标记，本步结束时提醒一次；不设轮内/会话上限，每步最多一次。
  let langHit = null;
  // 保底：同一轮里「连续几步」都撞语言（每步只计一次）；到 2 步就当场切流并提醒，计数归零。
  let sawLangThisStep = false;

  /** 严格中文闸门是否正封锁这个会话。 */
  const gateActive = () => sessionId !== undefined && state.langGate instanceof Map && state.langGate.has(sessionId);
  // 开关被关掉时，不再继续封锁。
  if (gateActive() && !readCfg().langGateEnabled) state.langGate.delete(sessionId);

  /** 严格中文闸门结算：中文思考解锁；否则累计封锁步数，到上限自动放行。 */
  function settleLangGate(langHitInStep) {
    if (sessionId === undefined || !(state.langGate instanceof Map)) return;
    const gate = state.langGate.get(sessionId);
    if (!gate) return;
    // 只有本步真的用中文思考才算解锁：真正数汉字，短英文没到检测门槛也不放过。
    let cjkCount = 0;
    try { cjkCount = ((stripNonProse(accumulated).match(/[\u4e00-\u9fff]/g) || []).length); } catch { cjkCount = 0; }
    if (!langHitInStep && cjkCount >= 10) {
      state.langGate.delete(sessionId);
      // 解锁后让本轮继续跑下一步（否则这一步的操作被丢弃，回合结束就停住了）。
      if (state.pending instanceof Set) state.pending.add(sessionId);
      if (state.lastHit instanceof Map) state.lastHit.set(sessionId, [{ kind: "gate" }]);
      return;
    }
    gate.steps += 1;
    if (gate.steps >= LANG_GATE_MAX_STEPS) {
      state.langGate.delete(sessionId);
      if (!(state.langHint instanceof Map)) state.langHint = new Map();
      state.langHint.set(sessionId, LANG_GATE_GIVEUP_TEXT);
      if (state.pending instanceof Set) state.pending.add(sessionId);
      try { onHit(sessionId, [{ kind: "gate" }]); countHit(); } catch { /* 不影响主流程 */ }
      console.log("[loop-breaker] 严格中文闸门连续 " + LANG_GATE_MAX_STEPS + " 步未用中文，已自动放行 | 会话=" + sessionId);
    }
  }

  /** 本会话的跨调用判定器；没有就建一个，并同步最新配置。 */
  function crossCall(config) {
    if (sessionId === undefined) return undefined;
    if (!state.crossCalls) state.crossCalls = new Map();
    let detector = state.crossCalls.get(sessionId);
    if (!detector) {
      detector = new CrossCallDetector(config);
      state.crossCalls.set(sessionId, detector);
    }
    detector.config = config;
    return detector;
  }

  /** 把本步推理记成下一步的比较材料；短步不覆盖上一步。 */
  function rememberCrossCall(config) {
    crossCall(config)?.observe(accumulated);
  }

  /** 掐断：记一次、推 pending、补 block-end 和 finish。 */
  function* cut(chunk, hits, reason) {
    rememberCrossCall(readCfg());
    countHit();
    if (sessionId !== undefined) {
      onHit(sessionId, hits);
      state.pending.add(sessionId);
      state.stalls?.get(sessionId)?.reset();
    }
    console.log(
      "[loop-breaker] " + reason + " | 会话=" + (sessionId ?? "无") +
        " | 类型=" + hits.map((h) => h.kind).join("+") +
        " | 累计=" + accumulated.length + " 字符 / " + deltaCount + " 块" +
        " | 命中=" + JSON.stringify(hits.map(describe).join(" + "))
    );
    yield chunk;
    yield { type: "block-end", index: chunk.index, block: { type: "reasoning", text: accumulated } };
    yield { type: "finish", reason: { kind: "stop" } };
  }

  /** 正文刷屏截断：补 block-end（type text）与 finish，后续不再输出。 */
  function* cutText(chunk, hits) {
    // 正文刷屏也是调用提前结束，同样要把本步推理记成下一步的比较材料。
    rememberCrossCall(readCfg());
    countHit();
    if (sessionId !== undefined) {
      onHit(sessionId, hits);
      state.pending.add(sessionId);
      state.stalls?.get(sessionId)?.reset();
    }
    console.log(
      "[loop-breaker] 检出正文刷屏，已截断 | 会话=" + (sessionId ?? "无") +
        " | 命中=" + JSON.stringify(hits.map(describe).join(" + ")) +
        " | 累计=" + textAcc.length + " 字符"
    );
    yield chunk;
    yield { type: "block-end", index: chunk.index, block: { type: "text", text: textAcc } };
    yield { type: "finish", reason: { kind: "stop" } };
  }

  try {
    /** 一步结束：喂给空转判定器；连续空转就排队，由轮末推提醒。 */
    function observeStep() {
      if (sessionId === undefined) return;
      // 老夹具/其它调用方可能只给了 pending，没有 stalls；这里补一个空 Map，别整条流崩掉。
      if (!(state.stalls instanceof Map)) state.stalls = new Map();
      if (!(state.pending instanceof Set)) state.pending = new Set();
      if (!(state.stallHits instanceof Map)) state.stallHits = new Map();
      if (!(state.rounds instanceof Map)) state.rounds = new Map();
      if (!(state.lastHit instanceof Map)) state.lastHit = new Map();
      const config = readCfg();
      rememberCrossCall(config);
      let detector = state.stalls.get(sessionId);
      if (!detector) {
        detector = new LoopDetector(config);
        state.stalls.set(sessionId, detector);
      }
      detector.config = config;
      // 这一步没撞语言 → 连续计数清零（连续 2 步才触发保底）。
      if (!sawLangThisStep && state.langStreak instanceof Map) state.langStreak.set(sessionId, 0);
      const langHitThisStep = langHit !== null;
      // 语言命中：本步结束时提醒一次（不切流）；每步最多一次，轮内与会话都不设上限。
      if (langHit) {
        countHit(); // 语言提醒也算一次拦截，面板累计计数与命中日志保持一致
        onHit(sessionId, [langHit]);
        const hit = langHit;
        langHit = null;
        // 命中就进入冷却期：接下来 LANG_BOOST_STEPS 步持续带强化提醒。
        if (!(state.langBoost instanceof Map)) state.langBoost = new Map();
        state.langBoost.set(sessionId, LANG_BOOST_STEPS);
        // 这一步里已经吐出正文（模型已经在正常回复）就不再提醒：
        // 否则用户看到的是「回复完了又弹一条『思考不是简体中文』」，纯属多余。
        if (textAcc.length > 0) {
          console.log("[loop-breaker] 语言命中但本步已有正文回复，不提醒 | 会话=" + sessionId);
        } else {
          // 不当场 agent.steer（那样界面会闪一条「排队消息」气泡）。记下提醒文本，
          // 下一步请求进来时塞进 messages（只进模型、不进会话，界面看不见）；
          // 同时进 pending 兜底：若这一步就结束 turn（没有下一步请求），turn-stopping 会照旧发。
          if (!(state.langHint instanceof Map)) state.langHint = new Map();
          state.langHint.set(sessionId, langReminderText(hit, readCfg()));
          state.pending.add(sessionId);
          console.log("[loop-breaker] 语言提醒（记下，下一步请求时注入） | 会话=" + sessionId);
        }
      }
      settleLangGate(langHitThisStep);
      detector.observe({ reasoning: accumulated, hasOutput });
      const reason = detector.takeFire();
      if (reason !== undefined) {
        state.stallHits.set(sessionId, reason);
        state.pending.add(sessionId);
        console.log(
          "[loop-breaker] 纯推理空转，已排队提醒 | 会话=" + sessionId +
            " | 原因=" + reason + " | 本步=" + accumulated.length + " 字符"
        );
      }
    }

    for (;;) {
      const step = await iterator.next();
      if (step.done) {
        observeStep();
        return;
      }
      const chunk = step.value;
      // 严格中文闸门封锁期间：白名单只放行思考段（含收尾的 usage/finish），其余一切块
      // （正文、工具调用块、以及将来新增的任何块类型）全部丢弃，不再逐类枚举漏网。
      if (gateActive()) {
        const allowed =
          chunk.type === "reasoning-delta" ||
          (chunk.type === "block-start" && chunk.blockType === "reasoning") ||
          (chunk.type === "block-end" && chunk.block && chunk.block.type === "reasoning") ||
          chunk.type === "usage" ||
          chunk.type === "finish";
        if (!allowed) continue;
      }
      if (chunk.type === "text-delta" || chunk.type === "tool-call-delta" || chunk.type === "tool-call") hasOutput = true;

      if (chunk.type === "text-delta") {
        // 正文刷屏：只认周期性循环，不认短语池——正文里「好的/可以」太常见。
        // 长度先到 minSpan 才有资格判，正常短回复不会触发。
        if (textAcc.length < 200_000) textAcc += chunk.text;
        const cfg = readCfg();
        if (cfg.textRepeatEnabled !== false && cfg.cycleEnabled !== false && textAcc.length >= cfg.minSpan) {
          const hits = detectAll(textAcc, cfg).filter((h) => h.kind === "cycle");
          if (hits.length > 0) {
            yield* cutText(chunk, hits);
            return;
          }
        }
        yield chunk;
        continue;
      }

      if (chunk.type === "reasoning-delta") {
        accumulated += chunk.text;
        deltaCount++;

        const config = readCfg();
        const hits = detectAll(accumulated, config);

        // 跨调用复述：上一步的推理材料有多少重现到本步（阈值 similarityThreshold，0 关闭）。
        // 命中占一次 maxFires 预算；预算用完就整条静默，不再对本就停不下来的模型无限截断。
        const crossDetector = crossCall(config);
        const restated = crossDetector?.peek(accumulated) ?? null;
        const restatedHit = restated !== null && crossDetector.takeFire()
          ? { kind: "restated", similarity: restated, detail: restateDetail(restated) }
          : null;
        if (restatedHit !== null) hits.push(restatedHit);

        if (hits.length === 0) {
          yield chunk;
          continue;
        }

        const langHits = hits.filter((h) => h.kind === "lang");
        const repeatHits = hits.filter((h) => h.kind !== "lang");

        // ① 语言命中：平时只记标记、不切流（切流会让模型永远走不出「被切→再思考→又被切」的环）。
        // 保底：同一轮里连续 2 步都命中语言 → 当场切流并提醒，计数归零（用户点名要的兜底）。
        if (langHits.length > 0) {
          langHit = langHits[0];
          if (!sawLangThisStep) {
            sawLangThisStep = true;
            if (!(state.langStreak instanceof Map)) state.langStreak = new Map();
            const n = (state.langStreak.get(sessionId) || 0) + 1;
            if (n >= 2) {
              const gateOn = readCfg().langGateEnabled === true;
              // 严格中文闸门开启时：连续 2 步命中不截断思考，直接进入封锁（只丢操作块）。
              if (!gateOn) {
                state.langStreak.set(sessionId, 0);
                if (!(state.langHint instanceof Map)) state.langHint = new Map();
                state.langHint.set(sessionId, langReminderText(langHits[0], readCfg()));
                if (!(state.langBoost instanceof Map)) state.langBoost = new Map();
                state.langBoost.set(sessionId, LANG_BOOST_STEPS);
                yield* cut(chunk, hits, "同一轮连续 2 步非中文思考，已掐断");
                return;
              }
              if (!(state.langGate instanceof Map)) state.langGate = new Map();
              if (!state.langGate.has(sessionId)) state.langGate.set(sessionId, { steps: 0 });
              if (!(state.langHint instanceof Map)) state.langHint = new Map();
              state.langHint.set(sessionId, langReminderText(langHits[0], readCfg()));
              if (!(state.langBoost instanceof Map)) state.langBoost = new Map();
              state.langBoost.set(sessionId, LANG_BOOST_STEPS);
            }
            state.langStreak.set(sessionId, n);
          }
        }

        // ② 跨调用复述：同样立刻切。整段材料都重现了，再探只会多吐一块。
        // 严格中文闸门封锁期间不切：封锁期间只放行思考，让它用中文思考来解锁。
        if (restatedHit !== null && !gateActive()) {
          yield* cut(chunk, repeatHits, "检出跨步复述，已掐断");
          return;
        }

        // ③ 单步复读：探一格，判是不是正常收尾
        if (repeatHits.length > 0 && !gateActive()) {
          const probe = await iterator.next();
          if (!probe.done && probe.value.type === "reasoning-delta") {
            yield* cut(chunk, hits, "检出思考复读，已掐断");
            return;
          }
          console.log(
            "[loop-breaker] 复读命中位于思考段末尾，未拦截 | 会话=" + (sessionId ?? "无") +
              " | 命中=" + JSON.stringify(repeatHits.map(describe).join(" + "))
          );
          yield chunk;
          if (!probe.done) yield probe.value;
          continue;
        }
      }

      yield chunk;
    }
  } catch (error) {
    // 上游流报错时也要收口，下一步才不会拿上上步的材料做比较。
    try { rememberCrossCall(readCfg()); } catch { /* 记录失败不盖住原错误 */ }
    throw error;
  } finally {
    try {
      await iterator.return?.();
    } catch {
      /* 上游已经结束或关闭，无需处理 */
    }
  }
}

/**
 * @param onHit 命中时回调，标记本轮被打断过（用于轮末结算连续轮数）。
 */
/**
/** 每步都挂在系统提示末尾的常驻语言约束（没有命中时也挂）。 */
const LANG_ALWAYS_TEXT = "【思考语言】本步思考必须全程使用简体中文；代码、命令、路径、报错原文照抄，不要用英文或繁体思考。";
/** 命中后接下来多少步继续带强化提醒（含命中后的下一步）。 */
const LANG_BOOST_STEPS = 5;
/** 冷却期内的强化提醒。 */
const LANG_BOOST_TEXT = "【思考语言强制要求】继续用简体中文思考，不许用英文或繁体；代码、命令、路径、报错原文照抄原文，其他不用翻。";
/** 严格中文闸门：最多连续封锁多少步，仍未用中文思考就自动放行。 */
const LANG_GATE_MAX_STEPS = 5;
/** 封锁期间的强制说明。 */
const LANG_GATE_TEXT = "【思考语言强制要求】只有思考全程使用简体中文，后续操作才不会被中断。请先用简体中文思考；在思考使用简体中文之前，不要调用工具、不要输出正文。";
/** 连续封锁到上限自动放行时的说明。 */
const LANG_GATE_GIVEUP_TEXT = "【思考语言】已连续 5 步没有用简体中文思考，自动恢复操作。请改用简体中文思考。";

/** system-prompt/assemble waterfall：每步都往系统提示末尾挂一段语言约束（命中后换强化文案）。
 * 只给模型看，不进会话、界面不会出现「插话」气泡。宿主签名有 2 参和 3 参两种，照 dsh-purge 的写法兜住。
 */
export function makeLangAssembleHandler(state) {
  return async (...args) => {
    const assembly = args[0];
    const context = args[1];
    const next = typeof args[args.length - 1] === "function" && args.length >= 3 ? args[args.length - 1] : null;
    let assembled = assembly;
    if (next) {
      try { assembled = await next(); } catch { assembled = assembly; }
    }
    try {
      const sid = context && context.session && context.session.id;
      if (sid !== undefined && assembled && Array.isArray(assembled.sections)) {
        const hint = state.langHint instanceof Map ? state.langHint.get(sid) : undefined;
        const boost = state.langBoost instanceof Map ? (state.langBoost.get(sid) || 0) : 0;
        const gated = state.langGate instanceof Map && state.langGate.has(sid);
        let text = LANG_ALWAYS_TEXT;
        if (gated) {
          text = LANG_GATE_TEXT;
          if (state.langHint instanceof Map) state.langHint.delete(sid);
        } else if (hint) {
          text = hint;
          state.langHint.delete(sid);
        } else if (boost > 0) {
          text = LANG_BOOST_TEXT;
        }
        return {
          ...assembled,
          sections: [...assembled.sections, { name: "loop-breaker-lang", order: 99999, text, interpolate: false }],
        };
      }
    } catch { /* 组装失败不影响原样返回 */ }
    return assembled;
  };
}

export function createStreamGuard(state, readConfig, countHit, onHit) {
  return (options, next) => {
    // 辅助调用（上下文压缩、会话标题）不参与检测。
    if (options.purpose !== undefined) return next();
    // 上一步记下的语言提醒已经由 system-prompt/assemble 组装进这次请求的系统提示（见 makeLangAssembleHandler）；
    // 请求一进来就清标记（options 被引擎冻结，不能往 messages 里 push——那会抛 "object is not extensible"）。
    if (options.sessionId !== undefined) {
      if (state.langHint instanceof Map) state.langHint.delete(options.sessionId);
      if (state.pending instanceof Set) state.pending.delete(options.sessionId);
    }
    // 命中后的冷却期按步扣减：请求一进来算消耗了一步强化提醒。
    if (state.langBoost instanceof Map && options.sessionId !== undefined) {
      const left = state.langBoost.get(options.sessionId);
      if (left !== undefined) {
        if (left <= 1) state.langBoost.delete(options.sessionId);
        else state.langBoost.set(options.sessionId, left - 1);
      }
    }
    // 引擎 GenerateOptions 带 provider / model；命中豁免名单（本地小模型）就跳过语言检查。
    const exempt = (cfg) => isLangExempt(options.provider, options.model, cfg.langExemptModels);
    return guardStream(next(), options.sessionId, state, readConfig, countHit, onHit, exempt);
  };
}
