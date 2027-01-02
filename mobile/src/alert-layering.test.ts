import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

type Element = { type: any; props: Record<string, any>; key?: any };
type Instance = { hooks: any[]; index: number; seen: boolean };

const babel = require("@babel/core") as {
  transformSync: (source: string, options: Record<string, unknown>) => { code: string } | null;
};

const uiSource = readFileSync(new URL("./alert-toast-ui.tsx", import.meta.url), "utf8");
// Use the same compilation as the Android build: Babel copies CommonJS namespace imports.
const compiledUi = babel.transformSync(uiSource, {
  filename: new URL("./alert-toast-ui.tsx", import.meta.url).pathname,
  presets: [require.resolve("babel-preset-expo")],
  babelrc: false,
  configFile: false,
  caller: { name: "metro", platform: "android", isDev: false, supportsStaticESM: false },
})!.code;
const compiledStore = ts.transpileModule(readFileSync(new URL("./alert-toast.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function evaluate(code: string, requireModule: (name: string) => unknown) {
  const mod = { exports: {} as Record<string, any> };
  runInNewContext(code, {
    module: mod, exports: mod.exports, require: requireModule,
    setTimeout, clearTimeout, console,
  });
  return mod.exports;
}

function childrenOf(node: Element): Element[] {
  const out: Element[] = [];
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object" && "props" in v) out.push(v as Element);
  };
  walk(node.props.children);
  return out;
}

function all(node: Element | null): Element[] {
  if (!node) return [];
  return [node, ...childrenOf(node).flatMap((child) => all(child))];
}

function textOf(v: any): string {
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.map(textOf).join("");
  if (v && typeof v === "object" && v.props) return textOf(v.props.children);
  return "";
}

function flatten(style: any): Record<string, any> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
  return style || {};
}

function setup() {
  const instances = new Map<string, Instance>();
  let current: Instance;
  let effects: Array<() => void> = [];
  const contexts = new Map<any, any>();

  function hook<T>(init: () => T): [Instance, number] {
    const instance = current;
    const i = instance.index++;
    if (!(i in instance.hooks)) instance.hooks[i] = init();
    return [instance, i];
  }
  const jsx = (type: any, props: Record<string, any>, key?: any): Element => ({ type, props: props ?? {}, key });

  const React = {
    Fragment: "Fragment",
    createElement: (type: any, props: Record<string, any>, ...children: any[]) => jsx(type, { ...props, children }),
    createContext(value: any) {
      const context: any = { value };
      context.Provider = { context };
      return context;
    },
    useContext(context: any) { return contexts.has(context) ? contexts.get(context) : context.value; },
    forwardRef(render: any) { return { render }; },
    useState(init: any) {
      const [inst, i] = hook(() => ({ value: typeof init === "function" ? init() : init }));
      return [inst.hooks[i].value, (v: any) => {
        inst.hooks[i].value = typeof v === "function" ? v(inst.hooks[i].value) : v;
      }];
    },
    useRef(value: any) {
      const [inst, i] = hook(() => ({ current: value }));
      return inst.hooks[i];
    },
    useMemo(fn: () => any, deps: any[]) {
      const [inst, i] = hook(() => ({ deps: undefined as any, value: undefined as any }));
      const h = inst.hooks[i];
      if (!h.deps || deps.some((d, n) => !Object.is(d, h.deps[n]))) { h.value = fn(); h.deps = deps; }
      return h.value;
    },
    useEffect(fn: () => any, deps: any[]) {
      const [inst, i] = hook(() => ({ mounted: false, deps: [] as any[], cleanup: null as any }));
      const h = inst.hooks[i];
      if (!h.mounted || deps.some((d, n) => !Object.is(d, h.deps[n]))) {
        effects.push(() => {
          if (typeof h.cleanup === "function") h.cleanup();
          h.cleanup = fn();
        });
        h.mounted = true;
        h.deps = deps;
      }
    },
    useSyncExternalStore(_subscribe: any, get: () => any) { return get(); },
  };

  const NativeModal = (_props: any) => null;
  const animated = { start(callback?: () => void) { callback?.(); } };
  class Value { setValue() {} }
  const rn: Record<string, any> = {};
  Object.defineProperties(rn, {
    Modal: { configurable: true, enumerable: true, get: () => NativeModal },
  });
  for (const name of ["View", "Text", "Pressable", "ScrollView"]) {
    Object.defineProperty(rn, name, { configurable: true, enumerable: true, value: name, writable: true });
  }
  Object.assign(rn, {
    Alert: { alert: vi.fn() },
    Animated: { View: "Animated.View", Value, ValueXY: Value, timing: () => animated, spring: () => animated, parallel: () => animated },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: { addListener: () => ({ remove() {} }) },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Platform: { OS: "android" },
    StyleSheet: { absoluteFill: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }, hairlineWidth: 1, create: (v: any) => v },
    useWindowDimensions: () => ({ height: 800, width: 400 }),
    I18nManager: { isRTL: false },
  });
  for (const key of Object.keys(rn)) {
    if (key !== "Modal") Object.defineProperty(rn, key, { enumerable: true, configurable: true });
  }

  const store = evaluate(compiledStore, (name) => { throw new Error("Unexpected import " + name); });
  const modules: Record<string, any> = {
    react: React,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": rn,
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    "./bidi": { bidiText: (v: string) => v, directionStyle: () => ({}) },
    "./alert-toast": store,
    "./theme": { useColors: () => ({ scheme: "dark", red: "red", purple: "purple", paper: "black", line: "gray", ink: "white", muted: "gray" }) },
    "./i18n": { t: (key: string) => key },
  };
  const ui = evaluate(compiledUi, (name) => {
    if (name in modules) return modules[name];
    if (name.startsWith("@babel/runtime/helpers/")) {
      const helper = require(name) as any;
      return helper;
    }
    throw new Error("Unexpected import " + name);
  });
  ui.installAlertToasts();

  function expand(value: any, path: string): any {
    if (Array.isArray(value)) return value.map((v, i) => expand(v, path + "." + i));
    if (!value || typeof value !== "object" || !("type" in value)) return value;
    const el = value as Element;
    const id = path + "/" + (el.key ?? "");
    if (typeof el.type === "function" || (el.type && typeof el.type === "object" && (el.type.render || el.type.context))) {
      if (el.type === NativeModal) {
        return { ...el, props: { ...el.props, children: el.props.visible === false ? null : expand(el.props.children, id + "/native") } };
      }
      if (el.type.context) {
        const context = el.type.context;
        const had = contexts.has(context);
        const previous = contexts.get(context);
        contexts.set(context, el.props.value);
        const children = expand(el.props.children, id + "/context");
        if (had) contexts.set(context, previous); else contexts.delete(context);
        return children;
      }
      let inst = instances.get(id);
      if (!inst) { inst = { hooks: [], index: 0, seen: true }; instances.set(id, inst); }
      inst.seen = true;
      inst.index = 0;
      current = inst;
      const result = el.type.render ? el.type.render(el.props, el.props.ref ?? null) : el.type(el.props);
      return expand(result, id + "/render");
    }
    return { ...el, props: { ...el.props, children: expand(el.props.children, id + "/children") } };
  }

  let tree: Element | null = null;
  function render(content: any): Element {
    for (let pass = 0; pass < 3; pass++) {
      for (const inst of instances.values()) inst.seen = false;
      tree = expand(jsx("Root", { children: [content, jsx(ui.AlertToastHost, {})] }), "root");
      for (const [id, inst] of instances) {
        if (inst.seen) continue;
        for (const h of inst.hooks) if (h && typeof h.cleanup === "function") h.cleanup();
        instances.delete(id);
      }
      const pending = effects;
      effects = [];
      // React runs children's mount effects before their parents' effects. Keep that order
      // only when it matters; mount order here follows the tree.
      pending.forEach((fn) => fn());
    }
    return tree!;
  }

  // Mount the root first, as the app does, before any sheet opens.
  render(null);

  function sheet(children: any, onRequestClose: () => void = () => {}, visible = true, key = "sheet") {
    return jsx(rn.Modal, { visible, transparent: true, onRequestClose, children }, key);
  }
  return { rn, ui, store, jsx, render, sheet, NativeModal };
}

describe("confirmation layering", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it("installs the replacement on the actual React Native exports used by every screen", () => {
    const h = setup();
    expect(h.rn.Modal).not.toBe(h.NativeModal);
    const wrapped = h.rn.Modal;
    h.ui.installAlertToasts();
    expect(h.rn.Modal).toBe(wrapped);
  });

  it.each([
    ["Delete My app?", "Its versions, chats and saved data are deleted from this phone.", "Cancel", "Delete"],
    ["حذف تطبيقي؟", "ستُحذف إصداراته ومحادثاته وبياناته المحفوظة من هذا الهاتف.", "إلغاء", "حذف"],
  ])("shows %s inside the open sheet, above its elevated content", (title, message, cancel, confirm) => {
    const h = setup();
    const deleted = vi.fn();
    const closed = vi.fn();
    const content = h.jsx("View", { style: { zIndex: 120, elevation: 120 }, children: "Sheet" });
    h.render(h.sheet(content, closed));
    h.rn.Alert.alert(title, message, [
      { text: cancel, style: "cancel" },
      { text: confirm, style: "destructive", onPress: deleted },
    ]);
    const tree = h.render(h.sheet(content, closed));
    const modal = childrenOf(tree)[0]!;
    expect(modal.type).toBe(h.NativeModal);
    const cards = all(tree).filter((n) => n.type === "Animated.View" && textOf(n).includes(title));
    expect(cards).toHaveLength(1);
    expect(all(modal)).toContain(cards[0]);
    const host = childrenOf(modal).at(-1)!;
    expect(host.type).toBe("View");
    expect(flatten(host.props.style)).toMatchObject({ zIndex: 10000, elevation: 10000 });
    expect(host.props.collapsable).toBe(false);
    expect(textOf(host)).toContain(message);

    const button = all(host).find((n) => n.type === "Pressable" && textOf(n) === confirm)!;
    button.props.onPress();
    expect(deleted).toHaveBeenCalledTimes(1);
    expect(closed).not.toHaveBeenCalled();
  });

  it("shows a confirmation from the main screen in a transparent modal", () => {
    const h = setup();
    const deleted = vi.fn();
    h.rn.Alert.alert("Delete app?", "This removes its data.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: deleted },
    ]);
    const tree = h.render(null);
    const modals = all(tree).filter((n) => n.type === h.NativeModal);
    expect(modals).toHaveLength(1);
    expect(modals[0]!.props).toMatchObject({ visible: true, transparent: true });
    modals[0]!.props.onRequestClose();
    expect(h.store.currentAlert()).toBeNull();
    expect(deleted).not.toHaveBeenCalled();
    expect(all(h.render(null)).filter((n) => n.type === h.NativeModal)).toHaveLength(0);
  });

  it("uses the innermost nested sheet and dismisses only the confirmation on Back", () => {
    const h = setup();
    const outerClosed = vi.fn();
    const innerClosed = vi.fn();
    const cancelled = vi.fn();
    h.render(h.sheet(h.jsx("Text", { children: "Outer" }), outerClosed, true, "outer"));
    const nested = h.sheet(h.sheet(h.jsx("Text", { children: "Inner" }), innerClosed, true, "inner"), outerClosed, true, "outer");
    h.render(nested);
    h.rn.Alert.alert("Allow camera?", "", [
      { text: "Don't allow", style: "cancel", onPress: cancelled },
      { text: "Allow" },
    ]);
    const modals = all(h.render(nested)).filter((n) => n.type === h.NativeModal);
    expect(modals).toHaveLength(2);
    const hosts = all(modals[1]!).filter((n) => n.type === "Animated.View");
    expect(hosts).toHaveLength(1);
    modals[1]!.props.onRequestClose();
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(innerClosed).not.toHaveBeenCalled();
    expect(outerClosed).not.toHaveBeenCalled();
    const after = all(h.render(nested)).filter((n) => n.type === h.NativeModal);
    after[1]!.props.onRequestClose();
    expect(innerClosed).toHaveBeenCalledTimes(1);
  });

  it("moves an open confirmation back to a visible modal when its sheet closes", () => {
    const h = setup();
    h.render(h.sheet(null));
    h.rn.Alert.alert("Remove app?", "", [{ text: "Cancel", style: "cancel" }, { text: "Remove", style: "destructive" }]);
    h.render(h.sheet(null));
    const tree = h.render(h.sheet(null, () => {}, false));
    const visible = all(tree).filter((n) => n.type === h.NativeModal && n.props.visible);
    expect(visible).toHaveLength(1);
    expect(textOf(visible[0])).toContain("Remove app?");
  });

  it("keeps ordinary notices non-blocking", () => {
    const h = setup();
    h.rn.Alert.alert("Saved");
    const tree = h.render(null);
    expect(all(tree).filter((n) => n.type === h.NativeModal)).toHaveLength(0);
    const host = childrenOf(tree).at(-1)!;
    expect(host.props.pointerEvents).toBe("box-none");
    expect(textOf(host)).toContain("Saved");
  });
});
