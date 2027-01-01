import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  hooks: [] as any[],
  index: 0,
  effects: [] as Array<() => void>,
  listeners: new Set<(state: string) => void>(),
  appState: "active",
  reduced: false,
  shared: [] as Array<{ value: any; running: boolean }>,
  frame: null as null | ((info: any) => void),
  frameActive: false,
  now: 0,
}));

vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const useMemo = (factory: () => unknown, deps?: unknown[]) => {
    const i = h.index++;
    if (!h.hooks[i] || !same(h.hooks[i].deps, deps)) h.hooks[i] = { value: factory(), deps };
    return h.hooks[i].value;
  };
  const hooks = {
    useState: (initial: unknown) => {
      const i = h.index++;
      if (!h.hooks[i]) {
        const hook: any = { value: typeof initial === "function" ? (initial as () => unknown)() : initial };
        hook.set = (next: any) => { hook.value = typeof next === "function" ? next(hook.value) : next; };
        h.hooks[i] = hook;
      }
      return [h.hooks[i].value, h.hooks[i].set];
    },
    useRef: (initial: unknown) => useMemo(() => ({ current: initial }), []),
    useMemo,
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      const i = h.index++;
      const previous = h.hooks[i];
      if (!previous || !same(previous.deps, deps)) {
        const hook: any = { deps };
        h.hooks[i] = hook;
        h.effects.push(() => {
          previous?.cleanup?.();
          const cleanup = effect();
          if (typeof cleanup === "function") hook.cleanup = cleanup;
        });
      }
    },
    lazy: (load: () => Promise<unknown>) => ({ lazyLoad: load }),
    memo: (component: unknown) => component,
  };
  return { ...actual, ...hooks, default: { ...actual, ...hooks } };
});

vi.mock("react-native", () => ({
  AppState: {
    get currentState() { return h.appState; },
    addEventListener: (_: string, listener: (state: string) => void) => {
      h.listeners.add(listener);
      return { remove: () => h.listeners.delete(listener) };
    },
  },
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(h.reduced),
    addEventListener: () => ({ remove: () => undefined }),
  },
  Image: "Image",
  View: "View",
  StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles },
}));

vi.mock("react-native-reanimated", async () => {
  const React = await import("react");
  return {
    default: { View: "Animated.View" },
    Easing: { bezier: () => (p: number) => p, bezierFn: () => (p: number) => p, linear: (p: number) => p },
    ReduceMotion: { Never: "never", System: "system", Always: "always" },
    useSharedValue: (initial: unknown) => {
      const ref = React.useRef<any>(null);
      if (!ref.current) {
        let value = initial;
        const shared = {
          running: false,
          get value() { return value; },
          set value(next: any) {
            if (next && typeof next === "object" && next.kind === "repeat") {
              shared.running = true;
              value = 0;
            } else {
              shared.running = false;
              value = next;
            }
          },
        };
        ref.current = shared;
        h.shared.push(shared);
      }
      return ref.current;
    },
    useAnimatedStyle: (fn: () => unknown) => fn(),
    withTiming: (to: number, config: unknown) => ({ kind: "timing", to, config }),
    withRepeat: (animation: unknown) => ({ kind: "repeat", animation }),
    cancelAnimation: (shared: any) => { shared.running = false; },
    useFrameCallback: (callback: (info: any) => void) => {
      h.frame = callback;
      return React.useRef({ setActive: (active: boolean) => { h.frameActive = active; } }).current;
    },
  };
});
vi.mock("react-native-worklets", () => ({ scheduleOnUI: (fn: () => void) => fn() }));
vi.mock("./room-photos", () => ({
  ROOM_PHOTOS: { fireplace: 1, loft: 2, lounge: 3, observatory: 4 },
  ROOM_PHOTO_FILES: ["hearth.jpg", "loft.jpg", "lounge.jpg", "observatory.jpg"],
}));
vi.mock("./room-atmosphere", () => ({ RoomAtmosphere: "RoomAtmosphere", ROOM_EASE: (p: number) => p }));
vi.mock("./theme", () => ({ useColors: () => ({}) }));
vi.mock("./avatar-backdrop", () => ({ avatarBackdropFor: () => ({}) }));
vi.mock("react-native-svg", () => ({
  default: "Svg", Defs: "Defs", Ellipse: "Ellipse", LinearGradient: "LinearGradient",
  RadialGradient: "RadialGradient", Rect: "Rect", Stop: "Stop",
}));
vi.mock("react-native-gesture-handler", () => {
  const gesture = (kind: string) => {
    const g: any = { kind };
    for (const method of ["runOnJS", "activeOffsetX", "failOffsetY", "maxDistance", "maxDuration"]) g[method] = () => g;
    g.onEnd = (fn: unknown) => { g.end = fn; return g; };
    return g;
  };
  return {
    GestureDetector: "GestureDetector",
    Gesture: { Pan: () => gesture("pan"), Tap: () => gesture("tap"), Exclusive: (...items: unknown[]) => ({ items }) },
  };
});

import LiveMusicRoom from "./live-music-room";
import { PhotoRoomStage } from "./photo-room-stage";
import {
  MUSIC_ROOM_FPS, MUSIC_ROOM_FRAME_MS, MUSIC_ROOM_TIMELINE_MS, isForegroundState, roomValue,
  safeRoomEnergy, shouldPublishRoomFrame, timelineDelta,
} from "./music-room-motion";
import { nextRoom, roomSwipeDirection } from "./room-swipe";
import { ROOM_IDS, type RoomId } from "./music-model";

const read = (name: string) => readFileSync(join(__dirname, name), "utf8");
const linear = (p: number) => p;

function find(node: any, predicate: (node: any) => boolean, result: any[] = []): any[] {
  if (Array.isArray(node)) {
    for (const child of node) find(child, predicate, result);
    return result;
  }
  if (!node || typeof node !== "object") return result;
  if (predicate(node)) result.push(node);
  find(node.props?.children, predicate, result);
  return result;
}
const typeIs = (type: string) => (node: any) => node.type === type;

function render(component: any, props: any): any {
  h.index = 0;
  // Both React.memo and the real component are supported by unwrapping here.
  const fn = component?.$$typeof && component.type ? component.type : component;
  const tree = fn(props);
  for (const effect of h.effects.splice(0)) effect();
  return tree;
}
function unmount() {
  for (const hook of h.hooks) hook?.cleanup?.();
  h.hooks = [];
  h.shared = [];
}
function setAppState(state: string) {
  h.appState = state;
  for (const listener of h.listeners) listener(state);
}
function advance(ms: number) {
  for (let i = 0; i < ms; i += 10) {
    h.now += 10;
    const timeline = h.shared[0];
    if (timeline?.running) timelineValue(timeline, 10);
    if (h.frameActive) h.frame?.({ timestamp: h.now });
    vi.advanceTimersByTime(10);
  }
}
function timelineValue(timeline: any, ms: number) {
  timeline.value = (timeline.value + ms) % MUSIC_ROOM_TIMELINE_MS;
  timeline.running = true;
}

beforeEach(() => {
  vi.useFakeTimers();
  h.hooks = [];
  h.index = 0;
  h.effects = [];
  h.listeners.clear();
  h.appState = "active";
  h.reduced = false;
  h.shared = [];
  h.frame = null;
  h.frameActive = false;
  h.now = 0;
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => setTimeout(fn, 16));
  vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("music studio live room timing", () => {
  it.each([60, 90, 120])("caps visual updates at 30 fps on a %i Hz display", (hz) => {
    let last = -1;
    const published: number[] = [];
    for (let i = 0; i < hz * 10; i++) {
      const now = (i * 1000) / hz;
      if (shouldPublishRoomFrame(last, now)) {
        published.push(now);
        last = now;
      }
    }
    expect(MUSIC_ROOM_FPS).toBe(30);
    expect(published.length).toBeLessThanOrEqual(301);
    expect(published.length).toBeGreaterThanOrEqual(295);
    for (let i = 1; i < published.length; i++) {
      expect(published[i]! - published[i - 1]!).toBeGreaterThanOrEqual(MUSIC_ROOM_FRAME_MS - 0.5);
    }
  });

  it("preserves original delays, loops and reversed animations", () => {
    expect(roomValue(200, 0.5, 1, 400, 200, true, linear)).toBe(0.5);
    expect(roomValue(400, 0.5, 1, 400, 200, true, linear)).toBeCloseTo(0.75);
    expect(roomValue(600, 0.5, 1, 400, 200, true, linear)).toBeCloseTo(1);
    expect(roomValue(800, 0.5, 1, 400, 200, true, linear)).toBeCloseTo(0.75);
    expect(roomValue(1000, 0.5, 1, 400, 200, true, linear)).toBeCloseTo(0.5);
    expect(roomValue(1450, 0, 1, 2900, 0, false, linear)).toBeCloseTo(0.5);
    expect(roomValue(2900, 0, 1, 2900, 0, false, linear)).toBe(0);
    expect(roomValue(7000, 1, 1.055, 14000, 0, true, linear)).toBeCloseTo(1.0275);
  });

  it("continues the timeline across clock wraps", () => {
    expect(timelineDelta(100, 134)).toBe(34);
    expect(timelineDelta(MUSIC_ROOM_TIMELINE_MS - 10, 24)).toBe(34);
  });

  it("runs only in the foreground and ignores invalid music energy", () => {
    expect(isForegroundState("active")).toBe(true);
    expect(isForegroundState(null)).toBe(true);
    expect(isForegroundState("background")).toBe(false);
    expect(isForegroundState("inactive")).toBe(false);
    expect(safeRoomEnergy(0.6)).toBe(0.6);
    expect(safeRoomEnergy(Number.NaN)).toBe(0.12);
    expect(safeRoomEnergy(undefined)).toBe(0.12);
  });
});

describe("restored music studio rooms", () => {
  it("bundles all four original rooms for offline use", () => {
    expect(ROOM_IDS).toEqual(["fireplace", "loft", "lounge", "observatory"]);
    const photos = read("room-photos.ts");
    for (const name of ["hearth.jpg", "loft.jpg", "lounge.jpg", "observatory.jpg"]) {
      expect(photos).toContain("require(\"../assets/rooms/" + name + "\")");
      expect([...readFileSync(join(__dirname, "../assets/rooms", name)).subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    }
  });

  it("swipes through every room in both directions and ignores vertical gestures", () => {
    let room: RoomId = "loft";
    const seen: RoomId[] = [];
    for (let i = 0; i < 4; i++) {
      room = nextRoom(room, 1);
      seen.push(room);
    }
    expect(seen).toEqual(["lounge", "observatory", "fireplace", "loft"]);
    expect(nextRoom("fireplace", -1)).toBe("observatory");
    expect(roomSwipeDirection(-80, 10)).toBe(1);
    expect(roomSwipeDirection(80, 10)).toBe(-1);
    expect(roomSwipeDirection(10, -80)).toBe(0);
  });

  it("lazy-loads the live rooms only inside the music studio", () => {
    const wrapper = read("photo-room-stage.tsx");
    expect(wrapper).toContain('lazy(() => import("./live-music-room"))');
    const files = [
      ...readdirSync(__dirname).filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.")).map((f) => f),
    ];
    const importers = (target: string) => {
      const pattern = new RegExp("['\"][^'\"]*/" + target + "['\"]");
      const found = files.filter((f) => pattern.test(read(f)));
      if (pattern.test(readFileSync(join(__dirname, "../App.tsx"), "utf8"))) found.push("App.tsx");
      return found.sort();
    };
    expect(importers("live-music-room")).toEqual(["photo-room-stage.tsx"]);
    expect(importers("room-photos")).toEqual(["live-music-room.tsx"]);
    expect(importers("room-atmosphere")).toEqual(["live-music-room.tsx"]);
    expect(importers("photo-room-stage")).toEqual(["cozy-studio.tsx"]);
  });

  it("uses timing animations and leaves the other removed studio effects off", () => {
    const live = read("live-music-room.tsx");
    const atmosphere = read("room-atmosphere.tsx");
    expect(live).toContain("withRepeat(");
    expect(live).toContain("withTiming(");
    expect(live + atmosphere).not.toMatch(/withSpring|withDecay/);
    expect(live + atmosphere).not.toMatch(/https?:\/\/|fetch\(/);
    for (const name of ["studio-weather.ts", "scene-panel.tsx", "cozy-room-stage.tsx"]) {
      expect(existsSync(join(__dirname, name))).toBe(false);
    }
    expect(atmosphere).not.toContain("useSharedValue");
  });
});

describe("music studio background lifecycle", () => {
  const liveProps = { room: "loft" as RoomId, energy: 0.18, foreground: true };
  async function mountLive(props = liveProps) {
    render(LiveMusicRoom, props);
    await Promise.resolve();
    await Promise.resolve();
    return render(LiveMusicRoom, props);
  }

  it("defers loading, follows AppState, and loads nothing while the studio is hidden", () => {
    const wrapper = (props: any) => render(PhotoRoomStage, props);
    expect(wrapper({ active: false })).toBeNull();
    expect(h.listeners.size).toBe(0);

    h.appState = "background";
    let tree = wrapper({ active: true, room: "loft" });
    vi.advanceTimersByTime(100);
    tree = wrapper({ active: true, room: "loft" });
    expect(find(tree, (n) => n.type?.lazyLoad)).toHaveLength(0);

    setAppState("active");
    wrapper({ active: true, room: "loft" });
    vi.advanceTimersByTime(100);
    tree = wrapper({ active: true, room: "loft" });
    expect(find(tree, (n) => n.type?.lazyLoad)[0].props.foreground).toBe(true);

    for (const state of ["background", "inactive"]) {
      setAppState(state);
      tree = wrapper({ active: true, room: "loft" });
      expect(find(tree, (n) => n.type?.lazyLoad)[0].props.foreground).toBe(false);
    }
    setAppState("active");
    tree = wrapper({ active: true, room: "loft", paused: true });
    expect(find(tree, (n) => n.type?.lazyLoad)[0].props.foreground).toBe(false);
    expect(wrapper({ active: false })).toBeNull();
    expect(h.listeners.size).toBe(0);
  });

  it("changes rooms by swiping and keeps tap-to-play blocked while a sheet is open", () => {
    const onRoomChange = vi.fn();
    const onSceneTap = vi.fn();
    let tree = render(PhotoRoomStage, { room: "loft", onRoomChange, onSceneTap, tapBlocked: true });
    let [pan, tap] = tree.props.gesture.items;
    pan.end({ translationX: -80, translationY: 0 });
    expect(onRoomChange).toHaveBeenCalledWith("lounge");
    tap.end({}, true);
    expect(onSceneTap).not.toHaveBeenCalled();
    tree = render(PhotoRoomStage, { room: "lounge", onRoomChange, onSceneTap, tapBlocked: false });
    [pan, tap] = tree.props.gesture.items;
    tap.end({}, true);
    expect(onSceneTap).toHaveBeenCalledTimes(1);
  });

  it("pauses in place, resumes, and stops all animation on unmount", async () => {
    await mountLive();
    expect(h.frameActive).toBe(true);
    expect(h.shared[0]!.running).toBe(true);
    advance(400);
    const display = h.shared[1]!;
    expect(display.value.time).toBeGreaterThan(300);
    expect(display.value.energy).toBe(0.18);

    const paused = render(LiveMusicRoom, { ...liveProps, foreground: false });
    expect(h.frameActive).toBe(false);
    expect(h.shared[0]!.running).toBe(false);
    expect(find(paused, typeIs("Image"))).toHaveLength(1);
    const frozen = display.value.time;
    advance(1000);
    expect(display.value.time).toBe(frozen);

    render(LiveMusicRoom, { ...liveProps, energy: 0.7 });
    advance(200);
    expect(h.frameActive).toBe(true);
    expect(display.value.time).toBeGreaterThan(frozen);
    expect(display.value.time).toBeLessThanOrEqual(frozen + 200);
    expect(display.value.energy).toBe(0.7);

    unmount();
    expect(h.frameActive).toBe(false);
  });

  it("crossfades between rooms and holds the transition while paused", async () => {
    await mountLive();
    advance(100);
    render(LiveMusicRoom, { ...liveProps, room: "observatory" });
    let tree = render(LiveMusicRoom, { ...liveProps, room: "observatory" });
    expect(find(tree, typeIs("Image")).map((n) => n.props.source)).toEqual([2, 4]);

    advance(200);
    render(LiveMusicRoom, { ...liveProps, room: "observatory", foreground: false });
    advance(1000);
    tree = render(LiveMusicRoom, { ...liveProps, room: "observatory", foreground: false });
    expect(find(tree, typeIs("Image"))).toHaveLength(2);

    render(LiveMusicRoom, { ...liveProps, room: "observatory" });
    advance(300);
    tree = render(LiveMusicRoom, { ...liveProps, room: "observatory" });
    expect(find(tree, typeIs("Image")).map((n) => n.props.source)).toEqual([4]);
  });

  it("shows a still room when the device requests reduced motion", async () => {
    h.reduced = true;
    const tree = await mountLive();
    expect(h.frameActive).toBe(false);
    expect(h.shared[0]!.running).toBe(false);
    expect(find(tree, typeIs("Image"))).toHaveLength(1);
  });
});
