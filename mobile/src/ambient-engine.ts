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
    chords: { volume: 0.62, pan: 0.12, mute: false, solo: false, reverb: 0.34 },
    bass: { volume: 0.7, pan: 0, mute: false, solo: false, reverb: 0.08 },
    drums: { volume: 0.58, pan: 0.04, mute: false, solo: false, reverb: 0.12 },
    ambience: { volume: 0.42, pan: 0, mute: false, solo: false, reverb: 0.4 }
  };
  var TRACKS = ["voice", "lead", "chords", "bass", "drums", "ambience"];
  var paused = false;

  function post(msg) {
    try { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(msg)); } catch (e) {}
  }

  function ensure() {
    if (ctx) return ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    meter = new Uint8Array(analyser.frequencyBinCount);
    master.connect(analyser);
    analyser.connect(ctx.destination);
    room = makeRoom(ctx);
    TRACKS.forEach(function (id) { tracks[id] = makeTrack(ctx, id); });
    applyMix();
    startEnergy();
    return ctx;
  }

  function makeTrack(audio, id) {
    var input = audio.createGain();
    var dry = audio.createGain();
    var send = audio.createGain();
    var pan = audio.createStereoPanner ? audio.createStereoPanner() : audio.createGain();
    input.connect(dry);
    input.connect(send);
    dry.connect(pan);
    pan.connect(master);
    send.connect(room.input);
    return { id: id, input: input, dry: dry, send: send, pan: pan };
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
      try { list[i].stop && list[i].stop(); } catch (e) {}
      try { list[i].disconnect && list[i].disconnect(); } catch (e) {}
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
    src.start();
    ambientNodes.push(src, filter, g);
    return src;
  }

  function startRain(audio) {
    loopNoise(audio, "pink", 2.4, tracks.ambience.input, 0.22, "bandpass", 1800);
    loopNoise(audio, "white", 1.6, tracks.ambience.input, 0.07, "highpass", 2400);
    loopNoise(audio, "brown", 2.8, tracks.ambience.input, 0.24, "lowpass", 140);
  }
  function startCafe(audio) {
    loopNoise(audio, "pink", 2.6, tracks.ambience.input, 0.16, "lowpass", 900);
    loopNoise(audio, "brown", 2.2, tracks.ambience.input, 0.11, "bandpass", 420);
  }
  function startFireplace(audio) {
    loopNoise(audio, "brown", 2.8, tracks.ambience.input, 0.32, "lowpass", 220);
    loopNoise(audio, "pink", 2.0, tracks.ambience.input, 0.08, "bandpass", 700);
    var crackle = audio.createBufferSource();
    crackle.buffer = noiseBuffer(audio, 1.8, "white");
    crackle.loop = true;
    var f = audio.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 1600;
    f.Q.value = 0.8;
    var g = audio.createGain();
    g.gain.value = 0.05;
    crackle.connect(f); f.connect(g); g.connect(tracks.ambience.input);
    crackle.start();
    ambientNodes.push(crackle, f, g);
  }
  function startWind(audio) {
    loopNoise(audio, "pink", 2.8, tracks.ambience.input, 0.18, "bandpass", 280);
    loopNoise(audio, "pink", 2.4, tracks.ambience.input, 0.1, "bandpass", 740);
  }

  function playAmbient(kind) {
    var audio = ensure();
    stopList(ambientNodes);
    if (audio.state === "suspended") audio.resume();
    playingAmbient = kind || "rain";
    if (playingAmbient === "cafe") startCafe(audio);
    else if (playingAmbient === "fireplace") startFireplace(audio);
    else if (playingAmbient === "wind") startWind(audio);
    else startRain(audio);
    post({ type: "ambient", playing: playingAmbient });
  }

  function stopAmbient() {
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
    var m = /^([A-G](?:#|b)?)(.*)$/.exec((symbol || "Am").trim());
    if (!m) return [220, 261.63, 329.63];
    var names = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
    var flats = { Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#" };
    var root = flats[m[1]] || m[1];
    var start = names.indexOf(root);
    if (start < 0) start = 9;
    var q = (m[2] || "").toLowerCase();
    var minor = q.indexOf("min") === 0 || q === "m" || (q.charAt(0) === "m" && q.charAt(1) !== "a");
    var ints = [0, minor ? 3 : 4, 7];
    if (q.indexOf("maj7") >= 0) ints.push(11);
    else if (q.indexOf("7") >= 0 || q.indexOf("9") >= 0) ints.push(10);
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
    g.gain.exponentialRampToValueAtTime(Math.max(0.02, 0.16 * vel), when + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.start(when);
    osc.stop(when + dur + 0.04);
    liveNodes.push(osc);
  }

  function playLead(hz, when, dur, vel, kit) {
    var dest = tracks.lead.input;
    if (kit === "synth") envTone(ctx, hz, when, dur, vel, dest, "sawtooth", 1400);
    else if (kit === "harp") envTone(ctx, hz, when, dur * 1.1, vel, dest, "triangle", 2400);
    else if (kit === "strings") envTone(ctx, hz, when, dur * 1.2, vel * 0.8, dest, "sawtooth", 1200);
    else if (kit === "choir") envTone(ctx, hz, when, dur * 1.15, vel * 0.7, dest, "sine", 1600);
    else envTone(ctx, hz, when, dur, vel, dest, kit === "rhodes" ? "sine" : "triangle", kit === "rhodes" ? 1700 : 2200);
  }

  function playChord(symbol, when, dur, kit) {
    var tones = chordTones(symbol);
    var dest = tracks.chords.input;
    for (var i = 0; i < tones.length; i++) {
      envTone(ctx, tones[i], when, dur, 0.55, dest, kit === "pad" || kit === "strings" ? "sawtooth" : "sine", kit === "pad" ? 1100 : 1800);
    }
  }

  function playBass(note, when, dur, kit) {
    var hz = noteHz(note);
    envTone(ctx, kit === "sub" ? hz : hz, when, dur, 0.8, tracks.bass.input, "sine", kit === "sub" ? 180 : 280);
  }

  function playDrum(voice, when, vel) {
    var dest = tracks.drums.input;
    if (voice === "hat" || voice === "brush") {
      var src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx, 0.08, "white");
      var f = ctx.createBiquadFilter();
      f.type = "highpass";
      f.frequency.value = voice === "hat" ? 5200 : 1800;
      var g = ctx.createGain();
      g.gain.value = 0.0001;
      src.connect(f); f.connect(g); g.connect(dest);
      g.gain.exponentialRampToValueAtTime(0.05 * vel, when + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
      src.start(when); src.stop(when + 0.08);
      liveNodes.push(src);
      return;
    }
    var osc = ctx.createOscillator();
    var g2 = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = voice === "timpani" ? 92 : voice === "kick" ? 58 : 180;
    g2.gain.value = 0.0001;
    osc.connect(g2); g2.connect(dest);
    g2.gain.exponentialRampToValueAtTime(0.22 * vel, when + 0.01);
    g2.gain.exponentialRampToValueAtTime(0.0001, when + (voice === "snare" ? 0.12 : 0.22));
    osc.start(when); osc.stop(when + 0.26);
    liveNodes.push(osc);
  }

  function currentSection() {
    if (!arrangement || !arrangement.sections || !arrangement.sections.length) return null;
    return arrangement.sections[sectionIndex % arrangement.sections.length];
  }

  function stepsInSection(section) {
    return Math.max(8, (section.bars || 4) * 8);
  }

  function scheduleStep(when) {
    var section = currentSection();
    if (!section) return;
    var beat = 60 / Math.max(55, bpm);
    var stepDur = beat / 2;
    var local = step % stepsInSection(section);
    if (local === 0) {
      var chord = (section.chords && section.chords.length) ? section.chords[Math.floor(step / 8) % section.chords.length] : "Am";
      playChord(chord, when, beat * 2.1, (arrangement.kit && arrangement.kit.chords) || "pad");
      post({ type: "section", id: section.id, cue: section.cue || "", lyrics: section.lyrics || "" });
    }
    var melody = section.melody || [];
    if (melody.length && local % 2 === 0) {
      var row = melody[Math.floor(local / 2) % melody.length];
      playLead(noteHz(row.note), when, Math.max(0.12, (row.beats || 1) * beat * 0.92), row.velocity || 0.55, (arrangement.kit && arrangement.kit.lead) || "rhodes");
    }
    var bass = section.bass || [];
    if (bass.length && local % 4 === 0) {
      var brow = bass[Math.floor(local / 4) % bass.length];
      playBass(brow.note, when, beat * 1.8, (arrangement.kit && arrangement.kit.bass) || "sub");
    }
    var drums = section.drums || [];
    for (var i = 0; i < drums.length; i++) {
      if (drums[i].step === local) playDrum(drums[i].voice, when, drums[i].velocity || 0.5);
    }
    step += 1;
    if (local + 1 >= stepsInSection(section)) {
      sectionIndex = (sectionIndex + 1) % arrangement.sections.length;
    }
    if (liveNodes.length > 80) liveNodes.splice(0, liveNodes.length - 48);
  }

  function scheduler() {
    if (!ctx || !playingMusic || paused) return;
    var stepDur = (60 / Math.max(55, bpm)) / 2;
    while (nextTime < ctx.currentTime + 0.12) {
      scheduleStep(nextTime);
      nextTime += stepDur;
    }
  }

  function stopMusic() {
    playingMusic = false;
    if (schedTimer) { clearInterval(schedTimer); schedTimer = 0; }
    stopList(liveNodes);
    stopVocal();
    post({ type: "music", playing: false });
  }

  function playArrangement(next) {
    var audio = ensure();
    stopMusic();
    arrangement = next || arrangement;
    if (!arrangement) return;
    bpm = Math.max(55, Math.min(150, arrangement.bpm || 86));
    if (arrangement.mixer) mixState = arrangement.mixer;
    applyMix();
    if (audio.state === "suspended") audio.resume();
    playingMusic = true;
    sectionIndex = 0;
    step = 0;
    nextTime = audio.currentTime + 0.06;
    scheduler();
    schedTimer = setInterval(scheduler, 25);
    if (vocal.buffer) playVocal(audio.currentTime + 0.06);
    if (playingAmbient) { /* keep room bed */ }
    else playAmbient("rain");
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
      var vol = audible ? row.volume : 0;
      track.dry.gain.setTargetAtTime(vol, ctx.currentTime, 0.04);
      track.send.gain.setTargetAtTime(vol * (row.reverb || 0), ctx.currentTime, 0.05);
      if (track.pan.pan) track.pan.pan.setTargetAtTime(row.pan || 0, ctx.currentTime, 0.04);
    });
  }

  function setTrack(id, patch) {
    if (!mixState[id]) return;
    for (var key in patch) mixState[id][key] = patch[key];
    applyMix();
  }

  function playPad(note, kit) {
    ensure();
    if (ctx.state === "suspended") ctx.resume();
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

  function playVocal(when) {
    if (!vocal.buffer || !ctx) return;
    stopVocal();
    var src = ctx.createBufferSource();
    src.buffer = vocal.buffer;
    src.connect(vocalChain(ctx));
    src.start(when || ctx.currentTime);
    vocal.source = src;
  }

  function loadVocal(b64) {
    ensure();
    if (!b64) { vocal.buffer = null; stopVocal(); return; }
    var raw = atob(b64);
    var bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    ctx.decodeAudioData(bytes.buffer.slice(0), function (buffer) {
      vocal.buffer = buffer;
      post({ type: "vocal", ready: true, duration: buffer.duration });
      if (playingMusic) playVocal(ctx.currentTime + 0.02);
    }, function () {
      post({ type: "vocal", ready: false });
    });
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

  function setPaused(next) {
    paused = !!next;
    if (!ctx) return;
    if (paused) { try { ctx.suspend(); } catch (e) {} }
    else { try { ctx.resume(); } catch (e) {} }
  }

  function handle(raw) {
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
    else if (msg.type === "setBpm") { bpm = Math.max(55, Math.min(150, msg.bpm || bpm)); if (arrangement) arrangement.bpm = bpm; }
    else if (msg.type === "setSection") { sectionIndex = Math.max(0, msg.index || 0); step = 0; }
    else if (msg.type === "pad") playPad(msg.note, msg.kit);
    else if (msg.type === "loadVocal") loadVocal(msg.base64 || "");
    else if (msg.type === "clearVocal") { vocal.buffer = null; stopVocal(); }
    else if (msg.type === "setVocalFx") { vocal.fx = msg.fx || "clean"; }
    else if (msg.type === "pause") setPaused(true);
    else if (msg.type === "resume") setPaused(false);
    else if (msg.type === "stopAll") { stopAmbient(); stopMusic(); }
    else if (msg.type === "unlock") { ensure(); if (ctx.state === "suspended") ctx.resume(); }
  }

  document.addEventListener("message", function (event) { handle(event.data); });
  window.addEventListener("message", function (event) { handle(event.data); });
  window.sophiaAmbient = { handle: handle };
  post({ type: "ready" });
})();
</script>
</body>
</html>`;

export function ambientEngineCommand(payload: Record<string, unknown>) {
  return "window.sophiaAmbient && window.sophiaAmbient.handle(" + JSON.stringify(JSON.stringify(payload)) + "); true;";
}
