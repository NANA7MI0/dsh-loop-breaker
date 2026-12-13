// 客户端接线测试：假加载器 + 假 React + 假 ctx，验证注册与渲染都不报错。
import fs from "node:fs";

const code = fs.readFileSync(new URL("./lib/client.js", import.meta.url), "utf8");

const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => [typeof init === "function" ? init() : init, () => {}],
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
  langCheckEnabled: true, minEnglishLetters: 30,
  maxThinkingSteps: 3, minReasoningChars: 2048, similarityThreshold: 0.8, maxFires: 4,
  resumeText: "复读", langText: "语言", stallText: "空转", count: 7,
};
const form = {
  getSnapshot: () => ({ status: "ready", value }),
  subscribe: () => () => {},
  set: () => Promise.resolve(),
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

const tree = registered[0].comp(face);
const flat = JSON.stringify(tree);
for (const label of ["思考拦截", "连续命中次数", "连续空转步数", "语言检查", "复读提醒", "累计拦截次数"]) {
  t("渲染出「" + label + "」", flat.includes(label), true);
}

// 引擎扫描 dsh.client 时要求 exports["./client"] 指向 bundle，缺了会直接判错。
const pkg = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8"));
t("dsh.client.platform 是 web", pkg.dsh && pkg.dsh.client && pkg.dsh.client.platform, "web");
t("exports 有 ./client", pkg.exports && pkg.exports["./client"] && pkg.exports["./client"].default, "./lib/client.js");
t("client 文件存在", fs.existsSync(new URL("./lib/client.js", import.meta.url)), true);

console.log();
console.log(pass + " 通过 / " + fail + " 失败");
if (fail > 0) process.exitCode = 1;
