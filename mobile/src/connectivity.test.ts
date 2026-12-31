vi.mock("react-native", () => ({ AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) } }));
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectivityMonitor } from "./connectivity";
import { clearMemoryCacheForTests } from "./local-cache";
import { OfflineOutbox, makeClientMessageId } from "./offline-outbox";
import {
  loadMyFilesCache,
  loadSophiaChatCache,
  loadSophiaConversationsCache,
  saveMyFilesCache,
  saveSophiaChatCache,
  saveSophiaConversationsCache,
} from "./offline-cache";

vi.mock("expo-file-system/legacy", () => ({
  documentDirectory: null,
  getInfoAsync: vi.fn(),
  makeDirectoryAsync: vi.fn(),
  readAsStringAsync: vi.fn(),
  writeAsStringAsync: vi.fn(),
  deleteAsync: vi.fn(),
}));

describe("ConnectivityMonitor", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces a single transient blip when probe confirms online", async () => {
    vi.useFakeTimers();
    const probe = vi.fn().mockResolvedValue(true);
    const mon = new ConnectivityMonitor({ probe, offlineDebounceMs: 500, reconnectedBannerMs: 1000, offlineProbeIntervalMs: 2000 });
    const states: string[] = [];
    mon.subscribe((s) => states.push(s));

    mon.reportNetworkFailure();
    expect(mon.getState()).toBe("online");
    await vi.advanceTimersByTimeAsync(500);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(mon.getState()).toBe("online");
    expect(states).toEqual([]);
    mon.dispose();
  });

  it("transitions offline -> reconnected -> online and notifies reconnect listeners", async () => {
    vi.useFakeTimers();
    let reachable = false;
    const probe = vi.fn(async () => reachable);
    const mon = new ConnectivityMonitor({ probe, offlineDebounceMs: 300, reconnectedBannerMs: 1200, offlineProbeIntervalMs: 1000 });
    const states: string[] = [];
    const onReconnect = vi.fn();
    mon.subscribe((s) => states.push(s));
    mon.onReconnect(onReconnect);

    mon.reportNetworkFailure();
    await vi.advanceTimersByTimeAsync(300);
    expect(mon.getState()).toBe("offline");
    expect(mon.isOnline()).toBe(false);

    reachable = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(mon.getState()).toBe("reconnected");
    expect(onReconnect).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1200);
    expect(mon.getState()).toBe("online");
    expect(states).toEqual(["offline", "reconnected", "online"]);
    mon.dispose();
  });

  it("goes offline immediately on two rapid failures within 3s", () => {
    vi.useFakeTimers();
    const mon = new ConnectivityMonitor({ probe: vi.fn().mockResolvedValue(false) });
    mon.reportNetworkFailure();
    expect(mon.getState()).toBe("online");
    mon.reportNetworkFailure();
    expect(mon.getState()).toBe("offline");
    mon.dispose();
  });
});

describe("OfflineOutbox", () => {
  afterEach(() => {
    clearMemoryCacheForTests();
  });

  it("persists queued messages in FIFO order, deduplicates clientMessageId, and supports cancel", async () => {
    const outbox1 = new OfflineOutbox("test_outbox_1");
    const id1 = makeClientMessageId();
    const id2 = makeClientMessageId();

    await outbox1.enqueue({ id: "l1", clientMessageId: id1, conversationId: null, text: "First", character: "sophia", createdAt: 1, retriesRemaining: 1 });
    await outbox1.enqueue({ id: "l1-dup", clientMessageId: id1, conversationId: null, text: "First", character: "sophia", createdAt: 2, retriesRemaining: 1 });
    await outbox1.enqueue({ id: "l2", clientMessageId: id2, conversationId: null, text: "Second", character: "oscar", createdAt: 3, retriesRemaining: 1 });

    expect(outbox1.list().map((m) => m.text)).toEqual(["First", "Second"]);

    // Survives simulated restart (new instance reading same storage key)
    const outbox2 = new OfflineOutbox("test_outbox_1");
    const hydrated = await outbox2.hydrate();
    expect(hydrated.map((m) => m.text)).toEqual(["First", "Second"]);

    // Cancel first waiting message
    expect(await outbox2.cancel("l1")).toBe(true);
    expect(outbox2.list().map((m) => m.text)).toEqual(["Second"]);

    // Update null conversationId once a conversation is created
    await outbox2.updateConversationId("conv-abc");
    expect(outbox2.peek()?.conversationId).toBe("conv-abc");
  });
});

describe("offline read cache", () => {
  afterEach(() => {
    clearMemoryCacheForTests();
  });

  it("stores and retrieves Sophia conversations, recent chats, and My Files", async () => {
    const conv = { id: "c-1", title: "Physics help", createdAt: "2026-12-31T00:00:00Z", updatedAt: "2026-12-31T00:00:00Z", messageCount: 2 };
    await saveSophiaConversationsCache([conv]);
    expect(await loadSophiaConversationsCache()).toEqual([conv]);

    await saveSophiaChatCache(conv, [
      { seq: 1, role: "user", text: "Explain relativity" },
      { seq: 2, role: "sophia", text: "Time dilates near light speed.", character: "sophia" },
    ]);
    const chat = await loadSophiaChatCache("c-1");
    expect(chat?.messages).toHaveLength(2);
    expect(chat?.messages[1]?.text).toContain("Time dilates");

    await saveMyFilesCache([
      {
        id: "f-1",
        type: "document",
        title: "Lesson.pdf",
        filename: "Lesson.pdf",
        mimeType: "application/pdf",
        fileUrl: "/sophia/docs/f-1",
        bytes: 1024,
        bookmarked: true,
        createdAt: "2026-12-31T00:00:00Z",
      } as any,
    ]);
    const files = await loadMyFilesCache();
    expect(files).toHaveLength(1);
    expect(files?.[0]?.title).toBe("Lesson.pdf");
  });
});
