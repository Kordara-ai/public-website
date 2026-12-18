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
   * ARCHITECTURAL DECISION: Gradual lane bend and off-screen lanes
   *
   * Context: Each stream should read as the matching stroke in mark.svg, entering the node at
   *   an angle (outer strokes at about 27 degrees, inner at about 16). KORD-202 used short bend
   *   windows and a cubic Hermite profile. That profile jumps from zero curvature (the flat
   *   lane) to its peak curvature right where the bend starts, so the bend read as a corner.
   *   Near the top or bottom edge, placeNode() also squeezed laneGap to keep all five lanes on
   *   screen, which compressed the swarm.
   * Decision: The remaining offset of each lane is g(u) of its full offset, where u = 1 at the
   *   bend start and u = 0 at the node. With v = 1 - u, g = 1 - (4-m)v^3 - (m-3)v^4. Value,
   *   slope and curvature are all continuous with the flat lane, so the bend eases in with no
   *   knee, and the slope at the node is m. placeNode() widens each lane's bend window towards
   *   the one where m = M_MIN gives the mark's entry angle, but caps it at BEND_CAP times the
   *   node distance (or the edge floor), with BEND_FRAC as the minimum window. laneGap keeps its
   *   normal value everywhere. Lanes that fall outside the canvas run off screen, and committed
   *   agents wrap outside the lanes (wrapTop/wrapBot) so they are not wrapped away; wanderers
   *   still wrap at the canvas edge.
   * Alternatives: (1) Keep the Hermite with wider windows: the curvature jump is smaller but
   *   still there. (2) A pure parabola: constant curvature, but still a jump at the bend start.
   *   (3) Let the windows grow until the entry angles are exact (cap 1.3, m >= 2): on desktop
   *   they then span the whole approach, no flat run is left, and the swarm is a funnel again.
   * Rationale: The flat run and the smooth bend matter more than exact entry angles. The caps
   *   sit between KORD-202's short windows and the full-width ones, so at the default node the
   *   entries are somewhat steeper than the mark (about 32 degrees outer and 22 inner at
   *   1440x900, more on narrow viewports). Below m = 2 the curve straightens just before the
   *   dot, as the mark's own strokes do; at M_MIN = 1.6 that is slight and does not read as an
   *   S. Above m = 4 the profile stops being monotonic and would invert.
   * Date: 2026-12-18
   * Ticket: KORD-205 (supersedes the KORD-202 profile)
   */
  // Minimum bend window per lane, as a fraction of the reach measured back from the node (reach
  // is nodeX, or EDGE_FLOOR * scale for a node near the left edge). The windows are usually
  // widened past this towards ENTRY_ANGLE, up to BEND_CAP (see placeNode()).
  var BEND_FRAC = [0.55, 0.42, 0.42, 0.42, 0.55];
  // Widest window per lane, x reach. This keeps the flat run: the profile eases in so gently that
  // the bend only becomes visible about 30% inside the window, i.e. about halfway out from the
  // node for outer lanes and 40% for inner ones.
  var BEND_CAP = [0.72, 0.56, 0.56, 0.56, 0.72];
  var EDGE_FLOOR = 340;                                  // px at scale 1: window floor for a node near the left edge
  var ENTRY_ANGLE = [27, 16, 0, 16, 27];                 // degrees from horizontal at the node
  var M_MIN = 1.6, M_MAX = 4;
  var laneApproach = new Float32Array(5);                // px over which each lane bends
  var laneM = new Float32Array(5);                       // profile slope at the node, per lane
  var wrapTop = 0, wrapBot = 0;                          // committed agents' wrap bounds; placeNode() sets them before the first step
  var frameState = { p: 0, barLen: 0 };                  // reused by step(): no per-frame allocation

  // Each stream is a cord with volume: agents sit at an angle around the cord's axis,
  // and that angle twists along the cord (and slowly over time) like a rope.
  var CORD_RADIUS = 0.17;   // fraction of laneGap
  var CORD_SPIN = 0.55;     // radians per second
  var cordTwist = 0.02;     // radians per pixel along the cord, set in layout()

  function laneY(l) { return nodeY + LANE_OFFSETS[l] * laneGap; }

  // Remaining fraction of a lane's offset at u (1 = bend start, 0 = node); see the decision above.
  function laneProfile(u, m) {
    var v = 1 - u;
    return 1 - (4 - m) * v * v * v - (m - 3) * v * v * v * v;
  }

  // Y of lane l's curve at x, for agents that (re)enter a lane partway along it.
  function laneCurveY(l, px) {
    var u = clamp((nodeX - px) / laneApproach[l], 0, 1);
    return nodeY + (laneY(l) - nodeY) * laneProfile(u, laneM[l]);
  }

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
      // Normal lane spacing even near an edge: lanes outside the canvas simply run off screen.
      nodeX = customNode.fx * W;
      nodeY = customNode.fy * H;
    }
    // Per lane: how far out the bend starts, and the node slope m. Pixel slope at the node is
    // off * m / ap, so the window that gives the mark's entry angle at m = M_MIN is
    // M_MIN * off / tan(angle). It is kept between a minimum (BEND_FRAC of nodeX, or of the
    // edge floor for a node near the left edge) and BEND_CAP times that reach, and m is then
    // solved for the window and clamped to [M_MIN, M_MAX].
    var reach = Math.max(nodeX, EDGE_FLOOR * scale);
    for (var l = 0; l < 5; l++) {
      var off = Math.abs(LANE_OFFSETS[l] * laneGap);
      var tanA = Math.tan(ENTRY_ANGLE[l] * Math.PI / 180);
      var minAp = reach * BEND_FRAC[l];
      var ap = off > 0 ? clamp(M_MIN * off / tanA, minAp, reach * BEND_CAP[l]) : minAp;
      laneApproach[l] = ap;
      laneM[l] = off > 0 ? clamp(tanA * ap / off, M_MIN, M_MAX) : 0;
    }
    // Wrap vertically outside both the canvas and the outer lanes, so agents on a lane that runs
    // off screen stay on it instead of being wrapped to the opposite edge.
    wrapTop = Math.min(-12, laneY(0) - laneGap);
    wrapBot = Math.max(H + 12, laneY(4) + laneGap);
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
          // Approach along a lane: flat in the lane until its bend window, then easing into the
          // node, like the curves in the mark. The lane's remaining offset from the node is
          // g(u) of its full offset (u = 1 where the bend starts, 0 at the node), with zero
          // slope and curvature at the bend start and slope m at the node (see laneProfile()).
          var ln = lane[i], ap = laneApproach[ln], m = laneM[ln];
          dx = nodeX - px;
          var u = clamp(dx / ap, 0, 1), v = 1 - u;
          var g = laneProfile(u, m);
          var gp = v * v * (3 * (4 - m) + 4 * (m - 3) * v); // dg/du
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

      // Edges: committed agents that leave along the trajectory re-enter on the left in their
      // lane, on its curve (the bend may already have started off screen).
      if (px > exitX) {
        if (c > 0.3) {
          px = -10 - Math.random() * 40;
          py = laneCurveY(lane[i], px) + gauss() * laneGap * 0.22;
          vx[i] = s; vy[i] = 0;
        } else {
          px -= W + 24;
        }
      } else if (px < -60) {
        px += W + 60;
      }
      // Committed agents wrap outside their lanes (which may run off screen); wanderers wrap at
      // the canvas edge. Wrapping to the opposite bound (not by the span) means agents left
      // outside the bounds after the node moves reappear at an edge, never mid-canvas.
      var top = c > 0.001 ? wrapTop : -12, bot = c > 0.001 ? wrapBot : H + 12;
      if (py < top) py = bot; else if (py > bot) py = top;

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
