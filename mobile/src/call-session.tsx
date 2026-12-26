import { Ionicons } from "@expo/vector-icons";
import { setAudioModeAsync } from "expo-audio";
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import {
  MediaStream,
  RTCIceCandidate,
  RTCPeerConnection,
  RTCView,
  mediaDevices,
  type MediaStreamTrack,
} from "react-native-webrtc";
import { encodeCallPayload } from "../../frontend/lib/chat-payload";
import { api, getApiCookie, openSignalingSocket, ApiError, type Conversation } from "./api";
import {
  signalingRetryDelay,
  sessionVerdict,
  waitForSignalingSocket,
} from "../../frontend/lib/calls/signaling-reconnect";
import { deliverCallLog } from "./call-log-bridge";
import { assertDtlsSrtp, shouldCreateGroupOffer } from "./call-media";
import { setCallActiveFlag } from "./call-activity";
import { playCallEnd, startCallLoop, stopCallLoop, type CallLoop } from "./sounds";
import { configureCallPictureInPicture, dismissCallAlert, presentIncomingCall, presentOngoingCall, requestCallPictureInPicture, sophiaCall, subscribeCallEvents } from "./call-native";
import { CallScreen, useCallClock, type CallControl } from "./call-screen";
import { PressableScale } from "./motion";
import { parseCallAction } from "./call-alert";
import { rememberQuickReply } from "../../frontend/lib/notifications/reply-store";
import { t } from "./i18n";

const maxGroupCallParticipants = 4;

type Mode = "audio" | "video";
type Phase = "ringing" | "connecting" | "active";
type Person = { id: string; username: string; displayName: string | null };
type LiveCall = {
  callId: string;
  conversationId: string;
  mode: Mode;
  direction: "incoming" | "outgoing";
  phase: Phase;
  kind: "direct" | "group";
  title: string;
  peerId?: string;
  participants: Person[];
};
type Description = { type: "offer" | "answer"; sdp: string };
type Ice = { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null };
type CallContextValue = {
  startCall: (conversation: Conversation, mode: Mode) => Promise<void>;
  /** A call screen or PiP window is up: chrome such as Sophia's bookmark steps aside. */
  inCall: boolean;
};

const CallContext = createContext<CallContextValue | null>(null);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function personName(person: { displayName?: string | null; username?: string }) {
  return person.displayName?.trim() || person.username || "Someone";
}

function isCallCurrent(callRef: { current: LiveCall | null }, callId: string) {
  return callRef.current?.callId === callId;
}

function description(value: unknown): Description | null {
  if (!isRecord(value) || (value.type !== "offer" && value.type !== "answer") || typeof value.sdp !== "string") return null;
  return { type: value.type, sdp: value.sdp };
}

function iceCandidate(value: unknown): Ice | null {
  if (!isRecord(value) || typeof value.candidate !== "string") return null;
  return {
    candidate: value.candidate,
    sdpMid: typeof value.sdpMid === "string" || value.sdpMid === null ? value.sdpMid : undefined,
    sdpMLineIndex: typeof value.sdpMLineIndex === "number" ? value.sdpMLineIndex : undefined,
  };
}

type InCall = {
  start: (setup: { media: "audio" | "video" }) => void;
  stop: () => void;
  setForceSpeakerphoneOn: (enabled: boolean) => void;
  setSpeakerphoneOn: (enabled: boolean) => void;
};

function inCallManager(): InCall | null {
  try {
    const loaded = require("react-native-incall-manager") as { default?: InCall } & InCall;
    return loaded.default ?? loaded;
  } catch {
    return null;
  }
}

async function setSpeaker(enabled: boolean) {
  const manager = inCallManager();
  try {
    manager?.setForceSpeakerphoneOn(enabled);
    manager?.setSpeakerphoneOn(enabled);
  } catch {
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldRouteThroughEarpiece: !enabled,
    }).catch(() => undefined);
  }
}

export function useInCall() {
  return useContext(CallContext)?.inCall ?? false;
}

export function useCallControls() {
  const value = useContext(CallContext);
  if (!value) throw new Error("Call controls are unavailable.");
  return value;
}

export function CallProvider({ cookie, userId, children }: { cookie: string; userId: string; children: React.ReactNode }) {
  const [call, setCall] = useState<LiveCall | null>(null);
  const [error, setError] = useState("");
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeakerOn] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [remoteUrl, setRemoteUrl] = useState<string | null>(null);
  const [groupTiles, setGroupTiles] = useState<{ id: string; url: string }[]>([]);
  const [minimized, setMinimized] = useState(false);
  const [pip, setPip] = useState(false);
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const callRef = useRef<LiveCall | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const directRef = useRef<RTCPeerConnection | null>(null);
  const peersRef = useRef(new Map<string, RTCPeerConnection>());
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pendingLocalRef = useRef(new Map<string, Ice[]>());
  const pendingRemoteRef = useRef(new Map<string, Ice[]>());
  const localReadyRef = useRef(new Set<string>());
  const incomingOfferRef = useRef<Description | null>(null);
  const revokedGroupCallsRef = useRef(new Set<string>());
  const departedGroupParticipantsRef = useRef(new Map<string, Set<string>>());
  const startedAtRef = useRef<number | null>(null);
  const connectedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleRef = useRef<(value: unknown) => void>(() => undefined);
  const reconnectSignalRef = useRef<(() => void) | null>(null);
  const sessionDeadRef = useRef(false);

  const updateCall = useCallback((next: LiveCall | null) => {
    callRef.current = next;
    setCallActiveFlag(Boolean(next));
    setCall(next);
  }, []);

  const showError = useCallback((message: string) => {
    setError(message);
  }, []);

  const sendSignal = useCallback(async (signal: Record<string, unknown>, expectedCallId?: string) => {
    if (expectedCallId && !isCallCurrent(callRef, expectedCallId)) return;
    // Don't fail on the first try while the socket is reconnecting: wait for it (and nudge a reconnect).
    const socket = await waitForSignalingSocket(() => socketRef.current, {
      reconnect: () => reconnectSignalRef.current?.(),
      sessionExpired: () => sessionDeadRef.current,
    });
    if (expectedCallId && !isCallCurrent(callRef, expectedCallId)) return;
    socket.send(JSON.stringify(signal));
  }, []);

  const writeLog = useCallback(async (current: LiveCall, outcome: "completed" | "missed" | "declined" | "cancelled") => {
    const durationSeconds = outcome === "completed" && startedAtRef.current
      ? Math.max(0, (Date.now() - startedAtRef.current) / 1000)
      : 0;
    const plaintext = encodeCallPayload({
      callId: current.callId,
      mode: current.mode,
      outcome,
      durationSeconds,
      at: new Date().toISOString(),
    });
    await deliverCallLog(current.conversationId, plaintext).catch(() => undefined);
  }, []);

  const stopMedia = useCallback(() => {
    // Ended from either side (hang-up, decline, remote leave, failure): stop any ring and play the end tone once.
    if (callRef.current) playCallEnd();
    else stopCallLoop();
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    directRef.current?.close();
    directRef.current = null;
    for (const peer of peersRef.current.values()) peer.close();
    peersRef.current.clear();
    for (const track of localStreamRef.current?.getTracks() ?? []) track.stop();
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    pendingLocalRef.current.clear();
    pendingRemoteRef.current.clear();
    localReadyRef.current.clear();
    incomingOfferRef.current = null;
    startedAtRef.current = null;
    connectedRef.current = false;
    setLocalUrl(null);
    setRemoteUrl(null);
    setGroupTiles([]);
    setMuted(false);
    setCameraOn(true);
    try { inCallManager()?.stop(); } catch { /* native audio route is optional */ }
    dismissCallAlert();
    setMinimized(false);
    setPip(false);
    setConnectedAt(null);
    updateCall(null);
  }, [updateCall]);

  const publishIce = useCallback(async (current: LiveCall, peerId: string | undefined, candidate: Ice) => {
    if (current.kind === "group") {
      if (!peerId) return;
      await sendSignal({
        type: "call:group-ice",
        callId: current.callId,
        conversationId: current.conversationId,
        peerId,
        candidate,
      }, current.callId);
      return;
    }
    await sendSignal({
      type: "call:ice",
      callId: current.callId,
      conversationId: current.conversationId,
      candidate,
    }, current.callId);
  }, [sendSignal]);

  const attachPeer = useCallback((connection: RTCPeerConnection, current: LiveCall, peerId?: string) => {
    const key = peerId ?? "direct";
    connection.onicecandidate = (event) => {
      if (callRef.current?.callId !== current.callId) return;
      const candidate = (event as { candidate?: RTCIceCandidate | null }).candidate?.toJSON();
      if (!candidate?.candidate) return;
      const ice = { candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex };
      if (!localReadyRef.current.has(key)) {
        const queued = pendingLocalRef.current.get(key) ?? [];
        queued.push(ice);
        pendingLocalRef.current.set(key, queued);
        return;
      }
      void publishIce(current, peerId, ice).catch((cause: unknown) => {
        showError(cause instanceof Error ? cause.message : "Could not send a call network candidate.");
      });
    };
    connection.ontrack = (event) => {
      if (callRef.current?.callId !== current.callId) return;
      const trackEvent = event as { streams?: MediaStream[]; track?: MediaStreamTrack | null };
      const remote = trackEvent.streams?.[0] ?? (trackEvent.track ? new MediaStream([trackEvent.track]) : null);
      if (!remote) return;
      if (peerId) {
        setGroupTiles((tiles) => {
          const next = tiles.filter((tile) => tile.id !== peerId);
          return [...next, { id: peerId, url: remote.toURL() }];
        });
      } else {
        remoteStreamRef.current = remote;
        setRemoteUrl(remote.toURL());
      }
    };
    connection.onconnectionstatechange = () => {
      if (callRef.current?.callId !== current.callId) return;
      if (connection.connectionState === "connected") {
        connectedRef.current = true;
        if (!startedAtRef.current) startedAtRef.current = Date.now();
        setConnectedAt(startedAtRef.current);
        const latest = callRef.current;
        if (latest) updateCall({ ...latest, phase: "active" });
      } else if (connection.connectionState === "failed") {
        showError("Could not establish the call. Try another network or configure a TURN relay.");
      }
    };
  }, [publishIce, showError, updateCall]);

  const openStream = useCallback(async (mode: Mode, callId: string) => {
    if (callRef.current?.callId !== callId) {
      throw new Error("The call has ended.");
    }
    const { withExternalActivity } = await import("./app-lock");
    if (callRef.current?.callId !== callId) {
      throw new Error("The call has ended.");
    }
    const stream = await withExternalActivity(() => mediaDevices.getUserMedia({ audio: true, video: mode === "video" }));
    if (callRef.current?.callId !== callId) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error("The call has ended.");
    }
    localStreamRef.current = stream;
    setLocalUrl(stream.toURL());
    const manager = inCallManager();
    try {
      manager?.start({ media: mode });
    } catch {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    }
    const speakerDefault = mode === "video";
    setSpeakerOn(speakerDefault);
    await setSpeaker(speakerDefault);
    return stream;
  }, []);

  const flushLocal = useCallback(async (current: LiveCall, peerId?: string) => {
    const key = peerId ?? "direct";
    localReadyRef.current.add(key);
    const queued = pendingLocalRef.current.get(key) ?? [];
    pendingLocalRef.current.delete(key);
    for (const candidate of queued) await publishIce(current, peerId, candidate);
  }, [publishIce]);

  const makePeer = useCallback(async (current: LiveCall, peerId?: string) => {
    const { iceServers } = await api.callIceServers();
    if (callRef.current?.callId !== current.callId) {
      throw new Error("The call has ended.");
    }
    const stream = localStreamRef.current ?? await openStream(current.mode, current.callId);
    if (callRef.current?.callId !== current.callId) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error("The call has ended.");
    }
    const connection = new RTCPeerConnection({ iceServers });
    stream.getTracks().forEach((track) => connection.addTrack(track, stream));
    attachPeer(connection, current, peerId);
    if (peerId) peersRef.current.set(peerId, connection);
    else directRef.current = connection;
    return connection;
  }, [attachPeer, openStream]);

  const finish = useCallback((current: LiveCall | null, outcome: "completed" | "missed" | "declined" | "cancelled" | null) => {
    if (current && outcome) void writeLog(current, outcome);
    stopMedia();
  }, [stopMedia, writeLog]);

  const scheduleMissed = useCallback((callId: string) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const latest = callRef.current;
      if (!latest || latest.callId !== callId || latest.direction !== "incoming") return;
      void sendSignal({
        type: latest.kind === "group" ? "call:group-leave" : "call:reject",
        callId: latest.callId,
        conversationId: latest.conversationId,
      }).catch(() => undefined);
      finish(latest, "missed");
    }, 40_000);
  }, [finish, sendSignal]);

  const negotiateGroup = useCallback(async (remoteId: string) => {
    const current = callRef.current;
    if (!current || current.kind !== "group" || remoteId === userId || peersRef.current.has(remoteId)) return;
    if (!shouldCreateGroupOffer(userId, remoteId)) {
      await makePeer(current, remoteId);
      return;
    }
    const connection = await makePeer(current, remoteId);
    if (callRef.current?.callId !== current.callId) return;
    const offer = await connection.createOffer({});
    if (callRef.current?.callId !== current.callId) return;
    await connection.setLocalDescription(offer);
    if (callRef.current?.callId !== current.callId) return;
    const local = connection.localDescription;
    if (!local?.sdp || local.type !== "offer") throw new Error("Could not create a group call offer.");
    assertDtlsSrtp(local.sdp);
    await sendSignal({
      type: "call:group-offer",
      callId: current.callId,
      conversationId: current.conversationId,
      peerId: remoteId,
      offer: { type: "offer", sdp: local.sdp },
    }, current.callId);
    if (callRef.current?.callId !== current.callId) return;
    await flushLocal(current, remoteId);
  }, [flushLocal, makePeer, sendSignal, userId]);

  const handleSignal = useCallback((value: unknown) => {
    if (!isRecord(value) || typeof value.type !== "string") return;
    if (value.type === "call:error" && typeof value.message === "string") {
      showError(value.message);
      return;
    }
    const current = callRef.current;
    if (value.type === "call:group-leave") {
      if (typeof value.callId === "string" && typeof value.senderId === "string") {
        const departures = departedGroupParticipantsRef.current;
        let departed = departures.get(value.callId);
        if (!departed) {
          departed = new Set<string>();
          departures.set(value.callId, departed);
        }
        departed.add(value.senderId);
        if (departures.size > 64) {
          const oldest = departures.keys().next().value;
          if (oldest) departures.delete(oldest);
        }
      }
      if (value.removed === true && typeof value.callId === "string") {
        const revoked = revokedGroupCallsRef.current;
        revoked.add(value.callId);
        if (revoked.size > 64) {
          const oldest = revoked.values().next().value;
          if (oldest) revoked.delete(oldest);
        }
        if (
          current?.kind === "group" &&
          current.callId === value.callId &&
          current.conversationId === value.conversationId
        ) {
          showError("You were removed from this group call.");
          stopMedia();
        }
        return;
      }
    }
    if (value.type === "call:invite" && isRecord(value.peer) && typeof value.peer.id === "string") {
      const offer = description(value.offer);
      if (current || !offer || typeof value.callId !== "string" || typeof value.conversationId !== "string") {
        if (typeof value.callId === "string" && typeof value.conversationId === "string") {
          void sendSignal({ type: "call:reject", callId: value.callId, conversationId: value.conversationId }).catch(() => undefined);
        }
        return;
      }
      const peer = value.peer as Person;
      incomingOfferRef.current = offer;
      updateCall({
        callId: value.callId,
        conversationId: value.conversationId,
        mode: value.mode === "video" ? "video" : "audio",
        direction: "incoming",
        phase: "ringing",
        kind: "direct",
        title: personName(peer),
        peerId: peer.id,
        participants: [peer],
      });
      scheduleMissed(value.callId);
      return;
    }
    if (value.type === "call:group-invite" && Array.isArray(value.participants)) {
      if (current || typeof value.callId !== "string" || typeof value.conversationId !== "string") return;
      if (revokedGroupCallsRef.current.has(value.callId)) return;
      const departed = departedGroupParticipantsRef.current.get(value.callId);
      const participants = value.participants.filter(isRecord).map((item) => ({
        id: String(item.id ?? ""),
        username: String(item.username ?? ""),
        displayName: typeof item.displayName === "string" ? item.displayName : null,
      })).filter((item) => item.id && !departed?.has(item.id));
      const caller = participants.find((item) => item.id === value.senderId);
      updateCall({
        callId: value.callId,
        conversationId: value.conversationId,
        mode: value.mode === "video" ? "video" : "audio",
        direction: "incoming",
        phase: "ringing",
        kind: "group",
        title: caller ? personName(caller) : t("callSession.groupCall"),
        participants,
      });
      scheduleMissed(value.callId);
      return;
    }
    if (!current || value.callId !== current.callId || value.conversationId !== current.conversationId) return;
    if (value.type === "call:answer") {
      const answer = description(value.answer);
      if (!answer || !directRef.current) return;
      if (timerRef.current) clearTimeout(timerRef.current);
      void directRef.current.setRemoteDescription(answer).then(async () => {
        if (callRef.current?.callId !== current.callId) return;
        const queued = pendingRemoteRef.current.get("direct") ?? [];
        pendingRemoteRef.current.delete("direct");
        for (const candidate of queued) {
          if (callRef.current?.callId !== current.callId) return;
          await directRef.current?.addIceCandidate(new RTCIceCandidate(candidate));
        }
        if (callRef.current?.callId !== current.callId) return;
        updateCall({ ...current, phase: "connecting" });
      }).catch((cause: unknown) => {
        if (callRef.current?.callId === current.callId) {
          showError(cause instanceof Error ? cause.message : "Could not connect the call.");
        }
      });
      return;
    }
    if (value.type === "call:ice") {
      const candidate = iceCandidate(value.candidate);
      if (!candidate) return;
      const connection = directRef.current;
      if (!connection?.remoteDescription) {
        const queued = pendingRemoteRef.current.get("direct") ?? [];
        queued.push(candidate);
        pendingRemoteRef.current.set("direct", queued);
        return;
      }
      void connection.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => showError("A call network candidate could not be applied."));
      return;
    }
    if (value.type === "call:reject" || value.type === "call:end") {
      showError(value.type === "call:reject" ? "The call was declined." : "The call ended.");
      stopMedia();
      return;
    }
    if (
      value.type === "call:group-join" &&
      typeof value.senderId === "string" &&
      value.senderId !== userId &&
      current.kind === "group" &&
      current.participants.some((participant) => participant.id === value.senderId)
    ) {
      void negotiateGroup(value.senderId).catch((cause: unknown) => {
        if (callRef.current?.callId === current.callId) {
          showError(cause instanceof Error ? cause.message : "Could not connect a group participant.");
        }
      });
      return;
    }
    if ((value.type === "call:group-offer" || value.type === "call:group-answer") && typeof value.senderId === "string") {
      const remoteId = value.senderId;
      if (
        current.kind !== "group" ||
        !current.participants.some((participant) => participant.id === remoteId)
      ) return;
      const sdp = description(value.type === "call:group-offer" ? value.offer : value.answer);
      if (!sdp) return;
      void (async () => {
        let connection = peersRef.current.get(remoteId);
        if (!connection) connection = await makePeer(current, remoteId);
        if (callRef.current?.callId !== current.callId) return;
        await connection.setRemoteDescription(sdp);
        if (callRef.current?.callId !== current.callId) return;
        const queued = pendingRemoteRef.current.get(remoteId) ?? [];
        pendingRemoteRef.current.delete(remoteId);
        for (const candidate of queued) {
          if (callRef.current?.callId !== current.callId) return;
          await connection.addIceCandidate(new RTCIceCandidate(candidate));
        }
        if (value.type === "call:group-offer") {
          if (callRef.current?.callId !== current.callId) return;
          const answer = await connection.createAnswer();
          if (callRef.current?.callId !== current.callId) return;
          await connection.setLocalDescription(answer);
          if (callRef.current?.callId !== current.callId) return;
          const local = connection.localDescription;
          if (!local?.sdp) throw new Error("Could not answer the group call.");
          assertDtlsSrtp(local.sdp);
          await sendSignal({
            type: "call:group-answer",
            callId: current.callId,
            conversationId: current.conversationId,
            peerId: remoteId,
            answer: { type: "answer", sdp: local.sdp },
          }, current.callId);
          if (callRef.current?.callId !== current.callId) return;
          await flushLocal(current, remoteId);
        }
      })().catch((cause: unknown) => {
        if (callRef.current?.callId === current.callId) {
          showError(cause instanceof Error ? cause.message : "Could not connect the group call.");
        }
      });
      return;
    }
    if (value.type === "call:group-ice" && typeof value.senderId === "string") {
      if (
        current.kind !== "group" ||
        !current.participants.some((participant) => participant.id === value.senderId)
      ) return;
      const candidate = iceCandidate(value.candidate);
      if (!candidate) return;
      const connection = peersRef.current.get(value.senderId);
      if (!connection?.remoteDescription) {
        const queued = pendingRemoteRef.current.get(value.senderId) ?? [];
        queued.push(candidate);
        pendingRemoteRef.current.set(value.senderId, queued);
        return;
      }
      void connection.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => undefined);
      return;
    }
    if (value.type === "call:group-leave") {
      if (current.kind !== "group") return;
      if (typeof value.senderId === "string") {
        peersRef.current.get(value.senderId)?.close();
        peersRef.current.delete(value.senderId);
        setGroupTiles((tiles) => tiles.filter((tile) => tile.id !== value.senderId));
        updateCall({
          ...current,
          participants: current.participants.filter((participant) => participant.id !== value.senderId),
        });
      }
      if (value.ended === true) {
        showError("The group call ended.");
        stopMedia();
      }
    }
  }, [finish, flushLocal, makePeer, negotiateGroup, scheduleMissed, sendSignal, showError, stopMedia, updateCall, userId]);

  useEffect(() => { handleRef.current = handleSignal; }, [handleSignal]);

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let checking = false;
    sessionDeadRef.current = false;

    const scheduleRetry = (delay?: number) => {
      if (stopped || retry) return;
      const wait = delay ?? signalingRetryDelay(attempt);
      attempt += 1;
      retry = setTimeout(() => {
        retry = null;
        connect();
      }, wait);
    };

    // A 4401 close is not proof the session ended (older servers closed every socket
    // with 4401 right away). Ask the API; only a real 401/403 means signed out.
    const checkSession = async () => {
      if (checking || stopped) return;
      checking = true;
      let status: number | null = null;
      try {
        const saved = (await getApiCookie().catch(() => null)) ?? cookie;
        await api.me(saved);
        status = 200;
      } catch (cause) {
        status = cause instanceof ApiError && cause.status ? cause.status : null;
      }
      checking = false;
      if (stopped) return;
      if (sessionVerdict(status) === "rejected") {
        sessionDeadRef.current = true;
        stopped = true;
        stopMedia();
        showError("Your session expired. Sign in again to continue calling.");
        return;
      }
      scheduleRetry();
    };

    const connect = () => {
      if (stopped) return;
      if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
      const openedAt = Date.now();
      socket = openSignalingSocket(cookie);
      const current = socket;
      socketRef.current = current;
      current.onopen = () => undefined;
      current.onmessage = (event) => {
        try { handleRef.current(JSON.parse(String(event.data))); }
        catch { showError("Could not read a call signaling message."); }
      };
      current.onclose = (event) => {
        if (socketRef.current === current) socketRef.current = null;
        if (socket === current) socket = null;
        if (stopped) return;
        // Stayed up for a while: the next drop starts backoff from the beginning.
        if (Date.now() - openedAt > 30_000) attempt = 0;
        if (event.code === 4401) {
          void checkSession();
          return;
        }
        if (event.code === 4403) {
          // Origin refused: retry slowly rather than giving up for the whole session.
          scheduleRetry(30_000);
          return;
        }
        scheduleRetry();
      };
      current.onerror = () => current.close();
    };

    reconnectSignalRef.current = () => {
      if (stopped || sessionDeadRef.current) return;
      if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
      if (retry) { clearTimeout(retry); retry = null; }
      connect();
    };
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") reconnectSignalRef.current?.();
    });
    connect();
    return () => {
      stopped = true;
      reconnectSignalRef.current = null;
      appState.remove();
      if (retry) clearTimeout(retry);
      socket?.close();
      stopMedia();
    };
  }, [cookie, showError, stopMedia, userId]);

  const startCall = useCallback(async (conversation: Conversation, mode: Mode) => {
    if (callRef.current) {
      showError("Finish the current call before starting another.");
      return;
    }
    setError("");
    const memberCount = conversation.members?.length ?? conversation.memberUserIds?.length ?? 0;
    if (conversation.type === "GROUP" && (memberCount < 2 || memberCount > maxGroupCallParticipants)) {
      showError(`Group calls support 2 to ${maxGroupCallParticipants} people.`);
      return;
    }
    if (conversation.type === "DIRECT" && !conversation.peer) {
      showError("This conversation has no one to call.");
      return;
    }
    const next: LiveCall = {
      callId: crypto.randomUUID(),
      conversationId: conversation.id,
      mode,
      direction: "outgoing",
      phase: "connecting",
      kind: conversation.type === "GROUP" ? "group" : "direct",
      title: conversation.type === "GROUP"
        ? conversation.title || t("callSession.groupCall")
        : personName(conversation.peer ?? { username: "Someone" }),
      peerId: conversation.peer?.id,
      participants: conversation.type === "GROUP"
        ? (conversation.members ?? []).map((member) => ({ id: member.userId, username: member.username, displayName: member.displayName }))
        : conversation.peer ? [conversation.peer] : [],
    };
    updateCall(next);
    try {
      await openStream(mode, next.callId);
      if (!isCallCurrent(callRef, next.callId)) return;
      if (next.kind === "group") {
        await sendSignal({ type: "call:group-invite", callId: next.callId, conversationId: next.conversationId, mode }, next.callId);
      } else {
        const connection = await makePeer(next);
        if (!isCallCurrent(callRef, next.callId)) return;
        const offer = await connection.createOffer({});
        if (!isCallCurrent(callRef, next.callId)) return;
        await connection.setLocalDescription(offer);
        if (!isCallCurrent(callRef, next.callId)) return;
        const local = connection.localDescription;
        if (!local?.sdp || local.type !== "offer") throw new Error("Could not create a call offer.");
        assertDtlsSrtp(local.sdp);
        await sendSignal({
          type: "call:invite",
          callId: next.callId,
          conversationId: next.conversationId,
          mode,
          offer: { type: "offer", sdp: local.sdp },
        }, next.callId);
        if (!isCallCurrent(callRef, next.callId)) return;
        await flushLocal(next);
      }
      if (!isCallCurrent(callRef, next.callId)) return;
      updateCall({ ...next, phase: "ringing" });
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        const latest = callRef.current;
        if (!latest || latest.callId !== next.callId) return;
        void sendSignal({
          type: latest.kind === "group" ? "call:group-leave" : "call:end",
          callId: latest.callId,
          conversationId: latest.conversationId,
        }).catch(() => undefined);
        finish(latest, "cancelled");
      }, 45_000);
    } catch (cause) {
      if (!isCallCurrent(callRef, next.callId)) return;
      finish(null, null);
      showError(cause instanceof Error ? cause.message : "Could not start the call.");
    }
  }, [finish, flushLocal, makePeer, openStream, sendSignal, showError, updateCall]);

  const accept = useCallback(async () => {
    const current = callRef.current;
    if (!current || current.direction !== "incoming") return;
    if (timerRef.current) clearTimeout(timerRef.current);
    updateCall({ ...current, phase: "connecting" });
    try {
      await openStream(current.mode, current.callId);
      if (callRef.current?.callId !== current.callId) return;
      if (current.kind === "group") {
        await sendSignal({ type: "call:group-join", callId: current.callId, conversationId: current.conversationId }, current.callId);
        if (callRef.current?.callId !== current.callId) return;
        for (const participant of current.participants) {
          if (participant.id !== userId && callRef.current?.callId === current.callId) {
            await negotiateGroup(participant.id);
          }
        }
        return;
      }
      const offer = incomingOfferRef.current;
      if (!offer) throw new Error("The incoming call offer is missing.");
      const connection = await makePeer(current);
      if (callRef.current?.callId !== current.callId) return;
      await connection.setRemoteDescription(offer);
      const answer = await connection.createAnswer();
      if (callRef.current?.callId !== current.callId) return;
      await connection.setLocalDescription(answer);
      if (callRef.current?.callId !== current.callId) return;
      const local = connection.localDescription;
      if (!local?.sdp) throw new Error("Could not create a call answer.");
      assertDtlsSrtp(local.sdp);
      await sendSignal({
        type: "call:answer",
        callId: current.callId,
        conversationId: current.conversationId,
        answer: { type: "answer", sdp: local.sdp },
      }, current.callId);
      if (callRef.current?.callId !== current.callId) return;
      await flushLocal(current);
    } catch (cause) {
      if (callRef.current?.callId !== current.callId) return;
      void sendSignal({
        type: current.kind === "group" ? "call:group-leave" : "call:reject",
        callId: current.callId,
        conversationId: current.conversationId,
      }).catch(() => undefined);
      finish(current, "declined");
      showError(cause instanceof Error ? cause.message : "Could not answer the call.");
    }
  }, [finish, flushLocal, makePeer, negotiateGroup, openStream, sendSignal, showError, updateCall, userId]);

  const decline = useCallback(() => {
    const current = callRef.current;
    if (!current) return;
    void sendSignal({
      type: current.kind === "group" ? "call:group-leave" : "call:reject",
      callId: current.callId,
      conversationId: current.conversationId,
    }).catch(() => undefined);
    finish(current, current.direction === "incoming" ? "declined" : "cancelled");
  }, [finish, sendSignal]);

  const end = useCallback(() => {
    const current = callRef.current;
    if (!current) return;
    const outcome = connectedRef.current || current.phase === "active" ? "completed" : "cancelled";
    void sendSignal({
      type: current.kind === "group" ? "call:group-leave" : "call:end",
      callId: current.callId,
      conversationId: current.conversationId,
    }).catch(() => undefined);
    finish(current, outcome);
  }, [finish, sendSignal]);

  function toggleMute() {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    setMuted(next);
  }
  function toggleSpeaker() {
    const next = !speaker;
    setSpeakerOn(next);
    void setSpeaker(next);
  }
  function flipCamera() {
    localStreamRef.current?.getVideoTracks().forEach((track) => track._switchCamera());
  }
  function toggleCamera() {
    const next = !cameraOn;
    localStreamRef.current?.getVideoTracks().forEach((track) => { track.enabled = next; });
    setCameraOn(next);
  }

  useEffect(() => {
    if (!call) return;
    if (call.direction === "incoming" && call.phase === "ringing") {
      void presentIncomingCall({
        callId: call.callId,
        conversationId: call.conversationId,
        mode: call.mode,
        scope: call.kind,
        appState: AppState.currentState ?? "unknown",
      });
    }
    if (call.phase === "active") presentOngoingCall(call.callId, call.conversationId);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      const current = callRef.current;
      if (!current) return;
      if (current.phase === "ringing" && current.direction === "incoming") {
        void presentIncomingCall({
          callId: current.callId,
          conversationId: current.conversationId,
          mode: current.mode,
          scope: current.kind,
          appState: state,
        });
      }
    });
    return () => sub.remove();
  }, [call]);

  useEffect(() => {
    let stopped = false;
    const apply = async () => {
      const pending = parseCallAction(await sophiaCall()?.consumePendingAction());
      if (stopped || !pending) return;
      if (pending.action === "reply" && pending.reply && pending.conversationId) {
        rememberQuickReply(pending.conversationId, pending.reply);
        return;
      }
      if (pending.action === "mute") {
        const tracks = localStreamRef.current?.getAudioTracks() ?? [];
        const enabled = tracks.some((track) => track.enabled);
        tracks.forEach((track) => { track.enabled = !enabled; });
        setMuted(enabled);
        return;
      }
      if (!callRef.current && pending.callId && (pending.action === "accept" || pending.action === "decline" || pending.action === "hangup")) {
        try {
          const loaded = await api.callInvite(pending.callId, cookie);
          const invite = loaded.invite;
          if (invite.offer?.sdp) incomingOfferRef.current = { type: "offer", sdp: invite.offer.sdp };
          updateCall({
            callId: invite.callId,
            conversationId: invite.conversationId,
            mode: invite.mode,
            direction: "incoming",
            phase: "ringing",
            kind: invite.scope === "group" ? "group" : "direct",
            title: t("callSession.incomingCall"),
            peerId: invite.senderId,
            participants: [{ id: invite.senderId, username: "call", displayName: null }],
          });
        } catch {
          return;
        }
      }
      if (pending.action === "accept") void accept();
      if (pending.action === "decline" || pending.action === "hangup") {
        if (pending.action === "hangup") end();
        else decline();
      }
    };
    void apply();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void apply();
    });
    return () => {
      stopped = true;
      sub.remove();
    };
  }, [accept, cookie, decline, end, updateCall]);

  // Ringback while we call out; in-app ringtone (with vibration) while a call rings in the foreground.
  // In the background the native call service rings instead, with the same tone.
  const rangRef = useRef<string | null>(null);
  if (call?.direction === "outgoing" && call.phase === "ringing") rangRef.current = call.callId;
  const answeredOut = Boolean(call && call.direction === "outgoing" && call.phase === "connecting" && rangRef.current === call.callId);
  const ringKind: CallLoop | null = !call ? null
    : call.direction === "incoming" ? (call.phase === "ringing" ? "ringtone" : null)
      : call.phase === "ringing" || (call.phase === "connecting" && !answeredOut) ? "ringback" : null;
  useEffect(() => {
    if (!ringKind) {
      stopCallLoop();
      return;
    }
    if (ringKind === "ringtone" && AppState.currentState !== "active") return;
    startCallLoop(ringKind);
    return () => stopCallLoop();
  }, [ringKind, call?.callId]);

  // Android may pull the call into picture-in-picture on its own when the user leaves the app.
  const ringingIn = Boolean(call && call.direction === "incoming" && call.phase === "ringing");
  useEffect(() => {
    configureCallPictureInPicture({
      enabled: Boolean(call) && !ringingIn,
      video: call?.mode === "video",
      callId: call?.callId ?? "",
      conversationId: call?.conversationId ?? "",
      muted,
    });
  }, [call, muted, ringingIn]);

  // PiP window changes and native buttons (PiP actions, notification hang-up, app swiped away).
  const liveRef = useRef({ end, toggleMute });
  liveRef.current = { end, toggleMute };
  useEffect(() => subscribeCallEvents((event) => {
    if (event.type === "pip") {
      if (event.mode === "media") return;
      setPip(event.active);
      if (event.active) setMinimized(false);
      // The PiP window was swiped away: keep the call but leave the in-app return pill, never a hidden call.
      else if (event.dismissed && callRef.current) setMinimized(true);
      return;
    }
    if (event.action === "hangup") {
      // Handled live, so drop the stored copy the resume path would otherwise replay.
      void sophiaCall()?.consumePendingAction().catch(() => undefined);
      if (callRef.current) liveRef.current.end();
      return;
    }
    if (!callRef.current) return;
    if (event.action === "hangup") liveRef.current.end();
    else if (event.action === "mute") liveRef.current.toggleMute();
  }), []);

  const minimize = useCallback(async () => {
    if (Platform.OS === "android" && await requestCallPictureInPicture()) return;
    setMinimized(true);
  }, []);

  // Back during a call detaches it instead of hanging up.
  useEffect(() => {
    if (!call || minimized || pip) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (ringingIn) return true;
      void minimize();
      return true;
    });
    return () => sub.remove();
  }, [call, minimize, minimized, pip, ringingIn]);

  // Leaving the signed-in app (sign out, session revoked) must never strand a live call.
  const endRef = useRef(end);
  endRef.current = end;
  useEffect(() => () => { if (callRef.current) endRef.current(); }, []);

  const controls: CallControl[] = call ? [
    { id: "mic", icon: muted ? "mic-off" : "mic", label: muted ? t("callSession.unmute") : t("callSession.mute"), active: muted, onPress: toggleMute },
    ...(call.mode === "video" ? [
      { id: "camera", icon: cameraOn ? "videocam" : "videocam-off", label: cameraOn ? t("callSession.camera") : t("callSession.cameraOff"), active: !cameraOn, onPress: toggleCamera } as CallControl,
      { id: "flip", icon: "camera-reverse", label: t("callSession.flip"), onPress: flipCamera } as CallControl,
    ] : []),
    { id: "speaker", icon: speaker ? "volume-high" : "volume-medium", label: t("callSession.speaker"), active: speaker, onPress: toggleSpeaker },
  ] : [];
  const status = !call ? "" : call.direction === "incoming" && call.phase === "ringing"
    ? `Incoming ${call.mode === "video" ? "video" : "voice"} call`
    : call.phase === "active" ? "Connected"
      : call.direction === "outgoing" && !answeredOut ? (call.phase === "ringing" ? "Ringing…" : "Calling…") : "Connecting…";
  const clock = useCallClock(call?.phase === "active" ? connectedAt : null);

  return (
    <CallContext.Provider value={{ startCall, inCall: Boolean(call) && (!minimized || pip) }}>
      {children}
      {call && minimized && !pip ? (
        <Animated.View entering={FadeIn} exiting={FadeOut} style={styles.mini}>
          <PressableScale accessibilityRole="button" accessibilityLabel={t("callSession.returnToCall")} pressedScale={0.94} onPress={() => setMinimized(false)} style={styles.miniBody}>
            {call.mode === "video" && remoteUrl ? <RTCView streamURL={remoteUrl} style={StyleSheet.absoluteFill} objectFit="cover" /> : null}
            <View style={styles.miniDot} />
            <Text numberOfLines={1} style={styles.miniText}>{call.title}</Text>
            <Text style={styles.miniStatus}>{clock ?? status}</Text>
          </PressableScale>
          <PressableScale accessibilityRole="button" accessibilityLabel={t("callSession.endCall")} haptic pressedScale={0.88} onPress={end} style={styles.miniEnd}>
            <Ionicons name="call" size={18} color="#FFFFFF" />
          </PressableScale>
        </Animated.View>
      ) : null}
      {call && (!minimized || pip) ? (
        <CallScreen
          title={call.title}
          status={status}
          mode={call.mode}
          incoming={ringingIn}
          connectedAt={call.phase === "active" ? connectedAt : null}
          remoteUrl={remoteUrl}
          localUrl={localUrl}
          cameraOn={cameraOn}
          groupTiles={groupTiles}
          controls={controls}
          pip={pip}
          onMinimize={() => void minimize()}
          onAnswer={() => void accept()}
          onDecline={decline}
          onEnd={end}
        />
      ) : null}
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
    </CallContext.Provider>
  );
}

const styles = StyleSheet.create({
  error: { position: "absolute", left: 16, right: 16, bottom: 24, color: "#F8D0D0", textAlign: "center", zIndex: 1001, elevation: 1001 },
  mini: { position: "absolute", right: 14, bottom: 104, flexDirection: "row", alignItems: "center", gap: 8, zIndex: 999, elevation: 999 },
  miniBody: { width: 156, height: 64, borderRadius: 20, overflow: "hidden", backgroundColor: "rgba(16,22,42,0.95)", borderWidth: 1, borderColor: "rgba(103,232,249,0.55)", paddingHorizontal: 14, justifyContent: "center", shadowColor: "#22D3EE", shadowOpacity: 0.6, shadowRadius: 12, shadowOffset: { width: 0, height: 0 } },
  miniDot: { position: "absolute", top: 10, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: "#34D399" },
  miniText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  miniStatus: { color: "#A5F3FC", fontSize: 11, marginTop: 2 },
  miniEnd: { width: 48, height: 48, borderRadius: 24, backgroundColor: "#E11D48", alignItems: "center", justifyContent: "center" },
});
