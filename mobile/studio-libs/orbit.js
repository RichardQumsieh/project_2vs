/* SophiaOrbit: tiny touch camera controls for three.js scenes in Sophia Studio.
 * One finger rotates, two fingers pinch-zoom, double-tap resets. Auto-rotate pauses while touched
 * and resumes a few seconds later. Works with any camera that has position and lookAt. */
(function () {
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function attach(camera, element, options) {
    options = options || {};
    var t = options.target || { x: 0, y: 0, z: 0 };
    var target = { x: t.x || 0, y: t.y || 0, z: t.z || 0 };
    var startDistance = options.distance || 4;
    var minD = options.minDistance || startDistance * 0.4;
    var maxD = options.maxDistance || startDistance * 3;
    var startTheta = options.theta || 0.6;
    var startPhi = options.phi || 1.2;
    var state = { theta: startTheta, phi: startPhi, distance: startDistance, vTheta: 0, vPhi: 0 };
    var api = { autoRotate: options.autoRotate !== false, autoRotateSpeed: options.autoRotateSpeed || 0.6, state: state };
    var userAuto = api.autoRotate;
    var pointers = {};
    var lastPinch = 0;
    var idleUntil = 0;
    var lastTap = 0;
    element.style.touchAction = 'none';
    function count() { return Object.keys(pointers).length; }
    function pinchDistance() {
      var ids = Object.keys(pointers); if (ids.length < 2) return 0;
      var a = pointers[ids[0]], b = pointers[ids[1]];
      return Math.hypot(a.x - b.x, a.y - b.y);
    }
    element.addEventListener('pointerdown', function (e) {
      try { element.setPointerCapture(e.pointerId); } catch (err) {}
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      state.vTheta = 0; state.vPhi = 0;
      idleUntil = Infinity;
      if (count() === 2) lastPinch = pinchDistance();
      var now = Date.now();
      if (count() === 1 && now - lastTap < 300) api.reset();
      lastTap = now;
    });
    element.addEventListener('pointermove', function (e) {
      var p = pointers[e.pointerId]; if (!p) return;
      var dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (count() === 1) {
        var size = Math.max(200, Math.min(element.clientWidth || 360, element.clientHeight || 640));
        state.vTheta = -dx / size * Math.PI * 1.6;
        state.vPhi = -dy / size * Math.PI * 1.6;
        state.theta += state.vTheta;
        state.phi = clamp(state.phi + state.vPhi, 0.15, Math.PI - 0.15);
      } else if (count() === 2) {
        var d = pinchDistance();
        if (lastPinch > 0 && d > 0) state.distance = clamp(state.distance * lastPinch / d, minD, maxD);
        lastPinch = d;
      }
    });
    function up(e) {
      delete pointers[e.pointerId];
      if (count() < 2) lastPinch = 0;
      if (count() === 0) idleUntil = Date.now() + 3000;
    }
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', up);
    element.addEventListener('wheel', function (e) { e.preventDefault(); state.distance = clamp(state.distance * (e.deltaY > 0 ? 1.1 : 0.9), minD, maxD); }, { passive: false });
    api.update = function (dt) {
      dt = Math.min(0.1, dt || 0.016);
      if (count() === 0) {
        state.theta += state.vTheta; state.phi = clamp(state.phi + state.vPhi, 0.15, Math.PI - 0.15);
        state.vTheta *= 0.9; state.vPhi *= 0.9;
        if (Math.abs(state.vTheta) < 1e-4) state.vTheta = 0;
        if (Math.abs(state.vPhi) < 1e-4) state.vPhi = 0;
        if (api.autoRotate && Date.now() > idleUntil) state.theta += dt * api.autoRotateSpeed;
      }
      var s = Math.sin(state.phi);
      camera.position.set(target.x + state.distance * s * Math.sin(state.theta), target.y + state.distance * Math.cos(state.phi), target.z + state.distance * s * Math.cos(state.theta));
      camera.lookAt(target.x, target.y, target.z);
    };
    api.setAutoRotate = function (on) { api.autoRotate = !!on; userAuto = api.autoRotate; idleUntil = 0; };
    api.reset = function () { state.theta = startTheta; state.phi = startPhi; state.distance = startDistance; state.vTheta = 0; state.vPhi = 0; api.autoRotate = userAuto; idleUntil = 0; };
    api.setTarget = function (x, y, z) { target.x = x; target.y = y; target.z = z; };
    api.update(0);
    return api;
  }
  window.SophiaOrbit = { attach: attach };
})();
