/**
 * Hidden Web Audio document for Ambient Stay and the live music studio.
 * Lookahead scheduling, short pre-computed reverb, pooled buffers, six mixer
 * tracks, and a capped analyser so React never ticks on the audio clock.
 */

export const AMBIENT_ENGINE_HTML = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>html,body{margin:0;background:transparent;overflow:hidden}</style>
</head>
<body>
<script>
(function () {
  var ctx = null;
  var master = null;
  var analyser = null;
  var meter = null;
  var room = null;
  var tracks = {};
  var pools = { noise: {}, ir: {} };
  var ambientNodes = [];
  var liveNodes = [];
  var playingAmbient = null;
  var playingMusic = false;
  var arrangement = null;
  var bpm = 86;
  var sectionIndex = 0;
  var step = 0;
  var nextTime = 0;
  var schedTimer = 0;
  var energyTimer = 0;
  var vocal = { buffer: null, source: null, fx: "clean", volume: 0.86, pan: 0 };
  var mixState = {
    voice: { volume: 0.86, pan: 0, mute: false, solo: false, reverb: 0.28 },
    lead: { volume: 0.74, pan: -0.08, mute: false, solo: false, reverb: 0.22 },
    ensemble: { volume: 0.68, pan: 0.06, mute: false, solo: false, reverb: 0.3 },
    chords: { volume: 0.62, pan: 0.12, mute: false, solo: false, reverb: 0.34 },
    bass: { volume: 0.7, pan: 0, mute: false, solo: false, reverb: 0.08 },
    drums: { volume: 0.58, pan: 0.04, mute: false, solo: false, reverb: 0.12 },
    harmony: { volume: 0.72, pan: 0, mute: false, solo: false, reverb: 0.38 },
    import: { volume: 0.8, pan: 0, mute: false, solo: false, reverb: 0.18 },
    ambience: { volume: 0.42, pan: 0, mute: false, solo: false, reverb: 0.4 },
    master: { volume: 1, pan: 0, mute: false, solo: false, reverb: 0.22 }
  };
  var TRACKS = ["voice", "lead", "ensemble", "chords", "bass", "drums", "harmony", "import", "ambience"];
  var importStem = { buffer: null, source: null, loop: true, speed: 1, pitch: 0 };
  var masterFx = { warmth: 0.28, low: 0, mid: 0, high: 0, space: 0.28, limiter: 0.86 };
  var warmthNode = null;
  var eqLow = null;
  var eqMid = null;
  var eqHigh = null;
  var limiter = null;
  var masterGain = null;
  var vocalBus = null;
  var ambienceBus = null;
  var stringBus = null;
  var vowel = "ooh";
  var lastLeadHz = 0;
  var crackleTimer = 0;
  var pitchState = { retuneMs: 36, flexTune: 0.45, formant: 0.5, harmonySpread: 0.55, vibrato: 0.26, space: 0.36, vocalLevel: 0.86, aiAuto: true };
  var FORMANTS = { ooh: [320, 870, 2240], aah: [800, 1150, 2900], mmh: [270, 850, 2250] };
  var paused = false;
  var hidden = false;
  var compressor = null;
  var MAX_VOICES = 22;
  var MAX_SOURCES = 24;
  var voiceGroups = [];
  var liveSources = 0;

  function post(msg) {
    try { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(msg)); } catch (e) {}
  }

  function finite(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : (fallback || 0);
  }

  function safeTime(when) {
    if (!ctx) return 0;
    return Math.max(ctx.currentTime + 0.005, finite(when, ctx.currentTime));
  }

  function safeStart(node, when) {
    try {
      if (!node || !node.start) return;
      if (when == null) node.start();
      else node.start(safeTime(when));
    } catch (e) {}
  }

  function safeStop(node, when) {
    try { if (!node || !node.stop) return; if (when == null) node.stop(); else node.stop(safeTime(when)); } catch (e) {}
  }

  function safeDisconnect(node) {
    try { node && node.disconnect && node.disconnect(); } catch (e) {}
  }

  function safeConnect(node, dest) {
    try { if (node && dest) node.connect(dest); } catch (e) {}
  }

  function safeRamp(param, value, when) {
    try { param.exponentialRampToValueAtTime(Math.max(0.0001, finite(value, 0.0001)), safeTime(when)); } catch (e) {}
  }

  function safeSet(param, value, when) {
    try { param.setValueAtTime(finite(value, 0), safeTime(when)); } catch (e) {}
  }

  function safeTarget(param, value, when, tau) {
    try { param.setTargetAtTime(finite(value, 0), safeTime(when), Math.max(0.01, finite(tau, 0.04))); } catch (e) {}
  }

  function safeParam(param, value) {
    try { if (param) param.value = finite(value, 0); } catch (e) {}
  }

  function sourceCount(group) {
    var nodes = (group && group.nodes) || group || [];
    var count = 0;
    for (var i = 0; i < nodes.length; i++) if (nodes[i] && nodes[i].start) count += 1;
    return count;
  }

  function stealOldest() {
    var stolen = voiceGroups.shift();
    if (!stolen) return;
    var nodes = stolen.nodes || stolen;
    for (var i = 0; i < nodes.length; i++) {
      safeStop(nodes[i]);
      safeDisconnect(nodes[i]);
    }
    liveSources = Math.max(0, liveSources - (stolen.sources || sourceCount(stolen)));
  }

  function claimVoice(nodes) {
    var group = { nodes: nodes || [], sources: sourceCount(nodes || []) };
    voiceGroups.push(group);
    liveSources += group.sources;
    while (voiceGroups.length > MAX_VOICES || liveSources > MAX_SOURCES) stealOldest();
  }

  function safeResume() {
    if (!ctx) return;
    if (ctx.state === "suspended" || ctx.state === "interrupted") {
      try {
        var pending = ctx.resume();
        if (pending && pending.catch) pending.catch(function () {});
      } catch (e) {}
    }
  }

  function resumeIfNeeded() {
    safeResume();
  }

  function rebuildContext() {
    try { ctx && ctx.close && ctx.close(); } catch (e) {}
    ctx = null;
    master = null;
    analyser = null;
    compressor = null;
    room = null;
    tracks = {};
    vocalBus = null;
    ambienceBus = null;
    stringBus = null;
    if (crackleTimer) { clearTimeout(crackleTimer); crackleTimer = 0; }
    pools = { noise: {}, ir: {} };
    voiceGroups = [];
    liveSources = 0;
    liveNodes = [];
    ambientNodes = [];
  }

  function ensure() {
    try {
      if (ctx && ctx.state === "closed") rebuildContext();
      if (ctx) {
        resumeIfNeeded();
        return ctx;
      }
      var AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      master = ctx.createGain();
      safeParam(master.gain, 0.86);
      masterGain = ctx.createGain();
      safeParam(masterGain.gain, 1);
      warmthNode = ctx.createWaveShaper ? ctx.createWaveShaper() : ctx.createGain();
      if (warmthNode.curve !== undefined) warmthNode.curve = warmthCurve(0.28);
      if (warmthNode.oversample !== undefined) warmthNode.oversample = "2x";
      eqLow = ctx.createBiquadFilter();
      eqLow.type = "lowshelf";
      eqLow.frequency.value = 140;
      eqMid = ctx.createBiquadFilter();
      eqMid.type = "peaking";
      eqMid.frequency.value = 1200;
      eqMid.Q.value = 0.8;
      eqHigh = ctx.createBiquadFilter();
      eqHigh.type = "highshelf";
      eqHigh.frequency.value = 4200;
      compressor = ctx.createDynamicsCompressor();
      safeParam(compressor.threshold, -18);
      safeParam(compressor.knee, 14);
      safeParam(compressor.ratio, 8);
      safeParam(compressor.attack, 0.003);
      safeParam(compressor.release, 0.18);
      limiter = ctx.createDynamicsCompressor();
      safeParam(limiter.threshold, -2.5);
      safeParam(limiter.knee, 0.4);
      safeParam(limiter.ratio, 20);
      safeParam(limiter.attack, 0.001);
      safeParam(limiter.release, 0.08);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      meter = new Uint8Array(analyser.frequencyBinCount);
      master.connect(masterGain);
      masterGain.connect(eqLow);
      eqLow.connect(eqMid);
      eqMid.connect(eqHigh);
      eqHigh.connect(warmthNode);
      warmthNode.connect(compressor);
      compressor.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(ctx.destination);
      room = makeRoom(ctx);
      TRACKS.forEach(function (id) { tracks[id] = makeTrack(ctx, id); });
      vocalBus = makeVocalBus(ctx);
      ambienceBus = makeAmbienceBus(ctx);
      stringBus = makeStringBus(ctx);
      applyMix();
      startEnergy();
      try {
        ctx.onstatechange = function () {
          if (!ctx) return;
          if (ctx.state === "interrupted" || ctx.state === "suspended") {
            if (!paused) resumeIfNeeded();
          }
        };
      } catch (e) {}
      resumeIfNeeded();
      return ctx;
    } catch (e) {
      rebuildContext();
      return ctx;
    }
  }

  function makeVocalBus(audio) {
    var input = audio.createGain();
    safeParam(input.gain, 1);
    var sum = audio.createGain();
    var formants = [];
    var freqs = FORMANTS[vowel] || FORMANTS.ooh;
    for (var i = 0; i < 3; i++) {
      var bp = audio.createBiquadFilter();
      bp.type = "bandpass";
      safeParam(bp.frequency, freqs[i]);
      safeParam(bp.Q, i === 0 ? 6.5 : 8);
      var g = audio.createGain();
      safeParam(g.gain, i === 0 ? 0.72 : i === 1 ? 0.42 : 0.2);
      safeConnect(input, bp);
      safeConnect(bp, g);
      safeConnect(g, sum);
      formants.push(bp);
    }
    var air = audio.createBufferSource();
    air.buffer = noiseBuffer(audio, 1.5, "white");
    air.loop = true;
    var airFilter = audio.createBiquadFilter();
    airFilter.type = "highpass";
    safeParam(airFilter.frequency, 2500);
    var airGain = audio.createGain();
    safeParam(airGain.gain, 0.028);
    safeConnect(air, airFilter);
    safeConnect(airFilter, airGain);
    safeConnect(airGain, sum);
    safeStart(air);
    var lfo = audio.createOscillator();
    var lfoGain = audio.createGain();
    safeParam(lfo.frequency, 5.1);
    safeParam(lfoGain.gain, 0);
    safeConnect(lfo, lfoGain);
    safeStart(lfo);
    safeTarget(lfoGain.gain, 3.2, audio.currentTime + 0.22, 0.18);
    var wide = audio.createStereoPanner ? audio.createStereoPanner() : audio.createGain();
    if (wide.pan) safeParam(wide.pan, 0.28);
    safeConnect(sum, tracks.harmony.input);
    safeConnect(sum, wide);
    safeConnect(wide, tracks.harmony.input);
    ambientNodes.push(air, lfo);
    return { input: input, formants: formants, lfoGain: lfoGain };
  }

  function setVowel(next) {
    vowel = next === "aah" || next === "mmh" ? next : "ooh";
    if (!vocalBus || !ctx) return;
    var freqs = FORMANTS[vowel];
    for (var i = 0; i < vocalBus.formants.length && i < freqs.length; i++) {
      safeSet(vocalBus.formants[i].frequency, freqs[i], ctx.currentTime);
    }
  }

  function makeAmbienceBus(audio) {
    var input = audio.createGain();
    safeParam(input.gain, 1);
    var shelf = audio.createBiquadFilter();
    shelf.type = "lowshelf";
    safeParam(shelf.frequency, 160);
    safeParam(shelf.gain, 1.2);
    var lp = audio.createBiquadFilter();
    lp.type = "lowpass";
    safeParam(lp.frequency, 1680);
    safeParam(lp.Q, 0.45);
    var g = audio.createGain();
    safeParam(g.gain, 0.14);
    safeConnect(input, shelf);
    safeConnect(shelf, lp);
    safeConnect(lp, g);
    safeConnect(g, tracks.ambience.input);
    return { input: input, gain: g };
  }

  function makeStringBus(audio) {
    var input = audio.createGain();
    var body = audio.createBiquadFilter();
    body.type = "peaking";
    safeParam(body.frequency, 420);
    safeParam(body.gain, 3.4);
    var lp = audio.createBiquadFilter();
    lp.type = "lowpass";
    safeParam(lp.frequency, 2100);
    safeConnect(input, body);
    safeConnect(body, lp);
    safeConnect(lp, tracks.chords.input);
    return { input: input, body: body };
  }

  function warmthCurve(amount) {
    var n = 2048;
    var curve = new Float32Array(n);
    var k = 1 + Math.max(0, Math.min(1, amount)) * 2.4;
    for (var i = 0; i < n; i++) {
      var x = (i * 2) / n - 1;
      curve[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    return curve;
  }

  function makeTrack(audio, id) {
    var input = audio.createGain();
    var hpf = audio.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.value = id === "bass" ? 28 : id === "drums" ? 40 : id === "ambience" ? 80 : 90;
    var lpf = audio.createBiquadFilter();
    lpf.type = "lowpass";
    lpf.frequency.value = id === "bass" ? 420 : id === "harmony" ? 5200 : id === "lead" ? 6400 : 7800;
    var presence = audio.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = id === "lead" || id === "voice" ? 2800 : 1800;
    presence.gain.value = id === "lead" || id === "voice" ? 1.6 : 0.6;
    var dry = audio.createGain();
    var send = audio.createGain();
    var pan = audio.createStereoPanner ? audio.createStereoPanner() : audio.createGain();
    input.connect(hpf);
    hpf.connect(lpf);
    lpf.connect(presence);
    presence.connect(dry);
    presence.connect(send);
    dry.connect(pan);
    pan.connect(master);
    send.connect(room.input);
    return { id: id, input: input, dry: dry, send: send, pan: pan, hpf: hpf, lpf: lpf };
  }

  function makeRoom(audio) {
    var input = audio.createGain();
    var wet = audio.createGain();
    wet.gain.value = 0.28;
    var convolver = audio.createConvolver();
    convolver.buffer = impulse(audio, 0.62, 2.4);
    var tone = audio.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 3800;
    input.connect(convolver);
    convolver.connect(tone);
    tone.connect(wet);
    wet.connect(master);
    return { input: input, wet: wet, convolver: convolver };
  }

  function impulse(audio, seconds, decay) {
    var key = seconds + ":" + decay + ":" + audio.sampleRate;
    if (pools.ir[key]) return pools.ir[key];
    var rate = audio.sampleRate;
    var length = Math.floor(rate * seconds);
    var buffer = audio.createBuffer(2, length, rate);
    var seed = 17;
    function rnd() { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; }
    for (var c = 0; c < 2; c++) {
      var data = buffer.getChannelData(c);
      for (var i = 0; i < length; i++) {
        var t = i / length;
        var early = i < rate * 0.02 ? rnd() * 0.28 : 0;
        data[i] = (rnd() * Math.pow(1 - t, decay) + early) * (c === 0 ? 1 : 0.94);
      }
    }
    pools.ir[key] = buffer;
    return buffer;
  }

  function noiseBuffer(audio, seconds, color) {
    var key = seconds + ":" + color + ":" + audio.sampleRate;
    if (pools.noise[key]) return pools.noise[key];
    var length = Math.floor(audio.sampleRate * seconds);
    var buffer = audio.createBuffer(1, length, audio.sampleRate);
    var data = buffer.getChannelData(0);
    var last = 0, brown = 0, seed = 91;
    function rnd() { seed = (seed * 48271) % 2147483647; return (seed / 2147483647) * 2 - 1; }
    for (var i = 0; i < length; i++) {
      var white = rnd();
      if (color === "brown") { brown = (brown + 0.02 * white) / 1.02; data[i] = brown * 3.2; }
      else if (color === "pink") { last = 0.97 * last + 0.03 * white; data[i] = last * 2.4 + white * 0.18; }
      else data[i] = white;
    }
    pools.noise[key] = buffer;
    return buffer;
  }

  function stopList(list) {
    for (var i = 0; i < list.length; i++) {
      safeStop(list[i]);
      safeDisconnect(list[i]);
    }
    list.length = 0;
  }

  function loopNoise(audio, color, seconds, dest, gainValue, filterType, freq) {
    var src = audio.createBufferSource();
    src.buffer = noiseBuffer(audio, seconds, color);
    src.loop = true;
    var filter = audio.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    var g = audio.createGain();
    g.gain.value = gainValue;
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    safeStart(src);
    ambientNodes.push(src, filter, g);
    return src;
  }

  function ambienceDest() {
    return (ambienceBus && ambienceBus.input) || tracks.ambience.input;
  }
  function startRain(audio) {
    var dest = ambienceDest();
    loopNoise(audio, "brown", 3.4, dest, 0.11, "lowpass", 280);
    loopNoise(audio, "pink", 2.8, dest, 0.07, "lowpass", 920);
    loopNoise(audio, "pink", 2.2, dest, 0.025, "bandpass", 640);
  }
  function startCafe(audio) {
    var dest = ambienceDest();
    loopNoise(audio, "brown", 3.0, dest, 0.09, "lowpass", 240);
    loopNoise(audio, "pink", 2.6, dest, 0.06, "lowpass", 720);
    loopNoise(audio, "pink", 2.1, dest, 0.018, "bandpass", 980);
  }
  function hearthCrackle(audio) {
    if (!playingAmbient || playingAmbient !== "fireplace" || !ctx) return;
    try {
      var src = audio.createBufferSource();
      src.buffer = noiseBuffer(audio, 0.08, "pink");
      var f = audio.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = 780 + Math.random() * 420;
      f.Q.value = 0.8;
      var g = audio.createGain();
      g.gain.value = 0.0001;
      src.connect(f); f.connect(g); g.connect(ambienceDest());
      var now = audio.currentTime;
      safeRamp(g.gain, 0.018 + Math.random() * 0.016, now + 0.02);
      safeRamp(g.gain, 0.0001, now + 0.09 + Math.random() * 0.08);
      safeStart(src, now);
      safeStop(src, now + 0.2);
      ambientNodes.push(src, f, g);
    } catch (e) {}
    crackleTimer = setTimeout(function () { hearthCrackle(audio); }, 280 + Math.random() * 720);
  }
  function startFireplace(audio) {
    var dest = ambienceDest();
    loopNoise(audio, "brown", 3.4, dest, 0.12, "lowpass", 160);
    loopNoise(audio, "pink", 2.6, dest, 0.045, "lowpass", 520);
    hearthCrackle(audio);
  }
  function startWind(audio) {
    var dest = ambienceDest();
    loopNoise(audio, "brown", 3.2, dest, 0.1, "lowpass", 180);
    loopNoise(audio, "pink", 2.8, dest, 0.055, "bandpass", 260);
    loopNoise(audio, "pink", 2.4, dest, 0.03, "lowpass", 640);
  }

  function playAmbient(kind) {
    try {
      var audio = ensure();
      if (!audio) return;
      stopList(ambientNodes);
      safeResume();
      playingAmbient = kind || "rain";
      if (playingAmbient === "cafe") startCafe(audio);
      else if (playingAmbient === "fireplace") startFireplace(audio);
      else if (playingAmbient === "wind") startWind(audio);
      else startRain(audio);
      post({ type: "ambient", playing: playingAmbient });
    } catch (e) {}
  }

  function stopAmbient() {
    if (crackleTimer) { clearTimeout(crackleTimer); crackleTimer = 0; }
    stopList(ambientNodes);
    playingAmbient = null;
    post({ type: "ambient", playing: null });
  }

  function noteHz(note) {
    var m = /^([A-G])(#|b)?([0-8])$/.exec(note || "");
    if (!m) return 220;
    var names = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    var semi = names[m[1]] || 9;
    if (m[2] === "#") semi += 1;
    if (m[2] === "b") semi -= 1;
    return 440 * Math.pow(2, ((12 * (Number(m[3]) + 1) + semi) - 69) / 12);
  }

  function chordTones(symbol) {
    var raw = (symbol || "Am").trim().split("/")[0];
    var m = /^([A-G](?:#|b)?)(.*)$/.exec(raw);
    if (!m) return [220, 261.63, 329.63];
    var names = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
    var flats = { Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#" };
    var root = flats[m[1]] || m[1];
    var start = names.indexOf(root);
    if (start < 0) start = 9;
    var q = (m[2] || "").toLowerCase();
    var minor = q.indexOf("min") === 0 || q === "m" || (q.charAt(0) === "m" && q.charAt(1) !== "a");
    var ints = [0, minor ? 3 : 4, 7];
    if (q.indexOf("sus2") >= 0) ints = [0, 2, 7];
    else if (q.indexOf("sus4") >= 0 || q.indexOf("sus") >= 0) ints = [0, 5, 7];
    if (q.indexOf("b5") >= 0) ints[2] = 6;
    if (q.indexOf("maj7") >= 0) ints.push(11);
    else if (q.indexOf("7") >= 0 || q.indexOf("9") >= 0) ints.push(10);
    if (q.indexOf("9") >= 0 || q.indexOf("add9") >= 0) ints.push(14);
    return ints.map(function (iv) { return 440 * Math.pow(2, ((48 + start + iv) - 69) / 12); });
  }

  function envTone(audio, hz, when, dur, vel, dest, type, cutoff) {
    var osc = audio.createOscillator();
    var g = audio.createGain();
    var f = audio.createBiquadFilter();
    osc.type = type || "sine";
    osc.frequency.value = hz;
    f.type = "lowpass";
    f.frequency.value = cutoff || 1800;
    g.gain.value = 0.0001;
    osc.connect(f); f.connect(g); g.connect(dest);
    safeRamp(g.gain, Math.max(0.02, 0.16 * vel), when + 0.02);
    safeRamp(g.gain, 0.0001, when + dur);
    safeStart(osc, when);
    safeStop(osc, when + dur + 0.04);
    liveNodes.push(osc);
    claimVoice([osc, g, f]);
  }

  function playPiano(hz, when, dur, vel, dest, rhodes, glideFrom) {
    var partials = rhodes ? [1, 2, 3.01] : [1, 2, 3, 4.02];
    var amps = rhodes ? [1, 0.38, 0.16] : [1, 0.46, 0.22, 0.1];
    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    safeSet(filter.frequency, rhodes ? 1400 + vel * 1800 : 1800 + vel * 2600, when);
    safeRamp(filter.frequency, rhodes ? 720 : 540, when + Math.max(0.18, dur * 0.85));
    filter.Q.value = rhodes ? 0.8 : 0.55;
    var body = ctx.createGain();
    body.gain.value = 0.0001;
    filter.connect(body);
    body.connect(dest);
    safeRamp(body.gain, Math.max(0.03, (rhodes ? 0.13 : 0.15) * vel), when + 0.012);
    safeRamp(body.gain, 0.0001, when + dur);
    var pianoNodes = [filter, body];
    for (var i = 0; i < partials.length; i++) {
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      osc.type = i === 0 ? "sine" : "triangle";
      var partialHz = hz * partials[i];
      var startHz = glideFrom && glideFrom > 30 ? glideFrom * partials[i] : partialHz;
      safeSet(osc.frequency, startHz, when);
      if (Math.abs(startHz - partialHz) > 0.4) safeRamp(osc.frequency, partialHz, when + 0.11);
      osc.frequency.value = startHz;
      g.gain.value = amps[i] * (i === 0 ? 1 : 0.7);
      osc.connect(g); g.connect(filter);
      safeStart(osc, when);
      safeStop(osc, when + dur + 0.05);
      liveNodes.push(osc);
      pianoNodes.push(osc, g);
    }
    var hammer = ctx.createBufferSource();
    hammer.buffer = noiseBuffer(ctx, 0.04, "white");
    var hf = ctx.createBiquadFilter();
    hf.type = "bandpass";
    hf.frequency.value = rhodes ? 1800 : 2400;
    var hg = ctx.createGain();
    hg.gain.value = 0.0001;
    hammer.connect(hf); hf.connect(hg); hg.connect(dest);
    safeRamp(hg.gain, 0.03 * vel, when + 0.004);
    safeRamp(hg.gain, 0.0001, when + 0.035);
    safeStart(hammer, when); safeStop(hammer, when + 0.04);
    liveNodes.push(hammer);
    pianoNodes.push(hammer, hf, hg);
    claimVoice(pianoNodes);
  }

  function playStrings(hz, when, dur, vel, dest) {
    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 980;
    filter.Q.value = 1.4;
    var form = ctx.createBiquadFilter();
    form.type = "peaking";
    form.frequency.value = 420;
    form.gain.value = 3.2;
    var g = ctx.createGain();
    g.gain.value = 0.0001;
    filter.connect(form); form.connect(g); g.connect(dest);
    safeRamp(g.gain, Math.max(0.02, 0.09 * vel), when + 0.14);
    safeSet(g.gain, Math.max(0.02, 0.08 * vel), when + Math.max(0.2, dur - 0.12));
    safeRamp(g.gain, 0.0001, when + dur);
    var lfo = ctx.createOscillator();
    var lfoGain = ctx.createGain();
    lfo.frequency.value = 5.1;
    lfoGain.gain.value = hz * 0.008;
    lfo.connect(lfoGain);
    safeStart(lfo, when); safeStop(lfo, when + dur + 0.05);
    liveNodes.push(lfo);
    var stringNodes = [filter, form, g, lfo, lfoGain];
    [-7, 0, 8].forEach(function (cents) {
      var osc = ctx.createOscillator();
      osc.type = cents === 0 ? "sawtooth" : "triangle";
      osc.frequency.value = hz * Math.pow(2, cents / 1200);
      lfoGain.connect(osc.frequency);
      osc.connect(filter);
      safeStart(osc, when);
      safeStop(osc, when + dur + 0.05);
      liveNodes.push(osc);
      stringNodes.push(osc);
    });
    claimVoice(stringNodes);
  }

  function playSinging(hz, when, dur, vel, glideFrom) {
    if (!ctx || !vocalBus) return;
    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = "sawtooth";
    safeParam(g.gain, 0.0001);
    safeConnect(osc, g);
    safeConnect(g, vocalBus.input);
    safeConnect(vocalBus.lfoGain, osc.frequency);
    var startHz = glideFrom && glideFrom > 40 && Math.abs(Math.log(hz / glideFrom) / Math.LN2) < 0.42 ? glideFrom : hz;
    safeSet(osc.frequency, startHz, when);
    if (Math.abs(startHz - hz) > 0.5) safeRamp(osc.frequency, hz, when + Math.min(0.14, Math.max(0.05, dur * 0.28)));
    safeRamp(g.gain, Math.max(0.018, 0.085 * vel), when + 0.07);
    if (dur > 0.35) safeSet(g.gain, Math.max(0.022, 0.11 * vel), when + Math.min(0.32, dur * 0.45));
    safeRamp(g.gain, 0.0001, when + dur);
    safeStart(osc, when);
    safeStop(osc, when + dur + 0.06);
    liveNodes.push(osc);
    claimVoice([osc, g]);
  }

  function playChoir(hz, when, dur, vel) {
    playSinging(hz, when, dur, vel, 0);
  }

  function playFlute(hz, when, dur, vel, dest, pan) {
    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 2400;
    var g = ctx.createGain();
    g.gain.value = 0.0001;
    var panner = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
    if (panner.pan) panner.pan.value = pan || 0;
    filter.connect(g); g.connect(panner); panner.connect(dest);
    safeRamp(g.gain, Math.max(0.012, 0.07 * vel), when + 0.05);
    safeRamp(g.gain, 0.0001, when + dur);
    var nodes = [filter, g, panner];
    var oscs = [];
    [1, 2, 3].forEach(function (partial, index) {
      var osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = hz * partial * (1 + (Math.random() - 0.5) * 0.002);
      var og = ctx.createGain();
      og.gain.value = index === 0 ? 1 : index === 1 ? 0.18 : 0.07;
      osc.connect(og); og.connect(filter);
      safeStart(osc, when); safeStop(osc, when + dur + 0.05);
      liveNodes.push(osc);
      oscs.push(osc);
      nodes.push(osc, og);
    });
    var air = ctx.createBufferSource();
    air.buffer = noiseBuffer(ctx, 0.12, "pink");
    var af = ctx.createBiquadFilter();
    af.type = "bandpass";
    af.frequency.value = 1800;
    var ag = ctx.createGain();
    ag.gain.value = 0.0001;
    air.connect(af); af.connect(ag); ag.connect(dest);
    safeRamp(ag.gain, 0.012 * vel, when + 0.01);
    safeRamp(ag.gain, 0.0001, when + 0.11);
    safeStart(air, when); safeStop(air, when + 0.13);
    liveNodes.push(air);
    nodes.push(air, af, ag);
    var lfo = ctx.createOscillator();
    var lfoGain = ctx.createGain();
    lfo.frequency.value = 5.2;
    lfoGain.gain.value = 0;
    lfo.connect(lfoGain);
    for (var oi = 0; oi < oscs.length; oi++) lfoGain.connect(oscs[oi].frequency);
    safeStart(lfo, when); safeStop(lfo, when + dur + 0.04);
    safeTarget(lfoGain.gain, hz * 0.006 * (pitchState.vibrato || 0.26), when + 0.28, 0.12);
    liveNodes.push(lfo);
    nodes.push(lfo, lfoGain);
    claimVoice(nodes);
  }

  function playBowed(hz, when, dur, vel, dest, pan, cello) {
    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = cello ? 980 : 1680;
    var g = ctx.createGain();
    g.gain.value = 0.0001;
    var panner = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
    if (panner.pan) panner.pan.value = pan || 0;
    var body = (stringBus && stringBus.input) || dest;
    filter.connect(g); g.connect(panner); panner.connect(body);
    safeRamp(g.gain, Math.max(0.012, 0.055 * vel), when + 0.12);
    safeSet(g.gain, Math.max(0.01, 0.05 * vel), when + Math.max(0.2, dur - 0.1));
    safeRamp(g.gain, 0.0001, when + dur);
    var lfo = ctx.createOscillator();
    var lfoGain = ctx.createGain();
    lfo.frequency.value = cello ? 4.6 : 5.4;
    lfoGain.gain.value = hz * 0.007 * (pitchState.vibrato || 0.26);
    lfo.connect(lfoGain);
    safeStart(lfo, when); safeStop(lfo, when + dur + 0.05);
    liveNodes.push(lfo);
    var nodes = [filter, g, panner, lfo, lfoGain];
    [-6, 5].forEach(function (cents) {
      var osc = ctx.createOscillator();
      osc.type = cents === 0 ? "sawtooth" : "triangle";
      osc.frequency.value = hz * Math.pow(2, cents / 1200);
      lfoGain.connect(osc.frequency);
      osc.connect(filter);
      safeStart(osc, when); safeStop(osc, when + dur + 0.05);
      liveNodes.push(osc);
      nodes.push(osc);
    });
    claimVoice(nodes);
  }

  function playHarpPluck(hz, when, dur, vel, dest) {
    playPiano(hz, when, dur * 1.2, vel * 0.85, dest, false, 0);
  }

  function ensemblePlayers(arrangement) {
    var list = (arrangement && (arrangement.ensemble || arrangement.instruments)) || [];
    return Array.isArray(list) ? list : [];
  }

  function playEnsembleNote(voice, hz, when, dur, vel, roleDest) {
    var count = Math.max(1, Math.min(4, voice.count || 1));
    var spread = typeof voice.panSpread === "number" ? voice.panSpread : 0.4;
    var gain = typeof voice.gain === "number" ? voice.gain : 0.56;
    for (var i = 0; i < count; i++) {
      var pan = count === 1 ? 0 : ((i / (count - 1)) * 2 - 1) * spread;
      var human = hz * (1 + (i - (count - 1) / 2) * 0.0018);
      var dest = roleDest;
      if (voice.instrument === "flute" || voice.instrument === "clarinet" || voice.instrument === "celesta") playFlute(human, when + i * 0.012, dur, vel * gain, dest, pan);
      else if (voice.instrument === "violin" || voice.instrument === "viola" || voice.instrument === "cello") playBowed(human, when + i * 0.01, dur * 1.08, vel * gain, dest, pan, voice.instrument === "cello");
      else if (voice.instrument === "harp" || voice.instrument === "felt_piano") playHarpPluck(human, when, dur, vel * gain, dest);
      else if (voice.instrument === "electric_piano") playPiano(human, when, dur, vel * gain, dest, true, 0);
      else if (voice.instrument === "choir" || voice.instrument === "warm_pad") playChoir(human, when, dur, vel * gain * 0.8);
      else if (voice.instrument === "sub_bass") envTone(ctx, human * 0.5, when, dur, vel * gain, tracks.bass.input, "sine", 140);
      else playPiano(human, when, dur, vel * gain, dest, false, 0);
    }
  }

  function playLead(hz, when, dur, vel, kit, glideFrom) {
    var dest = tracks.lead.input;
    if (kit === "synth") {
      envTone(ctx, hz, when, dur, vel * 0.7, dest, "sawtooth", 1500);
      envTone(ctx, hz * 1.005, when, dur, vel * 0.35, dest, "triangle", 2100);
    } else if (kit === "harp") playPiano(hz, when, dur * 1.15, vel, dest, false, glideFrom);
    else if (kit === "strings") playStrings(hz, when, dur * 1.18, vel, dest);
    else if (kit === "choir") playChoir(hz, when, dur * 1.12, vel);
    else playPiano(hz, when, dur, vel, dest, kit === "rhodes", glideFrom);
  }

  function playChord(symbol, when, dur, kit) {
    var tones = chordTones(symbol);
    var dest = tracks.chords.input;
    for (var i = 0; i < tones.length; i++) {
      if (kit === "strings") playStrings(tones[i], when, dur, 0.42, dest);
      else if (kit === "choir") playChoir(tones[i], when, dur, 0.4);
      else if (kit === "pad") playChoir(tones[i], when, dur, 0.34);
      else playPiano(tones[i], when, dur, 0.38, dest, kit === "rhodes" || kit === "pad");
    }
  }

  function playBass(note, when, dur, kit) {
    var hz = noteHz(note);
    var dest = tracks.bass.input;
    envTone(ctx, hz, when, dur, 0.86, dest, "sine", kit === "sub" ? 140 : 240);
    if (kit !== "sub") playStrings(hz, when, dur * 1.05, 0.45, dest);
    else envTone(ctx, hz * 2, when, dur * 0.7, 0.18, dest, "triangle", 220);
  }

  function playDrum(voice, when, vel) {
    var dest = tracks.drums.input;
    if (voice === "hat" || voice === "brush") {
      var src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx, 0.09, "white");
      var f = ctx.createBiquadFilter();
      f.type = "highpass";
      f.frequency.value = voice === "hat" ? 6200 : 1900;
      var g = ctx.createGain();
      g.gain.value = 0.0001;
      src.connect(f); f.connect(g); g.connect(dest);
      safeRamp(g.gain, (voice === "hat" ? 0.045 : 0.035) * vel, when + 0.003);
      safeRamp(g.gain, 0.0001, when + (voice === "hat" ? 0.05 : 0.09));
      safeStart(src, when); safeStop(src, when + 0.1);
      liveNodes.push(src);
      claimVoice([src, f, g]);
      return;
    }
    var osc = ctx.createOscillator();
    var g2 = ctx.createGain();
    osc.type = "sine";
    safeSet(osc.frequency, voice === "timpani" ? 98 : voice === "kick" ? 92 : 196, when);
    safeRamp(osc.frequency, voice === "kick" ? 42 : voice === "timpani" ? 62 : 140, when + 0.12);
    g2.gain.value = 0.0001;
    osc.connect(g2); g2.connect(dest);
    safeRamp(g2.gain, 0.24 * vel, when + 0.008);
    safeRamp(g2.gain, 0.0001, when + (voice === "snare" ? 0.14 : 0.28));
    safeStart(osc, when); safeStop(osc, when + 0.3);
    liveNodes.push(osc);
    var drumNodes = [osc, g2];
    if (voice === "snare" || voice === "kick") {
      var noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer(ctx, 0.12, "white");
      var nf = ctx.createBiquadFilter();
      nf.type = voice === "snare" ? "bandpass" : "lowpass";
      nf.frequency.value = voice === "snare" ? 1800 : 180;
      var ng = ctx.createGain();
      ng.gain.value = 0.0001;
      noise.connect(nf); nf.connect(ng); ng.connect(dest);
      safeRamp(ng.gain, (voice === "snare" ? 0.08 : 0.05) * vel, when + 0.004);
      safeRamp(ng.gain, 0.0001, when + 0.12);
      safeStart(noise, when); safeStop(noise, when + 0.13);
      liveNodes.push(noise);
      drumNodes.push(noise, nf, ng);
    }
    claimVoice(drumNodes);
  }

  function currentSection() {
    if (!arrangement || !arrangement.sections || !arrangement.sections.length) return null;
    return arrangement.sections[sectionIndex % arrangement.sections.length];
  }

  function stepsInSection(section) {
    return Math.max(8, (section.bars || 4) * 8);
  }

  function scheduleStep(when) {
    try {
    var section = currentSection();
    if (!section) return;
    var beat = 60 / Math.max(48, bpm);
    var stepDur = beat / 2;
    var local = step % stepsInSection(section);
    var bar = Math.floor(local / 8);
    if (local % 8 === 0) {
      var chord = (section.chords && section.chords.length) ? section.chords[bar % section.chords.length] : "Am";
      var harmonyVoices = ensemblePlayers(arrangement).filter(function (voice) { return voice.role === "harmony" || voice.role === "pad" || voice.role === "ostinato"; });
      if (harmonyVoices.length) {
        var tones = chordTones(chord);
        for (var hv = 0; hv < harmonyVoices.length; hv++) {
          playEnsembleNote(harmonyVoices[hv], tones[hv % tones.length], when, beat * 3.5, 0.4, (tracks.ensemble && tracks.ensemble.input) || tracks.chords.input);
        }
      } else {
        playChord(chord, when, beat * 3.6, (arrangement.kit && arrangement.kit.chords) || "pad");
      }
      post({ type: "section", id: section.id, cue: section.cue || "", lyrics: section.lyrics || "" });
    }
    var melody = section.melody || [];
    var sectionBeat = local / 2;
    var ensemble = ensemblePlayers(arrangement);
    var timed = melody.length && typeof melody[0].startBeat === "number";
    if (ensemble.length && melody.length && (timed || local % 2 === 0)) {
      var leadVoices = ensemble.filter(function (voice) { return voice.role === "lead" || voice.role === "countermelody"; });
      if (!leadVoices.length) leadVoices = ensemble.slice(0, 1);
      var noteRow = timed ? null : melody[Math.floor(local / 2) % melody.length];
      if (timed) {
        for (var em = 0; em < melody.length; em++) {
          var estart = melody[em].startBeat || 0;
          if (estart >= sectionBeat && estart < sectionBeat + 0.5) {
            for (var lv = 0; lv < leadVoices.length; lv++) playEnsembleNote(leadVoices[lv], noteHz(melody[em].note), when, Math.max(0.12, (melody[em].beats || 1) * beat * 0.94), melody[em].velocity || 0.5, (tracks.ensemble && tracks.ensemble.input) || tracks.lead.input);
          }
        }
      } else if (noteRow) {
        for (var lv2 = 0; lv2 < leadVoices.length; lv2++) playEnsembleNote(leadVoices[lv2], noteHz(noteRow.note), when, Math.max(0.12, (noteRow.beats || 1) * beat * 0.92), noteRow.velocity || 0.5, (tracks.ensemble && tracks.ensemble.input) || tracks.lead.input);
      }
    } else if (timed) {
      for (var m = 0; m < melody.length; m++) {
        var start = melody[m].startBeat || 0;
        if (start >= sectionBeat && start < sectionBeat + 0.5) {
          var leadHz = noteHz(melody[m].note);
          playLead(leadHz, when + Math.max(0, (start - sectionBeat) * beat), Math.max(0.12, (melody[m].beats || 1) * beat * 0.94), melody[m].velocity || 0.55, (arrangement.kit && arrangement.kit.lead) || "rhodes", melody[m].glide ? lastLeadHz : 0);
          lastLeadHz = leadHz;
        }
      }
    } else if (melody.length && local % 2 === 0) {
      var row = melody[Math.floor(local / 2) % melody.length];
      var rowHz = noteHz(row.note);
      playLead(rowHz, when, Math.max(0.12, (row.beats || 1) * beat * 0.92), row.velocity || 0.55, (arrangement.kit && arrangement.kit.lead) || "rhodes", row.glide ? lastLeadHz : 0);
      lastLeadHz = rowHz;
    }
    var bass = section.bass || [];
    var bassTimed = bass.length && typeof bass[0].startBeat === "number";
    if (bassTimed) {
      for (var b = 0; b < bass.length; b++) {
        var bstart = bass[b].startBeat || 0;
        if (bstart >= sectionBeat && bstart < sectionBeat + 0.5) {
          playBass(bass[b].note, when, Math.max(0.2, (bass[b].beats || 2) * beat * 0.92), (arrangement.kit && arrangement.kit.bass) || "sub");
        }
      }
    } else if (bass.length && local % 4 === 0) {
      var brow = bass[Math.floor(local / 4) % bass.length];
      playBass(brow.note, when, beat * 1.8, (arrangement.kit && arrangement.kit.bass) || "sub");
    }
    var parts = ["soprano", "alto", "tenor", "bass"];
    var harmonies = section.harmonies;
    if (harmonies) {
      for (var h = 0; h < parts.length; h++) {
        var line = harmonies[parts[h]] || [];
        var timedLine = line.length && typeof line[0].startBeat === "number";
        if (timedLine) {
          for (var n = 0; n < line.length; n++) {
            var hstart = line[n].startBeat || 0;
            if (hstart >= sectionBeat && hstart < sectionBeat + 0.5) {
              playSinging(noteHz(line[n].note), when + Math.max(0, (hstart - sectionBeat) * beat), Math.max(0.16, (line[n].beats || 1) * beat * 0.96), line[n].velocity || 0.45, line[n].glide ? noteHz(line[Math.max(0, n - 1)].note) : 0);
            }
          }
        } else if (line.length && local % 8 === 0) {
          var held = line[bar % line.length];
          playSinging(noteHz(held.note), when, beat * 3.4, held.velocity || 0.42, 0);
        }
      }
    } else if (local % 8 === 0) {
      var derived = chordTones((section.chords && section.chords.length) ? section.chords[bar % section.chords.length] : "Am");
      playSinging((derived[1] || derived[0]) * 2, when, beat * 3.4, 0.4, 0);
      playSinging(derived[1] || derived[0], when, beat * 3.4, 0.36, 0);
      playSinging((derived[2] || derived[0]) * 0.5, when, beat * 3.4, 0.34, 0);
      playSinging((derived[0] || 220) * 0.5, when, beat * 3.4, 0.38, 0);
    }
    var drums = section.drums || [];
    for (var i = 0; i < drums.length; i++) {
      if (drums[i].step === local) playDrum(drums[i].voice, when, drums[i].velocity || 0.5);
    }
    step += 1;
    if (local + 1 >= stepsInSection(section)) {
      sectionIndex = (sectionIndex + 1) % arrangement.sections.length;
    }
    if (liveNodes.length > 140) liveNodes.splice(0, liveNodes.length - 80);
    } catch (e) {}
  }

  function scheduler() {
    try {
      if (!ctx || !playingMusic || paused) return;
      if (ctx.state === "closed") { rebuildContext(); ensure(); }
      resumeIfNeeded();
      var stepDur = (60 / Math.max(48, bpm)) / 2;
      while (nextTime < ctx.currentTime + 0.12) {
        scheduleStep(nextTime);
        nextTime += stepDur;
      }
    } catch (e) {}
  }

  function stopMusic() {
    playingMusic = false;
    if (schedTimer) { clearInterval(schedTimer); schedTimer = 0; }
    stopList(liveNodes);
    voiceGroups = [];
    liveSources = 0;
    stopVocal();
    stopImportStem();
    post({ type: "music", playing: false });
  }

  function playArrangement(next) {
    var audio = ensure();
    stopMusic();
    arrangement = next || arrangement;
    if (!arrangement) return;
    bpm = Math.max(48, Math.min(150, arrangement.bpm || 86));
    if (arrangement.pitch) applyPitch(arrangement.pitch);
    if (typeof arrangement.cutoff === "number" && stringBus && stringBus.body) safeParam(stringBus.body.frequency, 380 + arrangement.cutoff * 0.04);
    if (arrangement.mixer) {
      mixState = arrangement.mixer;
      if (!mixState.harmony) mixState.harmony = { volume: 0.72, pan: 0, mute: false, solo: false, reverb: 0.38 };
      if (!mixState.ensemble) mixState.ensemble = { volume: 0.68, pan: 0.06, mute: false, solo: false, reverb: 0.3 };
      if (!mixState.import) mixState.import = { volume: 0.8, pan: 0, mute: false, solo: false, reverb: 0.18 };
      if (!mixState.master) mixState.master = { volume: 1, pan: 0, mute: false, solo: false, reverb: 0.22 };
    }
    if (arrangement.vowel) setVowel(arrangement.vowel);
    else if (arrangement.sections && arrangement.sections[0] && arrangement.sections[0].harmonies) setVowel(arrangement.sections[0].harmonies.vowel);
    applyMix();
    resumeIfNeeded();
    playingMusic = true;
    sectionIndex = 0;
    step = 0;
    nextTime = audio.currentTime + 0.06;
    scheduler();
    schedTimer = setInterval(scheduler, 25);
    if (vocal.buffer) playVocal(audio.currentTime + 0.06);
    if (importStem.buffer) playImportStem(audio.currentTime + 0.06);
    post({ type: "music", playing: true, title: arrangement.title || "" });
  }

  function playMusic(piece) {
    if (piece && piece.sections) { playArrangement(piece); return; }
    var fake = {
      title: piece.title || "Song",
      bpm: piece.bpm || 72,
      kit: { lead: "rhodes", chords: "rhodes", bass: "sub", drums: "lofi" },
      mixer: mixState,
      sections: [{
        id: "verse", bars: 4,
        chords: piece.chordProgression || ["Am", "F", "C", "G"],
        melody: piece.melody || [{ note: "A4", beats: 1, velocity: 0.55 }],
        bass: [{ note: "A2", beats: 2, velocity: 0.6 }],
        drums: piece.percussion ? [{ step: 0, voice: "kick", velocity: 0.6 }, { step: 4, voice: "snare", velocity: 0.5 }] : [],
        lyrics: piece.lyrics || null, cue: null
      }]
    };
    playArrangement(fake);
  }

  function anySolo() {
    for (var i = 0; i < TRACKS.length; i++) if (mixState[TRACKS[i]] && mixState[TRACKS[i]].solo) return true;
    return false;
  }

  function applyMix() {
    if (!ctx) return;
    var solo = anySolo();
    TRACKS.forEach(function (id) {
      var row = mixState[id] || { volume: 0.7, pan: 0, mute: false, solo: false, reverb: 0.2 };
      var track = tracks[id];
      if (!track) return;
      var audible = !row.mute && (!solo || row.solo);
      var vol = audible ? Math.max(0, Math.min(1.42, row.volume)) : 0;
      safeTarget(track.dry.gain, vol, ctx.currentTime, 0.04);
      safeTarget(track.send.gain, vol * (row.reverb || 0), ctx.currentTime, 0.05);
      if (track.pan.pan) safeTarget(track.pan.pan, row.pan || 0, ctx.currentTime, 0.04);
    });
    var masterRow = mixState.master || { volume: 1, mute: false };
    if (masterGain) safeTarget(masterGain.gain, masterRow.mute ? 0 : Math.max(0, Math.min(1.42, masterRow.volume || 1)), ctx.currentTime, 0.04);
    if (room && room.wet) safeTarget(room.wet.gain, 0.12 + (masterFx.space || 0.28) * 0.4, ctx.currentTime, 0.08);
    if (eqLow) safeTarget(eqLow.gain, masterFx.low || 0, ctx.currentTime, 0.08);
    if (eqMid) safeTarget(eqMid.gain, masterFx.mid || 0, ctx.currentTime, 0.08);
    if (eqHigh) safeTarget(eqHigh.gain, masterFx.high || 0, ctx.currentTime, 0.08);
    if (limiter) safeParam(limiter.threshold, -1.2 - (1 - (masterFx.limiter || 0.86)) * 8);
  }

  function setTrack(id, patch) {
    if (!mixState[id]) return;
    for (var key in patch) mixState[id][key] = patch[key];
    applyMix();
  }

  function playPad(note, kit) {
    ensure();
    resumeIfNeeded();
    playLead(noteHz(note), ctx.currentTime + 0.01, 0.55, 0.7, kit || (arrangement && arrangement.kit && arrangement.kit.lead) || "rhodes");
  }

  function stopVocal() {
    try { vocal.source && vocal.source.stop(); } catch (e) {}
    try { vocal.source && vocal.source.disconnect(); } catch (e) {}
    vocal.source = null;
  }

  function vocalChain(audio) {
    var input = audio.createGain();
    var dest = tracks.voice.input;
    if (vocal.fx === "warmth") {
      var shelf = audio.createBiquadFilter();
      shelf.type = "lowshelf"; shelf.frequency.value = 220; shelf.gain.value = 3.5;
      var lp = audio.createBiquadFilter();
      lp.type = "lowpass"; lp.frequency.value = 5200;
      input.connect(shelf); shelf.connect(lp); lp.connect(dest);
    } else if (vocal.fx === "hall") {
      var send = audio.createGain(); send.gain.value = 0.45;
      input.connect(dest); input.connect(send); send.connect(room.input);
    } else if (vocal.fx === "doubler") {
      var delay = audio.createDelay(0.08);
      delay.delayTime.value = 0.028;
      var g = audio.createGain(); g.gain.value = 0.45;
      input.connect(dest); input.connect(delay); delay.connect(g); g.connect(dest);
    } else input.connect(dest);
    return input;
  }

  function stopImportStem() {
    try { importStem.source && importStem.source.stop(); } catch (e) {}
    try { importStem.source && importStem.source.disconnect(); } catch (e) {}
    importStem.source = null;
  }

  function playImportStem(when) {
    if (!importStem.buffer || !ctx || !tracks.import) return;
    stopImportStem();
    var src = ctx.createBufferSource();
    src.buffer = importStem.buffer;
    src.loop = !!importStem.loop;
    src.playbackRate.value = Math.max(0.5, Math.min(1.5, (importStem.speed || 1) * Math.pow(2, (importStem.pitch || 0) / 12)));
    src.connect(tracks.import.input);
    safeStart(src, when || ctx.currentTime);
    importStem.source = src;
    claimVoice([src]);
  }

  function loadImportStem(b64, opts) {
    try {
      ensure();
      if (!b64) { importStem.buffer = null; stopImportStem(); return; }
      if (opts) {
        if (typeof opts.loop === "boolean") importStem.loop = opts.loop;
        if (typeof opts.speed === "number") importStem.speed = opts.speed;
        if (typeof opts.pitch === "number") importStem.pitch = opts.pitch;
      }
      var raw = atob(b64);
      var bytes = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      var decoded = ctx.decodeAudioData(bytes.buffer.slice(0), function (buffer) {
        importStem.buffer = buffer;
        post({ type: "import", ready: true, duration: buffer.duration });
        if (playingMusic) playImportStem(ctx.currentTime + 0.02);
      }, function () {
        post({ type: "import", ready: false });
      });
      if (decoded && decoded.catch) decoded.catch(function () { post({ type: "import", ready: false }); });
    } catch (e) {
      post({ type: "import", ready: false });
    }
  }

  function playVocal(when) {
    if (!vocal.buffer || !ctx) return;
    stopVocal();
    var src = ctx.createBufferSource();
    src.buffer = vocal.buffer;
    src.connect(vocalChain(ctx));
    safeStart(src, when || ctx.currentTime);
    vocal.source = src;
    claimVoice([src]);
  }

  function loadVocal(b64) {
    try {
      ensure();
      if (!b64) { vocal.buffer = null; stopVocal(); return; }
      var raw = atob(b64);
      var bytes = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      var decoded = ctx.decodeAudioData(bytes.buffer.slice(0), function (buffer) {
        vocal.buffer = buffer;
        post({ type: "vocal", ready: true, duration: buffer.duration });
        if (playingMusic) playVocal(ctx.currentTime + 0.02);
      }, function () {
        post({ type: "vocal", ready: false });
      });
      if (decoded && decoded.catch) decoded.catch(function () { post({ type: "vocal", ready: false }); });
    } catch (e) {
      post({ type: "vocal", ready: false });
    }
  }

  function startEnergy() {
    if (energyTimer) return;
    energyTimer = setInterval(function () {
      if (!analyser || paused) return;
      analyser.getByteFrequencyData(meter);
      var sum = 0;
      for (var i = 0; i < meter.length; i++) sum += meter[i];
      post({ type: "energy", value: Math.min(1, (sum / meter.length) / 180) });
    }, 90);
  }

  function applyPitch(next) {
    if (!next || typeof next !== "object") return;
    if (typeof next.retuneMs === "number") pitchState.retuneMs = Math.max(0, Math.min(120, next.retuneMs));
    if (typeof next.flexTune === "number") pitchState.flexTune = Math.max(0, Math.min(1, next.flexTune));
    if (typeof next.formant === "number") pitchState.formant = Math.max(0, Math.min(1, next.formant));
    if (typeof next.harmonySpread === "number") pitchState.harmonySpread = Math.max(0, Math.min(1, next.harmonySpread));
    if (typeof next.vibrato === "number") pitchState.vibrato = Math.max(0, Math.min(1, next.vibrato));
    if (typeof next.space === "number") pitchState.space = Math.max(0, Math.min(1, next.space));
    if (typeof next.vocalLevel === "number") pitchState.vocalLevel = Math.max(0, Math.min(1, next.vocalLevel));
    if (typeof next.aiAuto === "boolean") pitchState.aiAuto = next.aiAuto;
    if (next.vowel === "ooh" || next.vowel === "aah" || next.vowel === "mmh") setVowel(next.vowel);
    else if (pitchState.formant < 0.34) setVowel("mmh");
    else if (pitchState.formant > 0.66) setVowel("aah");
    else setVowel("ooh");
    if (vocalBus && vocalBus.lfoGain && ctx) safeTarget(vocalBus.lfoGain.gain, 1.2 + pitchState.vibrato * 4.2, ctx.currentTime, 0.08);
    if (mixState.voice) mixState.voice.volume = pitchState.vocalLevel;
    if (mixState.harmony) {
      mixState.harmony.reverb = pitchState.space;
      mixState.harmony.pan = (pitchState.harmonySpread - 0.5) * 0.4;
    }
    applyMix();
  }

  function setPaused(next) {
    paused = !!next;
    if (!ctx) return;
    if (paused || hidden) { try { var halt = ctx.suspend(); if (halt && halt.catch) halt.catch(function () {}); } catch (e) {} }
    else { safeResume(); }
  }

  function handle(raw) {
    try {
    var msg = raw;
    if (typeof raw === "string") { try { msg = JSON.parse(raw); } catch (e) { return; } }
    if (!msg || !msg.type) return;
    if (msg.type === "playAmbient") {
      playAmbient(msg.kind || "rain");
    } else if (msg.type === "stopAmbient") stopAmbient();
    else if (msg.type === "playMusic") playMusic(msg.arrangement || msg.composition || {});
    else if (msg.type === "playArrangement") playArrangement(msg.arrangement || {});
    else if (msg.type === "stopMusic") stopMusic();
    else if (msg.type === "setMix") {
      if (msg.mixer) mixState = msg.mixer;
      if (typeof msg.ambientVol === "number") mixState.ambience.volume = msg.ambientVol;
      if (typeof msg.musicVol === "number") mixState.lead.volume = msg.musicVol;
      applyMix();
    } else if (msg.type === "setTrack") setTrack(msg.id, msg.patch || {});
    else if (msg.type === "setBpm") { bpm = Math.max(48, Math.min(150, msg.bpm || bpm)); if (arrangement) arrangement.bpm = bpm; }
    else if (msg.type === "setSection") { sectionIndex = Math.max(0, msg.index || 0); step = 0; }
    else if (msg.type === "pad") playPad(msg.note, msg.kit);
    else if (msg.type === "loadVocal") loadVocal(msg.base64 || "");
    else if (msg.type === "clearVocal") { vocal.buffer = null; stopVocal(); }
    else if (msg.type === "setVocalFx") { vocal.fx = msg.fx || "clean"; }
    else if (msg.type === "pause") setPaused(true);
    else if (msg.type === "resume") setPaused(false);
    else if (msg.type === "stopAll") { stopAmbient(); stopMusic(); }
    else if (msg.type === "setVowel") { ensure(); setVowel(msg.vowel); }
    else if (msg.type === "setPitch") { ensure(); applyPitch(msg.pitch || msg); }
    else if (msg.type === "setAmbienceGain") {
      if (ambienceBus && ctx) safeTarget(ambienceBus.gain.gain, Math.max(0, Math.min(0.18, msg.gain || 0)), ctx.currentTime, 0.08);
    }
    else if (msg.type === "setMasterFx") {
      if (typeof msg.warmth === "number") masterFx.warmth = Math.max(0, Math.min(1, msg.warmth));
      if (typeof msg.low === "number") masterFx.low = Math.max(-8, Math.min(8, msg.low));
      if (typeof msg.mid === "number") masterFx.mid = Math.max(-8, Math.min(8, msg.mid));
      if (typeof msg.high === "number") masterFx.high = Math.max(-8, Math.min(8, msg.high));
      if (typeof msg.space === "number") masterFx.space = Math.max(0, Math.min(1, msg.space));
      if (typeof msg.limiter === "number") masterFx.limiter = Math.max(0, Math.min(1, msg.limiter));
      if (warmthNode && warmthNode.curve !== undefined) warmthNode.curve = warmthCurve(masterFx.warmth);
      applyMix();
    }
    else if (msg.type === "loadImport") loadImportStem(msg.base64 || "", msg);
    else if (msg.type === "clearImport") stopImportStem();
    else if (msg.type === "setImport") {
      if (typeof msg.loop === "boolean") importStem.loop = msg.loop;
      if (typeof msg.speed === "number") importStem.speed = Math.max(0.5, Math.min(1.5, msg.speed));
      if (typeof msg.pitch === "number") importStem.pitch = Math.max(-12, Math.min(12, msg.pitch));
      if (playingMusic) playImportStem(ctx.currentTime + 0.02);
    }
    else if (msg.type === "unlock") { ensure(); resumeIfNeeded(); }
    } catch (e) {}
  }

  document.addEventListener("message", function (event) { handle(event.data); });
  window.addEventListener("message", function (event) { handle(event.data); });
  document.addEventListener("visibilitychange", function () {
    try {
      hidden = !!document.hidden;
      if (hidden) { try { ctx && ctx.suspend && ctx.suspend(); } catch (e) {} }
      else if (!paused) safeResume();
    } catch (e) {}
  });
  window.sophiaAmbient = { handle: handle };
  post({ type: "ready" });
})();
</script>
</body>
</html>`;

export function ambientEngineCommand(payload: Record<string, unknown>) {
  return "window.sophiaAmbient && window.sophiaAmbient.handle(" + JSON.stringify(JSON.stringify(payload)) + "); true;";
}
