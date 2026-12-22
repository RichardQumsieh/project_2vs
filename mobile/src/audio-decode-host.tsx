/**
 * Decode compressed audio (MP3, M4A, AAC, OGG) with the platform Web Audio decoder.
 * WAV files stay on the TypeScript PCM path; this host is only used when the take is not WAV.
 */
import React, { useEffect, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { decodeCacheBytes } from "./media-bytes";

const NativeWebView: any = WebView;
type WebViewHandle = { injectJavaScript: (script: string) => void };
type WebViewMessageEvent = { nativeEvent: { data: string } };

const DECODE_HTML = `<!DOCTYPE html><html><body><script>
function post(payload){ if(window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(payload)); }
window.__b64 = "";
function decodeNow(){
  try {
    var raw = atob(window.__b64 || "");
    var bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    var ctx = new (window.AudioContext || window.webkitAudioContext)();
    ctx.decodeAudioData(bytes.buffer.slice(0), function(buf){
      var ch0 = buf.getChannelData(0);
      var ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
      var target = 16000;
      var ratio = buf.sampleRate / target;
      var len = Math.max(1, Math.floor(ch0.length / ratio));
      var pcm = new Int16Array(len);
      for (var i = 0; i < len; i++) {
        var src = i * ratio;
        var i0 = Math.floor(src);
        var sample = ch0[i0] || 0;
        if (ch1) sample = (sample + (ch1[i0] || 0)) / 2;
        sample = Math.max(-1, Math.min(1, sample));
        pcm[i] = sample < 0 ? sample * 32768 : sample * 32767;
      }
      var bytesOut = new Uint8Array(pcm.buffer);
      var bin = "";
      for (var j = 0; j < bytesOut.length; j += 0x8000) {
        bin += String.fromCharCode.apply(null, Array.prototype.slice.call(bytesOut.subarray(j, j + 0x8000)));
      }
      post({ type: "ok", sampleRate: target, pcm: btoa(bin) });
      ctx.close();
    }, function(){ post({ type: "error" }); });
  } catch (e) { post({ type: "error" }); }
}
</script></body></html>`;

export type DecodeRequest = { id: string; base64: string };

export function pcmFromInt16Base64(raw: string): Float32Array {
  const bytes = decodeCacheBytes(raw);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = new Float32Array(Math.floor(bytes.byteLength / 2));
  for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(i * 2, true) / 32768;
  return samples;
}

export function AudioDecodeHost({
  request,
  onDecoded,
  onError,
}: {
  request: DecodeRequest | null;
  onDecoded: (id: string, samples: Float32Array, sampleRate: number) => void;
  onError: (id: string) => void;
}) {
  const ref = useRef<WebViewHandle | null>(null);
  const ready = useRef(false);
  const pending = useRef<DecodeRequest | null>(request);
  pending.current = request;
  const html = useMemo(() => DECODE_HTML, []);

  function send(next: DecodeRequest) {
    const chunk = 180_000;
    ref.current?.injectJavaScript("window.__b64=''; true;");
    for (let i = 0; i < next.base64.length; i += chunk) {
      const part = next.base64.slice(i, i + chunk);
      ref.current?.injectJavaScript(`window.__b64+=${JSON.stringify(part)}; true;`);
    }
    ref.current?.injectJavaScript("decodeNow(); true;");
  }

  useEffect(() => {
    if (!request || !ready.current) return;
    send(request);
  }, [request]);

  if (!request) return null;
  return (
    <View pointerEvents="none" style={styles.host} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <NativeWebView
        ref={ref}
        originWhitelist={["*"]}
        source={{ html }}
        javaScriptEnabled
        onLoadEnd={() => {
          ready.current = true;
          if (pending.current) send(pending.current);
        }}
        onMessage={(event: WebViewMessageEvent) => {
          const id = pending.current?.id;
          if (!id) return;
          try {
            const payload = JSON.parse(event.nativeEvent.data) as { type?: string; sampleRate?: number; pcm?: string };
            if (payload.type === "ok" && payload.pcm) {
              onDecoded(id, pcmFromInt16Base64(payload.pcm), payload.sampleRate || 16000);
              return;
            }
          } catch { /* fall through */ }
          onError(id);
        }}
        style={styles.web}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden" },
  web: { width: 1, height: 1 },
});
