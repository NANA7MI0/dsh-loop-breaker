// 设置页里的「思考拦截」分区。
//
// 加载契约与 @deepseek-ai/dsh-client-ui-settings 的官方客户端包一致：
// 由 window.__ModuleLoader__ 按包名注册一个懒工厂，运行时才执行；
// React 由浏览器模块表提供，这里只 require 不打包。
//
// 读写走 ctx.configForms.get("dsh-loop-breaker")：服务端在 config.js 里
// 已经用 settings.configure 注册了同名命名空间，两边字段名必须一一对应。
window.__ModuleLoader__.load({
  id: "dsh-loop-breaker",
  factory: (require) => {
    const React = require("react");
    const h = React.createElement;
    const ENTRY_ID = "dsh-loop-breaker";

    const S = {
      root: { display: "flex", flexDirection: "column", width: "100%" },
      head: { display: "flex", alignItems: "center", gap: "12px", padding: "2px 0 14px" },
      title: { flex: 1, minWidth: 0, color: "var(--dsw-alias-label-primary)", fontSize: "16px", fontWeight: 500, lineHeight: "24px" },
      note: { color: "var(--dsw-alias-label-tertiary)", fontSize: "12px", lineHeight: "18px", whiteSpace: "nowrap" },
      group: { margin: "18px 0 4px", color: "var(--dsw-alias-label-secondary)", fontSize: "12px", lineHeight: "18px" },
      row: { display: "flex", alignItems: "center", gap: "12px", padding: "14px 0", borderBottom: "0.5px solid var(--dsw-alias-border-l2)" },
      col: { display: "flex", flexDirection: "column", alignItems: "stretch", gap: "8px", padding: "14px 0", borderBottom: "0.5px solid var(--dsw-alias-border-l2)" },
      text: { display: "flex", flexDirection: "column", flex: 1, gap: "4px", minWidth: 0 },
      label: { color: "var(--dsw-alias-label-primary)", fontSize: "14px", lineHeight: "22px" },
      desc: { color: "var(--dsw-alias-label-tertiary)", fontSize: "12px", lineHeight: "18px" },
      input: { flex: "none", width: "88px", height: "36px", boxSizing: "border-box", padding: "0 10px", border: "1px solid var(--dsw-alias-border-l2)", borderRadius: "12px", background: "transparent", color: "var(--dsw-alias-label-primary)", fontFamily: "inherit", fontSize: "14px", textAlign: "right" },
      textarea: { width: "100%", minHeight: "64px", boxSizing: "border-box", padding: "8px 10px", border: "1px solid var(--dsw-alias-border-l2)", borderRadius: "12px", background: "transparent", color: "var(--dsw-alias-label-primary)", fontFamily: "inherit", fontSize: "13px", lineHeight: "20px", resize: "vertical" },
      btn: { flex: "none", cursor: "pointer", height: "32px", padding: "0 14px", border: "none", borderRadius: "16px", background: "var(--dsw-alias-interactive-bg-hover)", color: "var(--dsw-alias-label-primary)", fontFamily: "inherit", fontSize: "14px" },
      swOn: { flex: "none", position: "relative", width: "40px", height: "24px", padding: 0, border: "none", borderRadius: "12px", cursor: "pointer", background: "var(--dsw-alias-brand-primary)" },
      swOff: { flex: "none", position: "relative", width: "40px", height: "24px", padding: 0, border: "none", borderRadius: "12px", cursor: "pointer", background: "var(--dsw-alias-bg-module-platform)" },
      knob: { position: "absolute", top: "3px", left: "3px", width: "18px", height: "18px", borderRadius: "50%", background: "var(--dsw-alias-label-primary-foreground)", transition: "transform .15s ease" },
      knobOn: { position: "absolute", top: "3px", left: "3px", width: "18px", height: "18px", borderRadius: "50%", background: "var(--dsw-alias-label-primary-foreground)", transition: "transform .15s ease", transform: "translateX(16px)" },
      count: { flex: "none", minWidth: "56px", textAlign: "right", color: "var(--dsw-alias-label-primary)", fontSize: "14px", fontVariantNumeric: "tabular-nums" },
    };

    function NumberRow(props) {
      const [draft, setDraft] = React.useState(String(props.value == null ? "" : props.value));

      // 外部值变了（保存成功、别处改动）就同步。
      React.useEffect(() => {
        setDraft(String(props.value == null ? "" : props.value));
      }, [props.value]);

      return h("div", { style: S.row },
        h("div", { style: S.text },
          h("div", { style: S.label }, props.label),
          h("div", { style: S.desc }, props.desc)),
        h("input", {
          type: "number",
          value: draft,
          min: props.min,
          max: props.max,
          step: props.step || 1,
          style: S.input,
          onChange: (e) => {
            const raw = e.target.value;
            setDraft(raw);
            if (raw === "") return; // 允许清空重输，不写回 0
            const n = Number(raw);
            if (Number.isFinite(n)) props.onChange(n);
          },
          onBlur: () => {
            if (draft === "") setDraft(String(props.value == null ? "" : props.value));
          },
        }));
    }

    function SwitchRow(props) {
      return h("div", { style: S.row },
        h("div", { style: S.text },
          h("div", { style: S.label }, props.label),
          h("div", { style: S.desc }, props.desc)),
        h("button", {
          type: "button",
          role: "switch",
          "aria-checked": props.checked,
          "aria-label": props.label,
          style: props.checked ? S.swOn : S.swOff,
          onClick: () => props.onChange(!props.checked),
        }, h("span", { style: props.checked ? S.knobOn : S.knob })));
    }

    function TextRow(props) {
      return h("div", { style: S.col },
        h("div", { style: S.text },
          h("div", { style: S.label }, props.label),
          h("div", { style: S.desc }, props.desc)),
        h("textarea", {
          style: S.textarea,
          value: props.value,
          onChange: (e) => props.onChange(e.target.value),
        }));
    }

    /** 短语池：显示当前会触发拦截的语句，点一项删除，下面输入框添加。 */
    function FragmentsRow(props) {
      const list = Array.isArray(props.value) ? props.value : [];
      const [text, setText] = React.useState("");
      const add = () => {
        const t = text.trim();
        if (!t) return;
        if (!list.includes(t)) props.onChange([...list, t]);
        setText("");
      };
      return h("div", { style: S.col },
        h("div", { style: S.text },
          h("div", { style: S.label }, props.label),
          h("div", { style: S.desc }, props.desc)),
        h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } },
          list.length === 0
            ? h("div", { style: S.desc }, "（空）")
            : list.map((f, i) => h("button", {
                key: i,
                type: "button",
                style: S.btn,
                title: "点一下删除",
                onClick: () => props.onChange(list.filter((_, j) => j !== i)),
              }, f + "  ×"))),
        h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } },
          h("input", {
            type: "text",
            value: text,
            placeholder: props.placeholder || "输入一句会触发拦截的话",
            style: { ...S.input, flex: 1, minWidth: 0, width: "auto", textAlign: "left" },
            onChange: (e) => setText(e.target.value),
            onKeyDown: (e) => { if (e.key === "Enter") add(); },
          }),
          h("button", { type: "button", style: S.btn, onClick: add }, "添加")));
    }

    function Group(props) {
      return h("div", { style: S.group }, props.title);
    }

    function Panel(props) {
      const form = props && props.form;
      const [snap, setSnap] = React.useState(() => (form ? form.getSnapshot() : undefined));
      // 改动先落草稿，点「保存」才写进配置：避免每敲一个数字就落盘，也能看清改了哪些。
      // hooks 必须无条件调用：放在下面「配置尚未就绪」的提前 return 之前（否则就绪前后 hook 数量变化，React 会报错）。
      const [draft, setDraft] = React.useState({});

      React.useEffect(
        () => (form ? form.subscribe(() => setSnap(form.getSnapshot())) : undefined),
        [form]);

      if (!form || !snap || snap.status !== "ready" || snap.value === undefined) {
          return h("div", { style: S.root },
            h("div", { style: S.head }, h("div", { style: S.title }, "思考拦截")),
            h("div", { style: S.desc }, "配置尚未就绪（" + (snap && snap.status ? snap.status : "未连接") + "）"));
        }

        const v = snap.value;
        const put = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
        const cur = (key) => (key in draft ? draft[key] : v[key]);
        const dirty = Object.keys(draft).length > 0;
        const save = async () => {
          for (const [k, val] of Object.entries(draft)) {
            try { await form.set(k, val); } catch { /* 单个失败不影响其它 */ }
          }
          setDraft({});
        };

        return h("div", { style: S.root },
          h("div", { style: S.head },
            h("div", { style: S.title }, "思考拦截"),
            h("div", { style: S.note }, "保存后立即生效")),

          h(Group, { title: "复读与周期性" }),
          h(NumberRow, { label: "连续命中次数", desc: "同一批空话连续出现几次才拦（1-9）", value: cur("threshold"), min: 1, max: 9, onChange: (n) => put("threshold", n) }),
          h(NumberRow, { label: "周期上限", desc: "周期性判定最长周期，字符（1-512）", value: cur("maxPeriod"), min: 1, max: 512, onChange: (n) => put("maxPeriod", n) }),
          h(NumberRow, { label: "最小跨度", desc: "至少重复多长跨度才算循环（1-5000）", value: cur("minSpan"), min: 1, max: 5000, step: 10, onChange: (n) => put("minSpan", n) }),
          h(NumberRow, { label: "升级轮数", desc: "连续多少轮被打断后改叫它先落盘（1-9）", value: cur("escalateAfter"), min: 1, max: 9, onChange: (n) => put("escalateAfter", n) }),
          h(NumberRow, { label: "复述阈值", desc: "与上一步思考的包含率达到多少算复述，同时管流内截断，0 关闭（0-1）", value: cur("similarityThreshold"), min: 0, max: 1, step: 0.05, onChange: (n) => put("similarityThreshold", n) }),
          h(FragmentsRow, { label: "会触发拦截的语句", desc: "当前短语池：思考里连成一行出现「threshold」次就会被拦。点一项删除，下方输入框添加。", value: cur("fragments"), onChange: (arr) => put("fragments", arr) }),

          h(Group, { title: "思考语言" }),
          h(SwitchRow, { label: "语言检查", desc: "思考出现繁体、整段英文或中英混杂时提醒", checked: cur("langCheckEnabled") !== false, onChange: (b) => put("langCheckEnabled", b) }),
          h(SwitchRow, { label: "严格中文闸门", desc: "打开后：连续 2 步非中文思考会切流，并封锁下一步的工具与正文，直到用简体中文思考", checked: cur("langGateEnabled") === true, onChange: (b) => put("langGateEnabled", b) }),
          h(NumberRow, { label: "纯英文门槛", desc: "剥掉代码后字母数超过它才算整段英文（1-200）", value: cur("minEnglishLetters"), min: 1, max: 200, onChange: (n) => put("minEnglishLetters", n) }),
          h(FragmentsRow, { label: "语言豁免的模型", desc: "这些模型的思考流不查语言（英文/繁体）。写法：provider/model 精确、provider/* 整组、裸 model 任意 provider 下同名模型；默认只豁免本地 Qwen4-35B（qwen4-sakura/qwen4-35b-a3b-ud-iq3_xxs）。", placeholder: "如 qwen4-sakura/qwen4-35b-a3b-ud-iq3_xxs", value: cur("langExemptModels"), onChange: (arr) => put("langExemptModels", arr) }),

          h(Group, { title: "纯推理空转" }),
          h(NumberRow, { label: "连续空转步数", desc: "连续几步只有思考、没有正文与工具调用才提醒（1-10）", value: cur("maxThinkingSteps"), min: 1, max: 10, onChange: (n) => put("maxThinkingSteps", n) }),
          h(NumberRow, { label: "单步最短长度", desc: "一步思考短于这么多字符不参与空转判定（1-10000）", value: cur("minReasoningChars"), min: 1, max: 10000, step: 256, onChange: (n) => put("minReasoningChars", n) }),
          h(NumberRow, { label: "空转提醒上限", desc: "每个会话最多提醒几次（1-20）", value: cur("maxFires"), min: 1, max: 20, onChange: (n) => put("maxFires", n) }),

          h(Group, { title: "提醒文案" }),
          h(TextRow, { label: "复读提醒", desc: "{命中} 会替换成命中的短句或周期", value: cur("resumeText") || "", onChange: (s) => put("resumeText", s) }),
          h(TextRow, { label: "语言提醒", desc: "{类型} 与 {命中} 会被替换", value: cur("langText") || "", onChange: (s) => put("langText", s) }),
          h(TextRow, { label: "空转提醒", desc: "{步数} 会被替换", value: cur("stallText") || "", onChange: (s) => put("stallText", s) }),

          h("div", { style: S.row },
            h("div", { style: S.text },
              h("div", { style: S.desc }, dirty ? "有未保存的改动，点右边保存" : "所有改动已保存")),
            h("button", { type: "button", style: S.btn, disabled: !dirty, onClick: save }, dirty ? "保存" : "已保存")),

          h(Group, { title: "统计" }),
          h("div", { style: S.row },
            h("div", { style: S.text },
              h("div", { style: S.label }, "累计拦截次数"),
              h("div", { style: S.desc }, "从上次清零算起")),
            h("div", { style: S.count }, String(v.count == null ? 0 : v.count)),
            h("button", { type: "button", style: S.btn, onClick: () => put("count", 0) }, "清零")));
    }

    const inject = ["slots", "configForms"];

    function apply(ctx) {
      // 表单面经 inject 传进组件：每次挂载都取当前的 form，而不是闭包里那份。
      const face = () => ({ form: ctx.configForms.get(ENTRY_ID) });

      // whileServed：宿主没装本插件（命名空间没被服务）时，导航里不会多出空分区。
      ctx.effect(() => ctx.configForms.whileServed([ENTRY_ID], () => ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: "thinking-guard",
        order: 90,
        label: "思考拦截",
        inject: face,
      }, Panel))));
    }

    return { apply, inject };
  },
});
