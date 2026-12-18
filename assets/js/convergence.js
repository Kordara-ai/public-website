/*
 * Convergence: the Kordara mark brought to life at population scale.
 *
 * Thousands of agents wander independently on a shifting flow field (individual
 * behaviour). An attractor appears, agents commit at different times according
 * to their own susceptibility, and the crowd resolves into five streams that
 * merge at a node and leave along one teal trajectory (the emergent outcome).
 * The timeline plays once: after convergence the streams keep flowing through
 * the node indefinitely rather than releasing and looping. Clicking open space
 * moves the node to the click and replays the timeline from the wander.
 *
 * No dependencies. One rAF loop, typed arrays, no per-frame allocation.
 */
(function () {
  'use strict';

  var canvas = document.getElementById('convergence');
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext('2d', { alpha: false });

  // ---- Palette (from the Convergence brand) ----
  var NAVY = '#0F1B2D';
  var FADE = 'rgba(15, 27, 45, 0.2)';
  var AGENT = 'rgba(255, 255, 255, 0.72)';
  // Depth layers across each cord's cross-section: back, middle, front.
  var DEPTH_FILL = ['rgba(200, 214, 232, 0.34)', AGENT, 'rgba(255, 255, 255, 0.98)'];
  var DEPTH_SIZE = [0.75, 1, 1.4];
  var TEAL = '#2A9D8F';
  var TEAL_AGENT = 'rgba(64, 196, 178, 0.95)';

  // ---- Timeline (seconds) ----
  var COMMIT_START = 3.6;   // earliest commitment
  var COMMIT_SPREAD = 3.4;  // latest agent commits COMMIT_SPREAD later
  var COMMIT_RAMP = 1.6;
  var BAR_START = 7.8, BAR_END = 9.6;
  var START_TIME = 1.2;     // start mid-wander so the first view is already alive

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var finePointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches;

  var W = 0, H = 0, dpr = 1, scale = 1;
  var nodeX = 0, nodeY = 0, laneGap = 0;
  var N = 0;
  var x, y, vx, vy, spd, susc, lane, phase, rad, layer, onBar;

  var pointerX = -1e4, pointerY = -1e4;
  // After a click the pointer sits on the new node; ignore it as a perturbation until it
  // moves away, or it would push agents off the node they're converging on.
  var pointerQuiet = false, quietX = 0, quietY = 0;
  // Node placed by a click, as fractions of the canvas so it survives resizes.
  var customNode = null;
  var running = false, visible = true, inView = true;
  var lastTime = 0, simTime = 0, seed = Math.random() * 1000;

  // Small deterministic-ish helpers
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(a, b, t) { t = clamp((t - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function gauss() { return (Math.random() + Math.random() + Math.random() - 1.5) / 1.5; }

  // Five lanes echo the mark's five curves.
  var LANE_OFFSETS = [-2, -1, 0, 1, 2];

  /*
   * ARCHITECTURAL DECISION: Lane shape follows the mark's beziers
   *
   * Context: Each stream should read as the matching stroke in mark.svg: flat in its own
   *   lane for most of the way in, bending late, and entering the node at an angle
   *   (outer strokes end at about 27 degrees, inner at about 16). One bend window over 80% of
   *   the node distance, with a quadratic profile, made the swarm a funnel of diagonals.
   * Decision: Each lane has its own bend window (BEND_FRAC of nodeX) and a cubic Hermite
   *   offset profile, flat where the bend starts and with slope m at the node. placeNode()
   *   solves m per lane so the entry angle hits ENTRY_ANGLE.
   * Alternatives: A fixed m of about 1 is simpler, but the entry angle then drifts with aspect
   *   ratio and with lanes squeezed near the top or bottom edge.
   * Rationale: The acceptance criteria name angles, and solving m holds them at the default
   *   node position on desktop. m is kept in [M_MIN, M_MAX]: below about 0.7 the curve plunges
   *   mid-bend and flattens just before the dot (an S, not the mark), so on tall viewports the
   *   window is widened instead; above 3 the profile is no longer monotonic and would invert,
   *   so near the top or bottom edge the entry angle comes in under target.
   * Date: 2026-12-18
   * Ticket: KORD-202
   */
  // Bend window per lane, as a fraction of nodeX measured back from the node (the ticket's
  // "fraction of the way out from the node"). The profile leaves the lane with zero slope, so
  // the bend becomes visible about 12% inside the window: these put the visible bend at
  // about 41% (outer) and 30% (inner) of the way out from the node.
  var BEND_FRAC = [0.47, 0.34, 0.34, 0.34, 0.47];
  var ENTRY_ANGLE = [27, 16, 0, 16, 27];                 // degrees from horizontal at the node
  var M_MIN = 0.7, M_MAX = 2.9;
  var laneApproach = new Float32Array(5);                // px over which each lane bends
  var laneM = new Float32Array(5);                       // Hermite slope at the node, per lane
  var frameState = { p: 0, barLen: 0 };                  // reused by step(): no per-frame allocation

  // Each stream is a cord with volume: agents sit at an angle around the cord's axis,
  // and that angle twists along the cord (and slowly over time) like a rope.
  var CORD_RADIUS = 0.17;   // fraction of laneGap
  var CORD_SPIN = 0.55;     // radians per second
  var cordTwist = 0.02;     // radians per pixel along the cord, set in layout()

  function laneY(l) { return nodeY + LANE_OFFSETS[l] * laneGap; }

  function layout() {
    var rect = canvas.getBoundingClientRect();
    W = Math.max(1, rect.width);
    H = Math.max(1, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    scale = clamp(Math.min(W, H) / 800, 0.6, 1.4);
    placeNode();
    cordTwist = (Math.PI * 2) / (420 * scale); // one full turn every ~420px

    var target = Math.round(clamp((W * H) / 850, 350, 1700));
    if (target !== N) allocate(target);

    ctx.fillStyle = NAVY;
    ctx.fillRect(0, 0, W, H);
  }

  function placeNode() {
    var narrow = W < 720;
    nodeX = narrow ? W * 0.56 : W * 0.66;
    nodeY = narrow ? H * 0.34 : H * 0.46;
    laneGap = narrow ? H * 0.075 : H * 0.15;
    if (customNode) {
      nodeX = customNode.fx * W;
      nodeY = customNode.fy * H;
      // Squeeze the lanes when the node is near the top or bottom so all five stay on screen.
      var room = Math.min(nodeY, H - nodeY) - 16 * scale;
      laneGap = clamp(room / 2, laneGap * 0.3, laneGap);
    }
    // Per lane: how far out the bend starts, and the node slope m that gives the mark's entry
    // angle. Pixel slope at the node is off * m / ap, so m = tan(angle) * ap / off. The window
    // is widened where needed to keep m >= M_MIN (tall viewports), and never shorter than a
    // floor scaled per lane, so a node near the left edge still bends and inner lanes still
    // bend later than outer ones.
    for (var l = 0; l < 5; l++) {
      var off = Math.abs(LANE_OFFSETS[l] * laneGap);
      var tanA = Math.tan(ENTRY_ANGLE[l] * Math.PI / 180);
      var ap = Math.max(nodeX * BEND_FRAC[l], 340 * scale * BEND_FRAC[l]);
      if (off > 0) ap = Math.max(ap, M_MIN * off / tanA);
      laneApproach[l] = ap;
      laneM[l] = off > 0 ? clamp(tanA * ap / off, M_MIN, M_MAX) : 0;
    }
  }

  function allocate(n) {
    N = n;
    x = new Float32Array(n); y = new Float32Array(n);
    vx = new Float32Array(n); vy = new Float32Array(n);
    spd = new Float32Array(n); susc = new Float32Array(n);
    lane = new Uint8Array(n); phase = new Float32Array(n);
    rad = new Float32Array(n); layer = new Uint8Array(n);
    onBar = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      x[i] = Math.random() * W;
      y[i] = Math.random() * H;
      vx[i] = 0; vy[i] = 0;
      reroll(i);
    }
  }

  // Each agent's individual character.
  function reroll(i) {
    spd[i] = (0.35 + Math.random() * 0.75);
    susc[i] = Math.random();
    lane[i] = (Math.random() * 5) | 0;
    phase[i] = Math.random() * Math.PI * 2;
    // Radial position in the cord, weighted toward the surface so it reads as a tube.
    rad[i] = 0.45 + 0.55 * Math.sqrt(Math.random());
  }

  // Cheap, smooth, time-varying flow field (sum of sines, stands in for curl noise).
  function fieldAngle(px, py, t, ph) {
    var s = seed;
    return (
      Math.sin(px * 0.0031 + t * 0.21 + s) +
      Math.cos(py * 0.0027 - t * 0.17 + s * 1.3) +
      Math.sin((px - py) * 0.0019 + t * 0.11 + s * 0.7) * 0.8
    ) * 1.6 + Math.sin(t * 0.9 + ph) * 0.6;
  }

  function step(dt, t) {
    var p = t; // single pass: once converged, the state holds and the streams keep flowing
    var k = dt * 60; // normalise to 60fps units
    var barLen = smooth(BAR_START, BAR_END, p);
    var exitX = W + 12;
    var R = 120 * scale, R2 = R * R;
    var steerRate = 1 - Math.pow(1 - 0.075, k);

    for (var i = 0; i < N; i++) {
      var px = x[i], py = y[i];
      var depth = 0; // -1 (back of the cord) .. 1 (front)

      // Commitment: susceptible agents commit first.
      var cStart = COMMIT_START + (1 - susc[i]) * COMMIT_SPREAD;
      var c = smooth(cStart, cStart + COMMIT_RAMP, p);

      // Individual behaviour: wander on the field.
      var a = fieldAngle(px, py, t, phase[i]);
      var s = spd[i] * scale;
      var tx = Math.cos(a) * s;
      var ty = Math.sin(a) * s;

      if (c > 0.001) {
        var dx, dy, len, cs = (1.6 + spd[i] * 1.3) * scale;
        if (px < nodeX) {
          // Approach along a lane: flat in the lane until its bend window, then bending into
          // the node, like the curves in the mark. The lane's remaining offset from the node
          // is g(u) of its full offset (u = 1 where the bend starts, 0 at the node), a cubic
          // Hermite with g(1) = 1, g'(1) = 0 (flat at the bend start), g(0) = 0 and
          // g'(0) = m (the angled entry): g = m*u*(1-u)^2 + u^2*(3-2u).
          var ln = lane[i], ap = laneApproach[ln], m = laneM[ln];
          dx = nodeX - px;
          var u = clamp(dx / ap, 0, 1), v = 1 - u;
          var g = m * u * v * v + u * u * (3 - 2 * u);
          var gp = m * v * (1 - 3 * u) + 6 * u * v;      // dg/du
          // Own place in the cord: an angle around its axis that twists along it. The cord
          // tapers as it nears the node so the five meet cleanly at the dot.
          var theta = phase[i] + px * cordTwist + t * CORD_SPIN;
          var cr = rad[i] * CORD_RADIUS * laneGap * (0.35 + 0.65 * u);
          var cosT = Math.cos(theta), sinT = Math.sin(theta);
          var off = laneY(ln) - nodeY + cosT * cr;
          var aimY = nodeY + off * g;
          var slope = -off * gp / ap                         // path tangent (dy per dx)
                    - sinT * cr * cordTwist * g;             // plus the twist around the cord
          dx = 1;
          dy = slope + (aimY - py) * 0.02;                // follow the curve, correct drift
          depth = sinT * rad[i] * c;
          len = Math.sqrt(dx * dx + dy * dy) || 1;
          tx += ((dx / len) * cs - tx) * c;
          ty += ((dy / len) * cs - ty) * c;
          onBar[i] = 0;
        } else {
          // Past the node: join the trajectory and flow out along it.
          var bar = barLen > 0.02;
          dy = (nodeY - py) * (bar ? 0.12 : 0.04);
          dx = bar ? 1 : 0.4;
          len = Math.sqrt(dx * dx + dy * dy) || 1;
          var bs = cs * (bar ? 1.9 : 1);
          tx += ((dx / len) * bs - tx) * c;
          ty += ((dy / len) * bs - ty) * c;
          onBar[i] = bar && Math.abs(py - nodeY) < 10 * scale && c > 0.6 ? 1 : 0;
        }
      } else {
        onBar[i] = 0;
      }

      // Pointer: a local perturbation agents swerve around ("what if?").
      var ex = px - pointerX, ey = py - pointerY, d2 = ex * ex + ey * ey;
      if (!pointerQuiet && d2 < R2) {
        var d = Math.sqrt(d2) || 1, push = (1 - d / R) * 2.4 * scale;
        tx += (ex / d) * push;
        ty += (ey / d) * push;
      }

      vx[i] += (tx - vx[i]) * steerRate;
      vy[i] += (ty - vy[i]) * steerRate;
      px += vx[i] * k;
      py += vy[i] * k;

      // Edges: committed agents that leave along the trajectory re-enter on the left in their lane.
      if (px > exitX) {
        if (c > 0.3) {
          px = -10 - Math.random() * 40;
          py = laneY(lane[i]) + gauss() * laneGap * 0.22;
          vx[i] = s; vy[i] = 0;
        } else {
          px -= W + 24;
        }
      } else if (px < -60) {
        px += W + 60;
      }
      if (py < -12) py += H + 24; else if (py > H + 12) py -= H + 24;

      x[i] = px; y[i] = py;
      layer[i] = depth < -0.3 ? 0 : depth > 0.3 ? 2 : 1;
    }
    frameState.p = p;
    frameState.barLen = barLen;
    return frameState;
  }

  function draw(state) {
    // Trails: fade the previous frame rather than storing history.
    ctx.globalAlpha = 1;
    ctx.fillStyle = FADE;
    ctx.fillRect(0, 0, W, H);

    var size = 1.5 * Math.max(scale, 0.85);
    var half = size / 2;

    // Back to front, so the near side of each cord overlaps the far side.
    for (var L = 0; L < 3; L++) {
      var ls = size * DEPTH_SIZE[L], lh = ls / 2;
      ctx.fillStyle = DEPTH_FILL[L];
      ctx.beginPath();
      for (var i = 0; i < N; i++) if (!onBar[i] && layer[i] === L) ctx.rect(x[i] - lh, y[i] - lh, ls, ls);
      ctx.fill();
    }

    ctx.fillStyle = TEAL_AGENT;
    ctx.beginPath();
    for (var j = 0; j < N; j++) if (onBar[j]) ctx.rect(x[j] - half, y[j] - half, size * 1.2, size * 1.2);
    ctx.fill();

    // The outcome: node + trajectory.
    var vis = state.barLen;
    if (vis > 0.002) {
      var endX = nodeX + (W + 20 - nodeX) * state.barLen;
      ctx.globalAlpha = vis;
      ctx.strokeStyle = TEAL;
      ctx.lineCap = 'round';
      ctx.lineWidth = 7 * scale;
      ctx.beginPath();
      ctx.moveTo(nodeX, nodeY);
      ctx.lineTo(endX, nodeY);
      ctx.stroke();
    }
    var nodeVis = smooth(COMMIT_START + 1, BAR_START, state.p);
    if (nodeVis > 0.002) {
      var pulse = 1 + Math.sin(simTime * 3.2) * 0.12;
      ctx.globalAlpha = nodeVis * 0.18;
      ctx.fillStyle = TEAL;
      ctx.beginPath();
      ctx.arc(nodeX, nodeY, 22 * scale * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = nodeVis;
      ctx.beginPath();
      ctx.arc(nodeX, nodeY, 7 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    if (!running) return;
    var dt = clamp((now - lastTime) / 1000, 0, 1 / 20); // avoid jumps after stalls
    lastTime = now;
    simTime += dt;

    draw(step(dt, simTime));
    requestAnimationFrame(frame);
  }

  function updateRunning() {
    var should = visible && inView && !reduceMotion;
    if (should && !running) {
      running = true;
      lastTime = performance.now();
      requestAnimationFrame(frame);
    } else if (!should) {
      running = false;
    }
  }

  // Reduced motion: simulate quietly to the converged moment and leave one still frame.
  // Also used for review: append #t=<seconds> to the URL to freeze on that moment of the timeline.
  var frozenAt = (function () {
    var m = /[#&]t=([\d.]+)/.exec(location.hash);
    return m ? parseFloat(m[1]) : null;
  })();

  function renderStill() {
    layout();
    var dt = 1 / 60, t = 0, target = frozenAt != null ? frozenAt : 10.4, drawFrom = target - 1.2, state;
    while (t < target) {
      state = step(dt, t);
      if (t >= drawFrom) draw(state);
      t += dt;
    }
  }

  // ---- Wiring ----
  var resizeTimer = 0;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (reduceMotion) renderStill(); else layout();
    }, 150);
  });

  document.addEventListener('visibilitychange', function () {
    visible = document.visibilityState === 'visible';
    updateRunning();
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      inView = entries[0].isIntersecting;
      updateRunning();
    }).observe(canvas);
  }

  if (finePointer) {
    var host = canvas.parentElement;
    host.addEventListener('pointermove', function (e) {
      var r = canvas.getBoundingClientRect();
      pointerX = e.clientX - r.left;
      pointerY = e.clientY - r.top;
      if (pointerQuiet) {
        var qx = pointerX - quietX, qy = pointerY - quietY, qr = 140 * scale;
        if (qx * qx + qy * qy > qr * qr) pointerQuiet = false;
      }
    });
    host.addEventListener('pointerleave', function () { pointerX = pointerY = -1e4; });
  }

  // Click in open space: move the node there and replay the timeline.
  canvas.parentElement.addEventListener('click', function (e) {
    if (e.button !== 0 || e.target.closest('a, button, h1, p')) return;
    var sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed) return; // finishing a text selection, not a click
    var r = canvas.getBoundingClientRect();
    var cx = e.clientX - r.left, cy = e.clientY - r.top;
    if (cx < 0 || cy < 0 || cx > r.width || cy > r.height) return;
    customNode = {
      fx: clamp(cx / r.width, 0.04, 0.96),
      fy: clamp(cy / r.height, 0.06, 0.94)
    };
    pointerQuiet = true; quietX = cx; quietY = cy;
    if (reduceMotion) { renderStill(); return; }
    placeNode(); // no layout(): keep the current agents and trails, just replay from them
    simTime = START_TIME;
  });

  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    var onChange = function () {
      reduceMotion = mq.matches;
      if (reduceMotion) { running = false; renderStill(); } else { updateRunning(); }
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  if (frozenAt != null) reduceMotion = true;

  if (reduceMotion) {
    renderStill();
  } else {
    layout();
    simTime = START_TIME;
    updateRunning();
  }
})();
