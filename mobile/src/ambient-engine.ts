/**
 * Hidden Web Audio document for Ambient Stay.
 * Stereo / binaural depth, generated room IR, layered soundscapes, and a live
 * Rhodes + bass + pulse + vocal-formant humming synthesizer. Zero AI tokens.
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
  var ambientGain = null;
  var musicGain = null;
  var ambientNodes = [];
  var musicNodes = [];
  var musicTimer = 0;
  var spatial = "wide";
  var ambientVol = 0.78;
  var musicVol = 0.72;
  var room = null;

  function post(msg) {
    try { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(msg)); } catch (e) {}
  }

  function ensure() {
    if (ctx) return ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.92;
    master.connect(ctx.destination);
    ambientGain = ctx.createGain();
    musicGain = ctx.createGain();
    ambientGain.gain.value = ambientVol;
    musicGain.gain.value = musicVol;
    room = makeRoom(ctx);
    ambientGain.connect(room.input);
    musicGain.connect(room.input);
    room.output.connect(master);
    return ctx;
  }

  function makeRoom(audio) {
    var input = audio.createGain();
    var dry = audio.createGain();
    var wet = audio.createGain();
    dry.gain.value = 0.78;
    wet.gain.value = spatial === "wide" ? 0.34 : 0.18;
    var convolver = audio.createConvolver();
    convolver.buffer = impulse(audio, spatial === "wide" ? 2.4 : 1.4, 2.6);
    var tone = audio.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 4200;
    tone.Q.value = 0.7;
    var warm = audio.createBiquadFilter();
    warm.type = "lowshelf";
    warm.frequency.value = 180;
    warm.gain.value = 3.2;
    input.connect(dry);
    input.connect(convolver);
    convolver.connect(wet);
    dry.connect(warm);
    wet.connect(warm);
    warm.connect(tone);
    var output = audio.createGain();
    tone.connect(output);
    return { input: input, output: output, wet: wet, convolver: convolver };
  }

  function impulse(audio, seconds, decay) {
    var rate = audio.sampleRate;
    var length = Math.floor(rate * seconds);
    var buffer = audio.createBuffer(2, length, rate);
    for (var c = 0; c < 2; c++) {
      var data = buffer.getChannelData(c);
      for (var i = 0; i < length; i++) {
        var t = i / length;
        var early = i < rate * 0.03 ? (Math.random() * 2 - 1) * 0.45 : 0;
        data[i] = ((Math.random() * 2 - 1) * Math.pow(1 - t, decay) + early) * (c === 0 ? 1 : 0.92);
      }
    }
    return buffer;
  }

  function noiseBuffer(audio, seconds, color) {
    var length = Math.floor(audio.sampleRate * seconds);
    var buffer = audio.createBuffer(2, length, audio.sampleRate);
    for (var c = 0; c < 2; c++) {
      var data = buffer.getChannelData(c);
      var last = 0;
      var brown = 0;
      for (var i = 0; i < length; i++) {
        var white = Math.random() * 2 - 1;
        if (color === "brown") {
          brown = (brown + 0.02 * white) / 1.02;
          data[i] = brown * 3.2;
        } else if (color === "pink") {
          last = 0.97 * last + 0.03 * white;
          data[i] = last * 2.4 + white * 0.18;
        } else {
          data[i] = white;
        }
      }
    }
    return buffer;
  }

  function loopNoise(audio, color, seconds) {
    var src = audio.createBufferSource();
    src.buffer = noiseBuffer(audio, seconds || 3.5, color || "white");
    src.loop = true;
    src.start();
    ambientNodes.push(src);
    return src;
  }

  function pan(audio, value) {
    var node = audio.createStereoPanner ? audio.createStereoPanner() : audio.createGain();
    if (node.pan) node.pan.value = value;
    return node;
  }

  function binaural(audio, inputNode, panValue) {
    var wide = spatial === "wide";
    var splitterGainL = audio.createGain();
    var splitterGainR = audio.createGain();
    var delayL = audio.createDelay(0.05);
    var delayR = audio.createDelay(0.05);
    var itd = wide ? 0.00055 : 0.00022;
    delayL.delayTime.value = panValue < 0 ? 0 : itd * Math.abs(panValue);
    delayR.delayTime.value = panValue > 0 ? 0 : itd * Math.abs(panValue);
    var left = pan(audio, wide ? Math.max(-1, panValue - 0.18) : panValue * 0.7);
    var right = pan(audio, wide ? Math.min(1, panValue + 0.18) : panValue * 0.7);
    inputNode.connect(delayL);
    inputNode.connect(delayR);
    delayL.connect(left);
    delayR.connect(right);
    var merge = audio.createGain();
    left.connect(merge);
    right.connect(merge);
    return merge;
  }

  function stopList(list) {
    for (var i = 0; i < list.length; i++) {
      try { list[i].stop && list[i].stop(); } catch (e) {}
      try { list[i].disconnect && list[i].disconnect(); } catch (e) {}
    }
    list.length = 0;
  }

  function applySpatial() {
    if (!room || !ctx) return;
    room.wet.gain.setTargetAtTime(spatial === "wide" ? 0.34 : 0.18, ctx.currentTime, 0.08);
    room.convolver.buffer = impulse(ctx, spatial === "wide" ? 2.4 : 1.4, 2.6);
  }

  function startRain(audio) {
    var bed = loopNoise(audio, "pink", 4);
    var bedFilter = audio.createBiquadFilter();
    bedFilter.type = "bandpass";
    bedFilter.frequency.value = 1800;
    bedFilter.Q.value = 0.55;
    var bedGain = audio.createGain();
    bedGain.gain.value = 0.22;
    bed.connect(bedFilter);
    bedFilter.connect(bedGain);
    binaural(audio, bedGain, -0.15).connect(ambientGain);

    var drops = loopNoise(audio, "white", 2.8);
    var dropFilter = audio.createBiquadFilter();
    dropFilter.type = "highpass";
    dropFilter.frequency.value = 2400;
    var dropGain = audio.createGain();
    dropGain.gain.value = 0.08;
    drops.connect(dropFilter);
    dropFilter.connect(dropGain);
    binaural(audio, dropGain, 0.42).connect(ambientGain);

    var rumble = loopNoise(audio, "brown", 5);
    var rumbleFilter = audio.createBiquadFilter();
    rumbleFilter.type = "lowpass";
    rumbleFilter.frequency.value = 140;
    var rumbleGain = audio.createGain();
    rumbleGain.gain.value = 0.28;
    rumble.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    binaural(audio, rumbleGain, -0.05).connect(ambientGain);

    var dripTimer = setInterval(function () {
      if (!ctx) return;
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      var f = ctx.createBiquadFilter();
      osc.type = "sine";
      osc.frequency.value = 1800 + Math.random() * 2200;
      f.type = "bandpass";
      f.frequency.value = osc.frequency.value;
      f.Q.value = 8;
      g.gain.value = 0.0001;
      osc.connect(f);
      f.connect(g);
      binaural(ctx, g, Math.random() * 1.4 - 0.7).connect(ambientGain);
      var now = ctx.currentTime;
      g.gain.exponentialRampToValueAtTime(0.09 + Math.random() * 0.08, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09 + Math.random() * 0.08);
      osc.start(now);
      osc.stop(now + 0.2);
      ambientNodes.push(osc);
    }, 180);
    ambientNodes.push({ stop: function () { clearInterval(dripTimer); }, disconnect: function () {} });
  }

  function startCafe(audio) {
    var roomTone = loopNoise(audio, "pink", 4.2);
    var roomFilter = audio.createBiquadFilter();
    roomFilter.type = "lowpass";
    roomFilter.frequency.value = 900;
    var roomGain = audio.createGain();
    roomGain.gain.value = 0.16;
    roomTone.connect(roomFilter);
    roomFilter.connect(roomGain);
    binaural(audio, roomGain, 0).connect(ambientGain);

    var murmur = loopNoise(audio, "brown", 3.6);
    var murmurFilter = audio.createBiquadFilter();
    murmurFilter.type = "bandpass";
    murmurFilter.frequency.value = 420;
    murmurFilter.Q.value = 0.8;
    var murmurGain = audio.createGain();
    murmurGain.gain.value = 0.12;
    murmur.connect(murmurFilter);
    murmurFilter.connect(murmurGain);
    binaural(audio, murmurGain, 0.25).connect(ambientGain);

    var chords = [
      [196.00, 246.94, 293.66, 369.99],
      [174.61, 220.00, 261.63, 329.63],
      [146.83, 185.00, 220.00, 293.66],
      [164.81, 207.65, 246.94, 329.63]
    ];
    var chordGain = audio.createGain();
    chordGain.gain.value = 0.045;
    var chordFilter = audio.createBiquadFilter();
    chordFilter.type = "lowpass";
    chordFilter.frequency.value = 1400;
    chordGain.connect(chordFilter);
    binaural(audio, chordFilter, -0.2).connect(ambientGain);
    var chordIndex = 0;
    function playChord() {
      if (!ctx) return;
      var notes = chords[chordIndex % chords.length];
      chordIndex += 1;
      notes.forEach(function (hz, i) {
        var osc = ctx.createOscillator();
        var g = ctx.createGain();
        osc.type = i === 0 ? "triangle" : "sine";
        osc.frequency.value = hz;
        g.gain.value = 0.0001;
        osc.connect(g);
        g.connect(chordGain);
        var now = ctx.currentTime;
        g.gain.exponentialRampToValueAtTime(0.18, now + 0.4);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 5.6);
        osc.start(now);
        osc.stop(now + 5.8);
        ambientNodes.push(osc);
      });
    }
    playChord();
    var chordTimer = setInterval(playChord, 5600);
    ambientNodes.push({ stop: function () { clearInterval(chordTimer); }, disconnect: function () {} });

    var clinkTimer = setInterval(function () {
      if (!ctx || Math.random() > 0.55) return;
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 2100 + Math.random() * 900;
      g.gain.value = 0.0001;
      osc.connect(g);
      binaural(ctx, g, Math.random() * 1.2 - 0.6).connect(ambientGain);
      var now = ctx.currentTime;
      g.gain.exponentialRampToValueAtTime(0.07, now + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      osc.start(now);
      osc.stop(now + 0.32);
      ambientNodes.push(osc);
    }, 2400);
    ambientNodes.push({ stop: function () { clearInterval(clinkTimer); }, disconnect: function () {} });
  }

  function startFireplace(audio) {
    var glow = loopNoise(audio, "brown", 4.5);
    var glowFilter = audio.createBiquadFilter();
    glowFilter.type = "lowpass";
    glowFilter.frequency.value = 220;
    var glowGain = audio.createGain();
    glowGain.gain.value = 0.34;
    glow.connect(glowFilter);
    glowFilter.connect(glowGain);
    binaural(audio, glowGain, 0).connect(ambientGain);

    var air = loopNoise(audio, "pink", 3.2);
    var airFilter = audio.createBiquadFilter();
    airFilter.type = "bandpass";
    airFilter.frequency.value = 700;
    var airGain = audio.createGain();
    airGain.gain.value = 0.07;
    air.connect(airFilter);
    airFilter.connect(airGain);
    binaural(audio, airGain, 0.1).connect(ambientGain);

    var crackleTimer = setInterval(function () {
      if (!ctx) return;
      var burst = ctx.createBufferSource();
      burst.buffer = noiseBuffer(ctx, 0.12, "white");
      var f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = 900 + Math.random() * 2400;
      f.Q.value = 1.4;
      var g = ctx.createGain();
      g.gain.value = 0.0001;
      burst.connect(f);
      f.connect(g);
      binaural(ctx, g, Math.random() * 1.6 - 0.8).connect(ambientGain);
      var now = ctx.currentTime;
      var peak = 0.08 + Math.random() * 0.16;
      g.gain.exponentialRampToValueAtTime(peak, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05 + Math.random() * 0.12);
      burst.start(now);
      burst.stop(now + 0.2);
      ambientNodes.push(burst);
    }, 140 + Math.random() * 80);
    ambientNodes.push({ stop: function () { clearInterval(crackleTimer); }, disconnect: function () {} });
  }

  function startWind(audio) {
    function band(freq, q, gainValue, panValue, lfoRate) {
      var src = loopNoise(audio, "pink", 4.8);
      var filter = audio.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = freq;
      filter.Q.value = q;
      var g = audio.createGain();
      g.gain.value = gainValue;
      var lfo = audio.createOscillator();
      var lfoGain = audio.createGain();
      lfo.frequency.value = lfoRate;
      lfoGain.gain.value = freq * 0.28;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();
      src.connect(filter);
      filter.connect(g);
      binaural(audio, g, panValue).connect(ambientGain);
      ambientNodes.push(lfo);
    }
    band(280, 0.7, 0.2, -0.55, 0.07);
    band(740, 0.9, 0.12, 0.58, 0.11);

    var padGain = audio.createGain();
    padGain.gain.value = 0.035;
    [110, 164.81, 220].forEach(function (hz) {
      var osc = audio.createOscillator();
      osc.type = "sine";
      osc.frequency.value = hz;
      osc.connect(padGain);
      osc.start();
      ambientNodes.push(osc);
    });
    binaural(audio, padGain, 0).connect(ambientGain);
  }

  function playAmbient(kind) {
    var audio = ensure();
    stopList(ambientNodes);
    if (audio.state === "suspended") audio.resume();
    if (kind === "cafe") startCafe(audio);
    else if (kind === "fireplace") startFireplace(audio);
    else if (kind === "wind") startWind(audio);
    else startRain(audio);
    post({ type: "ambient", playing: kind });
  }

  function stopAmbient() {
    stopList(ambientNodes);
    post({ type: "ambient", playing: null });
  }

  var FORMANTS = {
    mmm: [280, 1100, 2300],
    ooh: [300, 870, 2400],
    ahh: [700, 1220, 2600]
  };

  function noteHz(note) {
    var m = /^([A-G])(#|b)?([0-8])$/.exec(note || "");
    if (!m) return 220;
    var names = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    var semi = names[m[1]] || 9;
    if (m[2] === "#") semi += 1;
    if (m[2] === "b") semi -= 1;
    var midi = 12 * (Number(m[3]) + 1) + semi;
    return 440 * Math.pow(2, (midi - 69) / 12);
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
    else if (q.indexOf("6") >= 0) ints.push(9);
    if (q.indexOf("9") >= 0) ints.push(14);
    return ints.map(function (iv) {
      var midi = 48 + start + iv;
      return 440 * Math.pow(2, (midi - 69) / 12);
    });
  }

  function rhodes(audio, hz, when, dur, vel, dest) {
    var osc = audio.createOscillator();
    var over = audio.createOscillator();
    var g = audio.createGain();
    var f = audio.createBiquadFilter();
    osc.type = "sine";
    over.type = "triangle";
    osc.frequency.value = hz;
    over.frequency.value = hz * 2.01;
    f.type = "lowpass";
    f.frequency.value = 1800;
    g.gain.value = 0.0001;
    osc.connect(f);
    over.connect(f);
    f.connect(g);
    g.connect(dest);
    g.gain.exponentialRampToValueAtTime(0.16 * vel, when + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.start(when); over.start(when);
    osc.stop(when + dur + 0.05); over.stop(when + dur + 0.05);
    musicNodes.push(osc, over);
  }

  function bass(audio, hz, when, dur, dest) {
    var osc = audio.createOscillator();
    var g = audio.createGain();
    var f = audio.createBiquadFilter();
    osc.type = "sine";
    osc.frequency.value = hz / 2;
    f.type = "lowpass";
    f.frequency.value = 280;
    g.gain.value = 0.0001;
    osc.connect(f);
    f.connect(g);
    g.connect(dest);
    g.gain.exponentialRampToValueAtTime(0.18, when + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.start(when);
    osc.stop(when + dur + 0.04);
    musicNodes.push(osc);
  }

  function pulse(audio, when, dest, accent) {
    var src = audio.createBufferSource();
    src.buffer = noiseBuffer(audio, 0.08, "white");
    var f = audio.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = accent ? 1800 : 4200;
    var g = audio.createGain();
    g.gain.value = 0.0001;
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    g.gain.exponentialRampToValueAtTime(accent ? 0.08 : 0.035, when + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.07);
    src.start(when);
    src.stop(when + 0.09);
    musicNodes.push(src);
  }

  function humVoice(audio, hz, vowel, when, dur, gainValue, dest) {
    var formants = FORMANTS[vowel] || FORMANTS.mmm;
    var carrier = audio.createOscillator();
    carrier.type = "sawtooth";
    carrier.frequency.value = hz;
    var vibrato = audio.createOscillator();
    var vibGain = audio.createGain();
    vibrato.frequency.value = 5.1;
    vibGain.gain.value = hz * 0.012;
    vibrato.connect(vibGain);
    vibGain.connect(carrier.frequency);
    var breath = audio.createBufferSource();
    breath.buffer = noiseBuffer(audio, Math.max(0.2, dur), "pink");
    var breathGain = audio.createGain();
    breathGain.gain.value = 0.03;
    var mix = audio.createGain();
    carrier.connect(mix);
    breath.connect(breathGain);
    breathGain.connect(mix);
    var env = audio.createGain();
    env.gain.value = 0.0001;
    formants.forEach(function (freq, i) {
      var bp = audio.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = freq;
      bp.Q.value = i === 0 ? 8 : 10;
      var g = audio.createGain();
      g.gain.value = i === 0 ? 1 : i === 1 ? 0.55 : 0.22;
      mix.connect(bp);
      bp.connect(g);
      g.connect(env);
    });
    env.connect(dest);
    env.gain.exponentialRampToValueAtTime(Math.max(0.04, gainValue), when + 0.12);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    carrier.start(when);
    vibrato.start(when);
    breath.start(when);
    carrier.stop(when + dur + 0.05);
    vibrato.stop(when + dur + 0.05);
    breath.stop(when + dur + 0.05);
    musicNodes.push(carrier, vibrato, breath);
  }

  function stopMusic() {
    if (musicTimer) { clearTimeout(musicTimer); musicTimer = 0; }
    stopList(musicNodes);
    post({ type: "music", playing: false });
  }

  function playMusic(piece) {
    var audio = ensure();
    stopMusic();
    if (audio.state === "suspended") audio.resume();
    var bus = audio.createGain();
    bus.gain.value = 0.9;
    binaural(audio, bus, 0.05).connect(musicGain);
    var bpm = Math.max(48, Math.min(108, piece.bpm || 72));
    var beat = 60 / bpm;
    var chords = piece.chordProgression && piece.chordProgression.length ? piece.chordProgression : ["Am", "F", "C", "G"];
    var melody = piece.melody && piece.melody.length ? piece.melody : [{ note: "A4", beats: 1, velocity: 0.55 }];
    var contour = piece.hummingContour && piece.hummingContour.length ? piece.hummingContour : [];
    var loopBeats = melody.reduce(function (sum, row) { return sum + (row.beats || 1); }, 0);
    var loopSec = Math.max(6, loopBeats * beat);

    function schedule(startAt) {
      var t = startAt;
      chords.forEach(function (chord, index) {
        var tones = chordTones(chord);
        var when = startAt + index * (loopSec / chords.length);
        var dur = loopSec / chords.length + 0.2;
        tones.forEach(function (hz) { rhodes(audio, hz, when, dur, 0.7, bus); });
        bass(audio, tones[0], when, dur, bus);
      });
      melody.forEach(function (row) {
        var dur = (row.beats || 1) * beat;
        rhodes(audio, noteHz(row.note) * 2, t, dur * 0.92, row.velocity || 0.55, bus);
        t += dur;
      });
      if (contour.length) {
        for (var i = 0; i < contour.length; i++) {
          var point = contour[i];
          var next = contour[i + 1];
          var durH = next ? Math.max(0.12, next.t - point.t) : 0.6;
          humVoice(audio, point.hz, point.vowel || "mmm", startAt + point.t, durH, point.gain || 0.35, bus);
        }
      } else {
        var ht = startAt;
        melody.forEach(function (row) {
          var dur = (row.beats || 1) * beat;
          humVoice(audio, noteHz(row.note), piece.style === "choir" ? "ahh" : "mmm", ht, dur * 0.95, 0.32, bus);
          ht += dur;
        });
      }
      if (piece.percussion) {
        var steps = Math.round(loopSec / (beat / 2));
        for (var s = 0; s < steps; s++) pulse(audio, startAt + s * (beat / 2), bus, s % 4 === 0);
      }
      musicTimer = setTimeout(function () { schedule(audio.currentTime + 0.05); }, Math.max(500, (loopSec - 0.12) * 1000));
    }

    schedule(audio.currentTime + 0.08);
    post({ type: "music", playing: true, title: piece.title || "" });
  }

  function setMix(next) {
    ensure();
    if (typeof next.ambientVol === "number") {
      ambientVol = Math.max(0, Math.min(1, next.ambientVol));
      ambientGain.gain.setTargetAtTime(ambientVol, ctx.currentTime, 0.05);
    }
    if (typeof next.musicVol === "number") {
      musicVol = Math.max(0, Math.min(1, next.musicVol));
      musicGain.gain.setTargetAtTime(musicVol, ctx.currentTime, 0.05);
    }
    if (next.spatial === "stereo" || next.spatial === "wide") {
      spatial = next.spatial;
      applySpatial();
    }
  }

  function handle(raw) {
    var msg = raw;
    if (typeof raw === "string") {
      try { msg = JSON.parse(raw); } catch (e) { return; }
    }
    if (!msg || !msg.type) return;
    if (msg.type === "playAmbient") {
      if (msg.spatial) spatial = msg.spatial;
      if (typeof msg.ambientVol === "number") ambientVol = msg.ambientVol;
      playAmbient(msg.kind || "rain");
      setMix({ ambientVol: ambientVol, musicVol: musicVol, spatial: spatial });
    } else if (msg.type === "stopAmbient") stopAmbient();
    else if (msg.type === "playMusic") {
      if (typeof msg.musicVol === "number") musicVol = msg.musicVol;
      playMusic(msg.composition || {});
      setMix({ musicVol: musicVol });
    } else if (msg.type === "stopMusic") stopMusic();
    else if (msg.type === "setMix") setMix(msg);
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
