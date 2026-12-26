// 客户端接线测试：假加载器 + 假 React + 假 ctx，验证注册与渲染都不报错。
import fs from "node:fs";

const code = fs.readFileSync(new URL("./lib/client.js", import.meta.url), "utf8");

// 假 React：useState 的 setter 跨渲染保留（用来验证「改草稿 → 点保存」这条链路）；useEffect 直接跑。
const hookState = { values: [], cursor: 0 };
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => {
    const i = hookState.cursor++;
    if (!(i in hookState.values)) hookState.values[i] = typeof init === "function" ? init() : init;
    return [hookState.values[i], (v) => { hookState.values[i] = typeof v === "function" ? v(hookState.values[i]) : v; }];
  },
  useEffect: (fn) => { fn(); },
};

let captured;
const window = { __ModuleLoader__: { load: (m) => { captured = m; } } };
const fakeRequire = (name) => {
  if (name === "react") return React;
  throw new Error("没预期的模块: " + name);
};

new Function("window", code)(window);

let pass = 0, fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? "  OK  " : "  FAIL") + "  " + name);
  if (!ok) { console.log("      实际: " + JSON.stringify(got)); console.log("      期望: " + JSON.stringify(want)); }
  ok ? pass++ : fail++;
}

t("注册的 id 是包名", captured && captured.id, "dsh-loop-breaker");
const mod = captured.factory(fakeRequire);
t("导出 apply", typeof mod.apply, "function");
t("注入两个服务", mod.inject.join(","), "slots,configForms");

const value = {
  threshold: 3, maxPeriod: 160, minSpan: 480, escalateAfter: 3,
  langCheckEnabled: true, minEnglishLetters: 30, langExemptModels: ["qwen4-sakura/qwen4-35b-a3b-ud-iq3_xxs"],
  maxThinkingSteps: 3, minReasoningChars: 2048, similarityThreshold: 0.8, maxFires: 4,
  resumeText: "复读", langText: "语言", stallText: "空转", count: 7,
};
const setCalls = [];
const form = {
  getSnapshot: () => ({ status: "ready", value }),
  subscribe: () => () => {},
  set: (k, v) => { setCalls.push([k, v]); return Promise.resolve(); },
};

const registered = [];
let servedNamespaces = null;
let effectDisposed = 0;
const ctx = {
  configForms: {
    get: (id) => { t("按包名取表单", id, "dsh-loop-breaker"); return form; },
    whileServed: (namespaces, run) => {
      servedNamespaces = namespaces;
      return run();
    },
  },
  effect: (fn) => { const d = fn(); return d; },
  slots: {
    inject: (slot, fn) => { t("挂到设置分区", slot, "settings.section"); return fn(); },
    register: (meta, comp) => { registered.push({ meta, comp }); return () => { effectDisposed++; }; },
  },
};

mod.apply(ctx);
t("只在命名空间被服务时注册", servedNamespaces, ["dsh-loop-breaker"]);
t("注册了一个分区", registered.length, 1);
t("分区名", registered[0].meta.name, "settings.section");
t("分区标题", registered[0].meta.label, "思考拦截");
t("带 inject 面", typeof registered[0].meta.inject, "function");

const face = registered[0].meta.inject();
t("面里有 form", face.form === form, true);

hookState.cursor = 0;
const tree = registered[0].comp(face);
const flat = JSON.stringify(tree);
for (const label of ["思考拦截", "连续命中次数", "连续空转步数", "语言检查", "语言豁免的模型", "纯英文门槛", "复读提醒", "累计拦截次数"]) {
  t("渲染出「" + label + "」", flat.includes(label), true);
}
t("渲染出语言豁免名单条目", flat.includes("qwen4-sakura/qwen4-35b-a3b-ud-iq3_xxs"), true);
t("豁免输入框有像样的占位提示", flat.includes("如 qwen4-sakura/qwen4-35b-a3b-ud-iq3_xxs"), true);

// 改草稿 → 点保存 → 应把新名单写回 form（验证 cur / put / save 这条链路对新字段生效）
const findEls = (node, pred, out = []) => {
  if (!node || typeof node !== "object") return out;
  if (pred(node)) out.push(node);
  for (const c of node.children || []) findEls(c, pred, out);
  return out;
};
const exemptRow = findEls(tree, (n) => n.props && n.props.label === "语言豁免的模型")[0];
t("找到语言豁免控件", !!exemptRow, true);
exemptRow.props.onChange(["新provider/新模型"]);
hookState.cursor = 0;
const tree2 = registered[0].comp(face);
const saveBtn = findEls(tree2, (n) => n.type === "button" && Array.isArray(n.children) && n.children.includes("保存"))[0];
t("改草稿后出现保存按钮", !!saveBtn, true);
await saveBtn.props.onClick();
t("保存时写回 langExemptModels", setCalls.some(([k, v]) => k === "langExemptModels" && JSON.stringify(v) === JSON.stringify(["新provider/新模型"])), true);

// 「语言检查」开关：点一下要能翻成关并写回（修：checked 之前读快照原值 v，点了不动）。
hookState.cursor = 0;
const tree3 = registered[0].comp(face);
const langSwitch = findEls(tree3, (n) => n.props && n.props.label === "语言检查")[0];
t("找到语言检查开关", !!langSwitch, true);
t("语言检查开关初始为开", langSwitch.props.checked, true);
const langBtn = findEls(langSwitch.type(langSwitch.props), (n) => n.type === "button")[0];
langBtn.props.onClick();
hookState.cursor = 0;
const tree4 = registered[0].comp(face);
const langSwitch2 = findEls(tree4, (n) => n.props && n.props.label === "语言检查")[0];
t("点一下语言检查开关会翻成关", langSwitch2.props.checked, false);
const saveBtn2 = findEls(tree4, (n) => n.type === "button" && Array.isArray(n.children) && n.children.includes("保存"))[0];
await saveBtn2.props.onClick();
t("保存时写回 langCheckEnabled=false", setCalls.some(([k, v]) => k === "langCheckEnabled" && v === false), true);

// 引擎扫描 dsh.client 时要求 exports["./client"] 指向 bundle，缺了会直接判错。
const pkg = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8"));
t("dsh.client.platform 是 web", pkg.dsh && pkg.dsh.client && pkg.dsh.client.platform, "web");
t("exports 有 ./client", pkg.exports && pkg.exports["./client"] && pkg.exports["./client"].default, "./lib/client.js");
t("client 文件存在", fs.existsSync(new URL("./lib/client.js", import.meta.url)), true);

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
if (fail > 0) process.exitCode = 1;
