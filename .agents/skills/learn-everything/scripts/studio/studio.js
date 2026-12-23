(function () {
  'use strict';

  var cards = Array.prototype.slice.call(document.querySelectorAll('.card[data-qid]'));
  if (!cards.length) return;

  /* 1. Resolve existing workbook localStorage KEY safely */
  var WORKBOOK_KEY = 'learn_everything_workbook_v1';
  var scriptEls = document.querySelectorAll('script');
  for (var si = 0; si < scriptEls.length; si++) {
    var m = (scriptEls[si].textContent || '').match(/var\s+KEY\s*=\s*'([^']+)'/);
    if (m && m[1]) { WORKBOOK_KEY = m[1]; break; }
  }
  var WRONG_META_KEY = WORKBOOK_KEY + '__wrong_meta_v1';
  var PREFS_KEY = 'learn_everything_studio_prefs_v2';
  var IDB_NAME = 'learn_everything_ink_v1';
  var IDB_STORE = 'layers';

  var WRONG_TAGS = [
    '公式/定理记混',
    '正负号/方向搞反',
    '模型/前提漏判',
    '计算/代数失误',
    '概念/原理盲区',
    '波形/画图出错'
  ];

  var PEN_COLORS = [
    { color: '#1e293b', label: '墨黑' },
    { color: '#c81e1e', label: '批改红' },
    { color: '#1d4ed8', label: '电路蓝' },
    { color: '#15803d', label: '松绿' },
    { color: '#d97706', label: '琥珀' },
    { color: '#0e7490', label: '青靛' },
    { color: '#9a3412', label: '赭棕' },
    { color: '#475569', label: '石墨灰' }
  ];

  var HL_COLORS = [
    { color: '#facc15', label: '荧光黄' },
    { color: '#4ade80', label: '薄荷绿' },
    { color: '#fb7185', label: '重点粉' },
    { color: '#38bdf8', label: '天际蓝' },
    { color: '#fb923c', label: '暖橙' }
  ];

  var prefs = {
    tool: 'pen',            /* pen | hl | eraser | lasso | shape */
    activeSlot: 1,          /* 0, 1, 2 */
    slots: [
      { color: '#1e293b', width: 2.3 },
      { color: '#c81e1e', width: 2.4 },
      { color: '#1d4ed8', width: 2.2 }
    ],
    hl: { color: '#facc15', width: 5.5, straightLine: true },
    eraser: { mode: 'stroke', autoReturn: true, hlOnly: false },
    shape: { kind: 'line' }, /* line | arrow | dashed | rect | circle */
    holdSnap: true,
    fingerGestures: true,
    penOnly: true,
    dark: false,
    collapsed: false,
    grid: 'dot',            /* dot | square | ruled | blank */
    dockOrient: 'horizontal', /* horizontal | vertical */
    dockPos: null,          /* { left, top } */
    focusSplitH: 46,        /* landscape left pane % (22..78) */
    focusSplitV: 40         /* portrait top pane % (22..76) */
  };
  var prevDrawTool = 'pen';

  function loadPrefs() {
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return;
      var p = JSON.parse(raw);
      if (!p || typeof p !== 'object') return;
      if (p.tool) prefs.tool = p.tool;
      if (typeof p.activeSlot === 'number' && p.activeSlot >= 0 && p.activeSlot <= 2) prefs.activeSlot = p.activeSlot;
      if (Array.isArray(p.slots) && p.slots.length === 3) {
        prefs.slots = p.slots.map(function (sl, idx) {
          var fallback = prefs.slots[idx];
          return {
            color: (sl && sl.color) || fallback.color,
            width: (sl && typeof sl.width === 'number') ? sl.width : fallback.width
          };
        });
      }
      if (p.hl) prefs.hl = Object.assign(prefs.hl, p.hl);
      if (p.eraser) prefs.eraser = Object.assign(prefs.eraser, p.eraser);
      if (p.shape) prefs.shape = Object.assign(prefs.shape, p.shape);
      ['holdSnap', 'fingerGestures', 'penOnly', 'dark', 'collapsed'].forEach(function (k) {
        if (typeof p[k] === 'boolean') prefs[k] = p[k];
      });
      if (p.grid) prefs.grid = p.grid;
      if (p.dockOrient === 'horizontal' || p.dockOrient === 'vertical') prefs.dockOrient = p.dockOrient;
      if (p.dockPos && typeof p.dockPos.left === 'number') prefs.dockPos = p.dockPos;
      if (typeof p.focusSplitH === 'number' && p.focusSplitH >= 22 && p.focusSplitH <= 78) prefs.focusSplitH = p.focusSplitH;
      if (typeof p.focusSplitV === 'number' && p.focusSplitV >= 22 && p.focusSplitV <= 76) prefs.focusSplitV = p.focusSplitV;
    } catch (e) {}
  }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {}
  }

  function currentSlot() {
    return prefs.slots[prefs.activeSlot] || prefs.slots[0];
  }

  loadPrefs();
  if (prefs.dark) document.documentElement.setAttribute('data-theme', 'dark');

  /* 2. Toast helper */
  var toastEl = document.createElement('div');
  toastEl.className = 'ink-toast';
  document.body.appendChild(toastEl);
  var toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 1750);
  }

  /* 3. Wrong-reason metadata & stats */
  var wrongMeta = {};
  function loadWrongMeta() {
    try {
      var raw = localStorage.getItem(WRONG_META_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') wrongMeta = parsed;
      }
    } catch (e) {}
  }
  function saveWrongMeta() {
    try { localStorage.setItem(WRONG_META_KEY, JSON.stringify(wrongMeta)); } catch (e) {}
    updateWrongStatsBar();
  }
  function getWrongEntry(qid) {
    if (!wrongMeta[qid]) wrongMeta[qid] = { tags: [], text: '', mastery: 'unmastered' };
    if (!Array.isArray(wrongMeta[qid].tags)) wrongMeta[qid].tags = [];
    if (!wrongMeta[qid].mastery) wrongMeta[qid].mastery = 'unmastered';
    return wrongMeta[qid];
  }
  loadWrongMeta();

  /* 4. IndexedDB persistence with automatic fallback */
  var idb = null;
  var idbFailed = false;
  var layerCache = {};
  var saveTimers = {};

  function layerKey(qid, kind) { return WORKBOOK_KEY + '::' + qid + '::' + kind; }

  function openInkDB(cb) {
    if (idb) { cb(idb); return; }
    if (idbFailed || !window.indexedDB) { idbFailed = true; cb(null); return; }
    try {
      var req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function (ev) {
        var db = ev.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = function (ev) { idb = ev.target.result; cb(idb); };
      req.onerror = function () { idbFailed = true; cb(null); };
    } catch (e) { idbFailed = true; cb(null); }
  }

  function persistLayer(key, data) {
    layerCache[key] = data;
    clearTimeout(saveTimers[key]);
    saveTimers[key] = setTimeout(function () {
      openInkDB(function (db) {
        if (!db) return;
        try {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          var store = tx.objectStore(IDB_STORE);
          if ((!data.strokes || !data.strokes.length) && !data.height) store.delete(key);
          else store.put(data, key);
        } catch (e) {}
      });
    }, 150);
  }

  function loadAllWorkbookLayers(cb) {
    openInkDB(function (db) {
      if (!db) { cb(); return; }
      try {
        var tx = db.transaction(IDB_STORE, 'readonly');
        var store = tx.objectStore(IDB_STORE);
        var prefix = WORKBOOK_KEY + '::';
        var req = store.openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
        req.onsuccess = function (ev) {
          var cursor = ev.target.result;
          if (cursor) { layerCache[cursor.key] = cursor.value; cursor.continue(); }
          else cb();
        };
        req.onerror = function () { cb(); };
      } catch (e) { cb(); }
    });
  }

  /* 5. Geometry Helpers: Circle-Segment Clipping, Hold-to-Snap Shapes, Lasso Point-in-Poly */
  function dist(ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); }

  function pointSegDistSq(px, py, ax, ay, bx, by) {
    var sx = bx - ax, sy = by - ay;
    var lenSq = sx * sx + sy * sy;
    if (lenSq < 0.0001) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
    var t = Math.max(0, Math.min(1, ((px - ax) * sx + (py - ay) * sy) / lenSq));
    var dx = ax + t * sx - px, dy = ay + t * sy - py;
    return dx * dx + dy * dy;
  }

  function snapAngleEndpoint(x0, y0, x1, y1) {
    var dx = x1 - x0, dy = y1 - y0;
    var len = Math.hypot(dx, dy);
    if (len < 6) return { x: x1, y: y1 };
    var deg = Math.atan2(dy, dx) * 180 / Math.PI;
    var targets = [0, 45, 90, 135, 180, -180, -135, -90, -45];
    for (var i = 0; i < targets.length; i++) {
      if (Math.abs(deg - targets[i]) <= 7.5) {
        var rad = targets[i] * Math.PI / 180;
        return { x: x0 + Math.cos(rad) * len, y: y0 + Math.sin(rad) * len };
      }
    }
    return { x: x1, y: y1 };
  }

  function buildArrowPoints(x0, y0, x1, y1) {
    var ang = Math.atan2(y1 - y0, x1 - x0);
    var head = Math.max(10, Math.min(18, dist(x0, y0, x1, y1) * 0.22));
    var a1 = ang - Math.PI * 0.82;
    var a2 = ang + Math.PI * 0.82;
    return [
      { x: x0, y: y0, p: 0.55 },
      { x: x1, y: y1, p: 0.55 },
      { x: x1 + Math.cos(a1) * head, y: y1 + Math.sin(a1) * head, p: 0.55 },
      { x: x1, y: y1, p: 0.55 },
      { x: x1 + Math.cos(a2) * head, y: y1 + Math.sin(a2) * head, p: 0.55 }
    ];
  }

  function buildRectPoints(x0, y0, x1, y1) {
    return [
      { x: x0, y: y0, p: 0.55 },
      { x: x1, y: y0, p: 0.55 },
      { x: x1, y: y1, p: 0.55 },
      { x: x0, y: y1, p: 0.55 },
      { x: x0, y: y0, p: 0.55 }
    ];
  }

  function buildEllipsePoints(cx, cy, rx, ry, steps) {
    var out = [];
    var n = steps || 40;
    for (var i = 0; i <= n; i++) {
      var th = (i / n) * Math.PI * 2;
      out.push({ x: cx + Math.cos(th) * rx, y: cy + Math.sin(th) * ry, p: 0.55 });
    }
    return out;
  }

  function rdpSimplify(pts, eps) {
    if (pts.length <= 2) return pts.slice();
    var maxD = 0, idx = 0;
    var a = pts[0], b = pts[pts.length - 1];
    for (var i = 1; i < pts.length - 1; i++) {
      var d = Math.sqrt(pointSegDistSq(pts[i].x, pts[i].y, a.x, a.y, b.x, b.y));
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > eps) {
      var left = rdpSimplify(pts.slice(0, idx + 1), eps);
      var right = rdpSimplify(pts.slice(idx), eps);
      return left.slice(0, left.length - 1).concat(right);
    }
    return [a, b];
  }

  function recognizeSmartShape(rawPts) {
    if (!rawPts || rawPts.length < 4) return null;
    /* Filter out stylus micro-jitter (< 4px consecutive steps) so hold tremor never inflates pathLen */
    var pts = [rawPts[0]];
    for (var fi = 1; fi < rawPts.length; fi++) {
      var prevF = pts[pts.length - 1];
      if (dist(prevF.x, prevF.y, rawPts[fi].x, rawPts[fi].y) >= 4.0) pts.push(rawPts[fi]);
    }
    if (pts.length < 3) pts = rawPts;

    var pathLen = 0;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var pt = pts[i];
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
      if (i > 0) pathLen += dist(pts[i - 1].x, pts[i - 1].y, pt.x, pt.y);
    }
    var bw = maxX - minX, bh = maxY - minY;
    var diag = Math.hypot(bw, bh);
    if (pathLen < 24 || diag < 18) return null;

    var start = pts[0], end = pts[pts.length - 1];
    var chord = dist(start.x, start.y, end.x, end.y);

    /* 1. Straight Line (forgiving wobble + magnetic 0/45/90 deg snap) */
    if (chord > 20 && pathLen / chord < 1.32) {
      var maxDev = 0;
      for (var li = 1; li < pts.length - 1; li++) {
        var d = Math.sqrt(pointSegDistSq(pts[li].x, pts[li].y, start.x, start.y, end.x, end.y));
        if (d > maxDev) maxDev = d;
      }
      if (maxDev / chord < 0.17) {
        var snappedEnd = snapAngleEndpoint(start.x, start.y, end.x, end.y);
        return {
          kind: 'line',
          label: '直线',
          pts: [{ x: start.x, y: start.y, p: 0.55 }, { x: snappedEnd.x, y: snappedEnd.y, p: 0.55 }]
        };
      }
    }

    /* 2. Closed Shapes: Triangle / Rectangle / Circle / Ellipse */
    var closeThresh = Math.max(36, diag * 0.36);
    if (chord < closeThresh && bw > 16 && bh > 16) {
      var cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5;
      var rx = bw * 0.5, ry = bh * 0.5;

      /* Radial error for Circle / Ellipse */
      var radErrSum = 0;
      for (var ci = 0; ci < pts.length; ci++) {
        var nx = (pts[ci].x - cx) / Math.max(1, rx);
        var ny = (pts[ci].y - cy) / Math.max(1, ry);
        radErrSum += Math.abs(Math.hypot(nx, ny) - 1);
      }
      var meanRadErr = radErrSum / pts.length;

      /* Edge distance for axis-aligned Rectangle */
      var edgeErrSum = 0;
      for (var ri = 0; ri < pts.length; ri++) {
        var rp = pts[ri];
        edgeErrSum += Math.min(
          Math.abs(rp.x - minX), Math.abs(rp.x - maxX),
          Math.abs(rp.y - minY), Math.abs(rp.y - maxY)
        );
      }
      var meanEdgeErr = edgeErrSum / pts.length / Math.max(1, Math.min(bw, bh));

      /* Polyline vertex count via Douglas-Peucker for Triangle vs Rectangle */
      var simp = rdpSimplify(pts, Math.max(8, diag * 0.085));
      if (simp.length >= 2 && dist(simp[0].x, simp[0].y, simp[simp.length - 1].x, simp[simp.length - 1].y) < closeThresh) {
        simp[simp.length - 1] = simp[0];
      }

      if (simp.length === 4 && meanRadErr > 0.14) {
        return {
          kind: 'triangle',
          label: '三角形',
          cx: cx, cy: cy,
          pts: simp.map(function (v) { return { x: v.x, y: v.y, p: 0.55 }; })
        };
      }
      if (meanEdgeErr < 0.165 && meanEdgeErr < meanRadErr * 0.95) {
        return { kind: 'rect', label: '矩形', pts: buildRectPoints(minX, minY, maxX, maxY) };
      }
      if (meanRadErr < 0.28) {
        var ratio = rx / ry;
        if (ratio > 0.78 && ratio < 1.28) {
          var r = (rx + ry) * 0.5;
          return { kind: 'circle', label: '正圆', cx: cx, cy: cy, pts: buildEllipsePoints(cx, cy, r, r, 48) };
        }
        return { kind: 'ellipse', label: '椭圆', cx: cx, cy: cy, pts: buildEllipsePoints(cx, cy, rx, ry, 48) };
      }
      if (simp.length === 5) {
        return { kind: 'rect', label: '矩形', pts: buildRectPoints(minX, minY, maxX, maxY) };
      }
    }

    /* 3. Open 90-degree L-corner circuit wire polyline */
    var openSimp = rdpSimplify(pts, Math.max(8, diag * 0.09));
    if (openSimp.length === 3 && chord > 24) {
      var a0 = openSimp[0], c0 = openSimp[1], b0 = openSimp[2];
      var leg1 = dist(a0.x, a0.y, c0.x, c0.y), leg2 = dist(c0.x, c0.y, b0.x, b0.y);
      if (leg1 > 18 && leg2 > 18) {
        var c1 = snapAngleEndpoint(a0.x, a0.y, c0.x, c0.y);
        var b1 = snapAngleEndpoint(c1.x, c1.y, b0.x, b0.y);
        return {
          kind: 'polyline',
          label: '折线',
          pts: [{ x: a0.x, y: a0.y, p: 0.55 }, { x: c1.x, y: c1.y, p: 0.55 }, { x: b1.x, y: b1.y, p: 0.55 }]
        };
      }
    }
    return null;
  }

  function pointInPoly(x, y, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i].x, yi = poly[i].y;
      var xj = poly[j].x, yj = poly[j].y;
      var intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-6) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /* Exact analytical circle-segment intersection clipping for precision partial eraser */
  function clipSegmentOutsideCircle(a, b, cx, cy, r) {
    var dx = b.x - a.x, dy = b.y - a.y;
    var fx = a.x - cx, fy = a.y - cy;
    var aa = dx * dx + dy * dy;
    var rSq = r * r;
    if (aa < 1e-6) {
      return (fx * fx + fy * fy <= rSq)
        ? { hit: true, leftEnd: null, rightStart: null }
        : { hit: false };
    }
    var bb = 2 * (fx * dx + fy * dy);
    var cc = fx * fx + fy * fy - rSq;
    var disc = bb * bb - 4 * aa * cc;
    if (disc <= 0) return { hit: false };
    var sq = Math.sqrt(disc);
    var t1 = (-bb - sq) / (2 * aa);
    var t2 = (-bb + sq) / (2 * aa);
    var e0 = Math.max(0, t1);
    var e1 = Math.min(1, t2);
    if (e1 <= e0 + 1e-4) return { hit: false };
    var leftEnd = e0 > 1e-3 ? {
      x: a.x + dx * e0,
      y: a.y + dy * e0,
      p: a.p + (b.p - a.p) * e0
    } : null;
    var rightStart = e1 < 1 - 1e-3 ? {
      x: a.x + dx * e1,
      y: a.y + dy * e1,
      p: a.p + (b.p - a.p) * e1
    } : null;
    return { hit: true, leftEnd: leftEnd, rightStart: rightStart };
  }

  function polyLength(pts) {
    var total = 0;
    for (var i = 1; i < pts.length; i++) total += dist(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
    return total;
  }

  /* 6. Surface Engine */
  var surfaces = {};
  var lastActiveSurface = null;
  var activeLassoSurface = null;
  var eraserRing = document.createElement('div');
  eraserRing.className = 'eraser-ring';
  document.body.appendChild(eraserRing);

  function getDpr() { return Math.min(window.devicePixelRatio || 1, 2.25); }

  function resolveStrokeColor(rawColor, kind) {
    if (prefs.dark && rawColor === '#1e293b') {
      if (kind === 'scratch' || kind === 'wrong') return '#ede9df';
      return '#f3efe6';
    }
    return rawColor;
  }

  var DEFAULT_WORLD_W = 860;
  var MIN_ZOOM = 0.5;
  var MAX_ZOOM = 2.5;

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function Surface(opts) {
    this.qid = opts.qid;
    this.kind = opts.kind;
    this.key = layerKey(opts.qid, opts.kind);
    this.host = opts.host;
    this.stage = opts.stage;
    this.card = opts.card;
    this.normalized = (opts.kind === 'overlay');
    this.canvas = null;
    this.ctx = null;
    this.liveCanvas = null;
    this.liveCtx = null;
    this.w = 0;
    this.h = 0;
    this.dpr = 1;
    this.strokes = [];
    this.undoStack = [];
    this.redoStack = [];
    this.customHeight = 0;

    /* Viewport camera (invariant world coords -> visible canvas window) */
    this.vx = 0;
    this.vy = 0;
    this.vz = 1;
    this.legacyRefW = 0;
    this.viewRaf = null;
    this.minH = opts.kind === 'wrong' ? 140 : 180;
    this.defaultH = opts.kind === 'wrong' ? 200 : 360;
    this.maxH = opts.kind === 'wrong' ? 1100 : 1600;

    /* Live interaction state */
    this.drawing = false;
    this.activePointerId = null;
    this.activePointerType = null;
    this.activeMode = null; /* pen | hl | eraser | lasso | lassoDrag | shape */
    this.currentStroke = null;
    this.rawPts = [];
    this.lastPt = null;
    this.lastMid = null;
    this.lastEraserPt = null;
    this.smoothP = 0.5;
    this.holdTimer = null;
    this.snappedShape = null;
    this.shapeOrigin = null;
    this.erasedItems = null;
    this.partialReplaced = null;
    this.lassoPoly = [];
    this.selectedIndices = [];
    this.selBox = null;
    this.dragOrigin = null;
    this.dragDelta = { x: 0, y: 0 };

    this.onChange = opts.onChange || function () {};
    this.onViewChange = opts.onViewChange || function () {};
    surfaces[this.key] = this;
  }

  Surface.prototype.hasStrokes = function () { return this.strokes.length > 0; };

  Surface.prototype.computeLegacyRefW = function () {
    if (this.normalized) return;
    var best = 0;
    for (var i = 0; i < this.strokes.length; i++) {
      var s = this.strokes[i];
      if (!s.v && s.rw && s.rw > best) best = s.rw;
    }
    if (best > 0) this.legacyRefW = best;
  };

  Surface.prototype.syncFromCache = function () {
    var cached = layerCache[this.key];
    if (cached && Array.isArray(cached.strokes)) {
      this.strokes = cached.strokes;
      this.computeLegacyRefW();
      if (cached.height && !this.normalized) {
        this.customHeight = clamp(Math.round(cached.height), this.minH, this.maxH);
        this.stage.style.height = this.customHeight + 'px';
      }
      this.stage.classList.toggle('has-strokes', this.strokes.length > 0);
      this.onChange();
      this.onViewChange();
    }
  };

  Surface.prototype.isInFocusModal = function () {
    return !!(focusState && focusState.ctrl &&
      (focusState.ctrl.sScratch === this || focusState.ctrl.sWrong === this));
  };

  Surface.prototype.applyTransform = function (ctx) {
    if (!ctx) return;
    if (this.normalized) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    } else {
      var s = this.dpr * this.vz;
      ctx.setTransform(s, 0, 0, s, -this.vx * s, -this.vy * s);
    }
  };

  Surface.prototype.clearCanvas = function (ctx, canvas) {
    if (!ctx || !canvas) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    this.applyTransform(ctx);
  };

  Surface.prototype.syncStageGrid = function () {
    if (this.normalized || !this.stage) return;
    var z = this.vz;
    var px = (-this.vx * z).toFixed(2) + 'px';
    var py = (-this.vy * z).toFixed(2) + 'px';
    if (this.kind === 'wrong') {
      var stepW = (28 * z).toFixed(2) + 'px';
      this.stage.style.backgroundSize = '100% ' + stepW;
      this.stage.style.backgroundPosition = '0px ' + py;
      return;
    }
    if (prefs.grid === 'blank') {
      this.stage.style.backgroundSize = '';
      this.stage.style.backgroundPosition = '';
    } else if (prefs.grid === 'ruled') {
      var stepR = (30 * z).toFixed(2) + 'px';
      this.stage.style.backgroundSize = '100% ' + stepR;
      this.stage.style.backgroundPosition = '0px ' + py;
    } else {
      var base = prefs.grid === 'square' ? 22 : 20;
      var step = (base * z).toFixed(2) + 'px';
      this.stage.style.backgroundSize = step + ' ' + step;
      this.stage.style.backgroundPosition = px + ' ' + py;
    }
  };

  Surface.prototype.scheduleViewRedraw = function () {
    if (this.viewRaf) return;
    var self = this;
    this.viewRaf = requestAnimationFrame(function () {
      self.viewRaf = null;
      if (self.canvas) {
        self.applyTransform(self.ctx);
        if (self.liveCtx) self.applyTransform(self.liveCtx);
        self.redrawAll();
        if (self.selectedIndices.length && activeLassoSurface === self) showLassoBarFor(self);
      }
      self.onViewChange();
    });
  };

  Surface.prototype.setViewport = function (vx, vy, vz, immediate) {
    if (this.normalized) return;
    this.vz = clamp(Math.round(vz * 1000) / 1000, MIN_ZOOM, MAX_ZOOM);
    this.vx = Math.max(0, Math.round(vx * 10) / 10);
    this.vy = Math.max(0, Math.round(vy * 10) / 10);
    this.syncStageGrid();
    if (immediate) {
      if (this.viewRaf) { cancelAnimationFrame(this.viewRaf); this.viewRaf = null; }
      if (this.canvas) {
        this.applyTransform(this.ctx);
        if (this.liveCtx) this.applyTransform(this.liveCtx);
        this.redrawAll();
        if (this.selectedIndices.length && activeLassoSurface === this) showLassoBarFor(this);
      }
      this.onViewChange();
    } else {
      this.scheduleViewRedraw();
    }
  };

  Surface.prototype.zoomAround = function (targetZoom, screenX, screenY) {
    if (this.normalized) return;
    var sx = (typeof screenX === 'number') ? screenX : this.w * 0.5;
    var sy = (typeof screenY === 'number') ? screenY : this.h * 0.5;
    var nextZ = clamp(targetZoom, MIN_ZOOM, MAX_ZOOM);
    var wx = sx / this.vz + this.vx;
    var wy = sy / this.vz + this.vy;
    var nextVx = wx - sx / nextZ;
    var nextVy = wy - sy / nextZ;
    this.setViewport(nextVx, nextVy, nextZ, true);
  };

  Surface.prototype.resetViewport = function () {
    if (this.normalized) return;
    this.setViewport(0, 0, 1, true);
  };

  Surface.prototype.getStrokesBounds = function () {
    if (!this.strokes.length) return null;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < this.strokes.length; i++) {
      var s = this.strokes[i];
      if (!s || !s.p) continue;
      for (var j = 0; j < s.p.length; j++) {
        var pt = this.toCanvasPt(s.p[j], s);
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
    if (!isFinite(minX)) return null;
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  };

  Surface.prototype.hasOffscreenStrokes = function () {
    if (this.normalized || !this.w || !this.h) return false;
    var b = this.getStrokesBounds();
    if (!b) return false;
    var visR = this.vx + this.w / this.vz;
    var visB = this.vy + this.h / this.vz;
    return (b.minX < this.vx - 8 || b.minY < this.vy - 8 || b.maxX > visR + 8 || b.maxY > visB + 8);
  };

  Surface.prototype.fitStrokesInView = function () {
    if (this.normalized) return;
    this.mount();
    this.resizeIfNeeded();
    var b = this.getStrokesBounds();
    if (!b) { this.resetViewport(); return; }
    var pad = 28;
    var bw = Math.max(60, (b.maxX - b.minX) + pad * 2);
    var bh = Math.max(60, (b.maxY - b.minY) + pad * 2);
    var zx = this.w / bw;
    var zy = this.h / bh;
    var targetZ = clamp(Math.min(zx, zy, 1.15), MIN_ZOOM, MAX_ZOOM);
    var vx = Math.max(0, b.minX - pad);
    var vy = Math.max(0, b.minY - pad);
    this.setViewport(vx, vy, targetZ, true);
  };

  Surface.prototype.setStageHeight = function (px, persist) {
    if (this.normalized) return;
    var h = clamp(Math.round(px), this.minH, this.maxH);
    this.stage.style.height = h + 'px';
    this.customHeight = h;
    if (this.canvas) this.resizeIfNeeded(true);
    this.onViewChange();
    if (persist) this.commitSave();
  };

  Surface.prototype.fitHeightToStrokes = function () {
    if (this.normalized) return;
    var b = this.getStrokesBounds();
    if (!b) {
      this.setStageHeight(this.defaultH, true);
      this.resetViewport();
      showToast('已恢复默认画布高度（' + this.defaultH + 'px）');
      return;
    }
    var targetH = clamp(Math.ceil(b.maxY + 72), this.minH, this.maxH);
    this.setStageHeight(targetH, true);
    if (b.maxY + 40 <= targetH && b.maxX <= Math.max(this.w, 100)) {
      this.resetViewport();
    } else {
      this.fitStrokesInView();
    }
    showToast('已自动贴合笔记高度（' + targetH + 'px）');
  };

  Surface.prototype.advancePage = function (stepPx, silent) {
    if (this.normalized) return;
    this.mount();
    this.resizeIfNeeded();
    var delta = stepPx || (this.kind === 'wrong' ? 160 : 220);
    if (this.isInFocusModal()) {
      var shift = Math.round(Math.min(delta, Math.max(140, this.h * 0.42)) / this.vz);
      this.setViewport(this.vx, this.vy + shift, this.vz, true);
      if (!silent) showToast('📄 已下移续页（单指滑动可回看上方）');
      return;
    }
    var curH = this.stage.clientHeight || this.customHeight || this.defaultH;
    if (curH < this.maxH - 8) {
      var nextH = Math.min(this.maxH, Math.round(curH + delta));
      this.setStageHeight(nextH, true);
      if (!silent) showToast('📄 画布已扩高至 ' + nextH + 'px');
    } else {
      var shiftWorld = Math.round(delta / this.vz);
      this.setViewport(this.vx, this.vy + shiftWorld, this.vz, true);
      if (!silent) showToast('📄 已无缝下移视野继续书写（双指可拖回上方）');
    }
  };

  Surface.prototype.mount = function () {
    if (this.canvas) { this.resizeIfNeeded(); return; }
    var c = document.createElement('canvas');
    c.className = 'ink-canvas';
    this.host.appendChild(c);
    this.canvas = c;
    /* Standard alpha-safe 2D context: prevents Android/Chromium black hardware overlay */
    this.ctx = c.getContext('2d', { alpha: true }) || c.getContext('2d');
    var self = this;
    c.addEventListener('pointerdown', function (e) { self.startPointer(e); }, { passive: false });
    this.resizeIfNeeded(true);
  };

  Surface.prototype.unmount = function () {
    if (!this.canvas || this.drawing || this.selectedIndices.length) return;
    this.canvas.remove();
    this.canvas = null;
    this.ctx = null;
    this.removeLiveLayer();
    this.w = 0;
    this.h = 0;
  };

  Surface.prototype.ensureLiveLayer = function () {
    if (!this.canvas) return;
    if (!this.liveCanvas) {
      var lc = document.createElement('canvas');
      lc.className = 'ink-live-canvas';
      this.host.appendChild(lc);
      this.liveCanvas = lc;
      this.liveCtx = lc.getContext('2d', { alpha: true }) || lc.getContext('2d');
    }
    if (this.liveCanvas.width !== this.canvas.width || this.liveCanvas.height !== this.canvas.height) {
      this.liveCanvas.width = this.canvas.width;
      this.liveCanvas.height = this.canvas.height;
    }
    this.applyTransform(this.liveCtx);
  };

  Surface.prototype.removeLiveLayer = function () {
    if (this.liveCanvas) {
      this.liveCanvas.remove();
      this.liveCanvas = null;
      this.liveCtx = null;
    }
  };

  Surface.prototype.resizeIfNeeded = function (force) {
    if (!this.canvas) return;
    var nw = this.host.clientWidth || Math.round(this.host.getBoundingClientRect().width);
    var nh = this.host.clientHeight || Math.round(this.host.getBoundingClientRect().height);
    if (nw < 10 || nh < 10) return;
    var dpr = getDpr();
    if (!force && Math.abs(nw - this.w) <= 1 && Math.abs(nh - this.h) <= 1 && dpr === this.dpr) return;
    this.w = nw;
    this.h = nh;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(nw * dpr));
    this.canvas.height = Math.max(1, Math.round(nh * dpr));
    this.applyTransform(this.ctx);
    this.syncStageGrid();
    if (this.liveCanvas) this.ensureLiveLayer();
    this.redrawAll();
    this.onViewChange();
  };

  Surface.prototype.toCanvasPt = function (pt, stroke) {
    if (this.normalized) return { x: pt[0] * this.w, y: pt[1] * this.h, p: pt[2] };
    if (stroke && stroke.v === 2) return { x: pt[0], y: pt[1], p: pt[2] };
    var refW = this.legacyRefW || DEFAULT_WORLD_W;
    var scale = (stroke && stroke.rw && Math.abs(refW / stroke.rw - 1) >= 0.02) ? (refW / stroke.rw) : 1;
    return { x: pt[0] * scale, y: pt[1] * scale, p: pt[2] };
  };

  Surface.prototype.fromClientXY = function (clientX, clientY, pressure) {
    var rect = this.canvas.getBoundingClientRect();
    var sx = (clientX - rect.left) * (this.w / Math.max(1, rect.width));
    var sy = (clientY - rect.top) * (this.h / Math.max(1, rect.height));
    var x = this.normalized ? sx : (sx / this.vz + this.vx);
    var y = this.normalized ? sy : (sy / this.vz + this.vy);
    var p = (typeof pressure === 'number' && pressure > 0 && pressure <= 1) ? pressure : 0.5;
    return { x: x, y: y, p: p };
  };

  Surface.prototype.encodePoint = function (x, y, p) {
    if (this.normalized) {
      return [
        Math.round((x / Math.max(1, this.w)) * 10000) / 10000,
        Math.round((y / Math.max(1, this.h)) * 10000) / 10000,
        Math.round(p * 100) / 100
      ];
    }
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(p * 100) / 100];
  };

  Surface.prototype.drawStroke = function (ctx, s, offsetX, offsetY) {
    var pts = s.p;
    if (!pts || !pts.length) return;
    var ox = offsetX || 0, oy = offsetY || 0;
    var color = resolveStrokeColor(s.c, this.kind);
    var decoded = new Array(pts.length);
    for (var i = 0; i < pts.length; i++) {
      var pt = this.toCanvasPt(pts[i], s);
      decoded[i] = { x: pt.x + ox, y: pt.y + oy, p: pt.p };
    }

    if (s.t === 'hl') {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = color;
      ctx.globalAlpha = prefs.dark ? 0.34 : 0.3;
      if (!prefs.dark) ctx.globalCompositeOperation = 'multiply';
      ctx.lineWidth = s.w * 3.6;
      ctx.beginPath();
      ctx.moveTo(decoded[0].x, decoded[0].y);
      if (decoded.length === 1) ctx.lineTo(decoded[0].x + 0.1, decoded[0].y + 0.1);
      else if (decoded.length === 2 || s.geom) {
        for (var hi = 1; hi < decoded.length; hi++) ctx.lineTo(decoded[hi].x, decoded[hi].y);
      } else {
        for (var hj = 1; hj < decoded.length; hj++) {
          ctx.quadraticCurveTo(decoded[hj - 1].x, decoded[hj - 1].y, (decoded[hj - 1].x + decoded[hj].x) * 0.5, (decoded[hj - 1].y + decoded[hj].y) * 0.5);
        }
        ctx.lineTo(decoded[decoded.length - 1].x, decoded[decoded.length - 1].y);
      }
      ctx.stroke();
      ctx.restore();
      return;
    }

    /* Geometric / dashed / snapped crisp primitives */
    if (s.geom || s.dashed) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.2, s.w);
      if (s.dashed) ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(decoded[0].x, decoded[0].y);
      for (var gi = 1; gi < decoded.length; gi++) ctx.lineTo(decoded[gi].x, decoded[gi].y);
      ctx.stroke();
      ctx.restore();
      return;
    }

    /* Smooth ballpoint rendering (universal pen engine, including legacy fountain strokes) */
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.0, s.w);
    ctx.beginPath();
    ctx.moveTo(decoded[0].x, decoded[0].y);
    if (decoded.length === 1) ctx.lineTo(decoded[0].x + 0.1, decoded[0].y + 0.1);
    else {
      for (var bi = 1; bi < decoded.length; bi++) {
        ctx.quadraticCurveTo(decoded[bi - 1].x, decoded[bi - 1].y, (decoded[bi - 1].x + decoded[bi].x) * 0.5, (decoded[bi - 1].y + decoded[bi].y) * 0.5);
      }
      ctx.lineTo(decoded[decoded.length - 1].x, decoded[decoded.length - 1].y);
    }
    ctx.stroke();
    ctx.restore();
  };

  Surface.prototype.redrawAll = function () {
    if (!this.ctx || !this.canvas || !this.w || !this.h) return;
    this.clearCanvas(this.ctx, this.canvas);
    var skipSet = (this.activeMode === 'lassoDrag' && this.selectedIndices.length) ? this.selectedIndices : null;
    for (var i = 0; i < this.strokes.length; i++) {
      if (skipSet && skipSet.indexOf(i) !== -1) continue;
      this.drawStroke(this.ctx, this.strokes[i]);
    }
    if (this.selectedIndices.length && this.activeMode !== 'lassoDrag') {
      this.renderSelectionBox();
    }
  };

  Surface.prototype.computeSelectionBox = function () {
    if (!this.selectedIndices.length) { this.selBox = null; return null; }
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < this.selectedIndices.length; i++) {
      var s = this.strokes[this.selectedIndices[i]];
      if (!s) continue;
      for (var j = 0; j < s.p.length; j++) {
        var pt = this.toCanvasPt(s.p[j], s);
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
    if (!isFinite(minX)) { this.selBox = null; return null; }
    this.selBox = { x: minX - 8, y: minY - 8, w: (maxX - minX) + 16, h: (maxY - minY) + 16 };
    return this.selBox;
  };

  Surface.prototype.renderSelectionBox = function (dx, dy) {
    this.ensureLiveLayer();
    this.clearCanvas(this.liveCtx, this.liveCanvas);
    var box = this.computeSelectionBox();
    if (!box) return;
    var ox = dx || 0, oy = dy || 0;
    if (ox || oy) {
      for (var i = 0; i < this.selectedIndices.length; i++) {
        this.drawStroke(this.liveCtx, this.strokes[this.selectedIndices[i]], ox, oy);
      }
    }
    var invZ = 1 / Math.max(0.5, this.vz);
    this.liveCtx.save();
    this.liveCtx.strokeStyle = '#145349';
    this.liveCtx.fillStyle = 'rgba(20, 83, 73, 0.06)';
    this.liveCtx.lineWidth = 1.6 * invZ;
    this.liveCtx.setLineDash([6 * invZ, 4 * invZ]);
    this.liveCtx.fillRect(box.x + ox, box.y + oy, box.w, box.h);
    this.liveCtx.strokeRect(box.x + ox, box.y + oy, box.w, box.h);
    this.liveCtx.restore();
  };

  Surface.prototype.clearSelection = function () {
    this.selectedIndices = [];
    this.selBox = null;
    if (activeLassoSurface === this) {
      activeLassoSurface = null;
      hideLassoBar();
    }
    this.removeLiveLayer();
  };

  Surface.prototype.shouldAcceptPointer = function (e) {
    if (e.pointerType === 'pen') return true;
    if (e.pointerType === 'mouse' && e.button === 0) {
      if (this.kind === 'overlay') return !prefs.penOnly;
      return true;
    }
    if (e.pointerType === 'touch') return !prefs.penOnly;
    return false;
  };

  Surface.prototype.commitSave = function () {
    this.stage.classList.toggle('has-strokes', this.strokes.length > 0);
    persistLayer(this.key, {
      strokes: this.strokes,
      height: this.customHeight || 0,
      updatedAt: Date.now()
    });
    this.onChange();
    this.onViewChange();
  };

  Surface.prototype.pushUndo = function (cmd) {
    this.undoStack.push(cmd);
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack = [];
  };

  Surface.prototype.undo = function () {
    this.clearSelection();
    if (!this.undoStack.length) {
      if (!this.strokes.length) return false;
      var popped = this.strokes.pop();
      this.redoStack.push({ op: 'snapshot', before: this.strokes.concat([popped]), after: this.strokes.slice() });
      this.redrawAll();
      this.commitSave();
      return true;
    }
    var cmd = this.undoStack.pop();
    this.redoStack.push(cmd);
    if (cmd.op === 'snapshot') {
      this.strokes = cmd.before.map(cloneStroke);
    } else if (cmd.op === 'add') {
      var idx = this.strokes.lastIndexOf(cmd.stroke);
      if (idx !== -1) this.strokes.splice(idx, 1);
    }
    this.redrawAll();
    this.commitSave();
    return true;
  };

  Surface.prototype.redo = function () {
    this.clearSelection();
    if (!this.redoStack.length) return false;
    var cmd = this.redoStack.pop();
    this.undoStack.push(cmd);
    if (cmd.op === 'snapshot') {
      this.strokes = cmd.after.map(cloneStroke);
    } else if (cmd.op === 'add') {
      this.strokes.push(cmd.stroke);
    }
    this.redrawAll();
    this.commitSave();
    return true;
  };

  Surface.prototype.clear = function () {
    if (!this.strokes.length) return;
    this.clearSelection();
    var before = this.strokes.map(cloneStroke);
    this.strokes = [];
    this.pushUndo({ op: 'snapshot', before: before, after: [] });
    this.redrawAll();
    this.commitSave();
  };

  function cloneStroke(s) {
    var out = {
      t: s.t, e: s.e, c: s.c, w: s.w, rw: s.rw,
      geom: !!s.geom, dashed: !!s.dashed,
      p: s.p.map(function (pt) { return pt.slice(); })
    };
    if (s.v) out.v = s.v;
    return out;
  }

  Surface.prototype.eraseSegment = function (p0, p1) {
    if (!p0) { this.eraseAt(p1.x, p1.y); return; }
    var d = dist(p0.x, p0.y, p1.x, p1.y);
    var step = Math.max(2, ((prefs.eraser.mode === 'partial' ? 12 : 15) / this.vz) * 0.45);
    if (d <= step) { this.eraseAt(p1.x, p1.y); return; }
    var n = Math.min(24, Math.ceil(d / step));
    for (var i = 1; i <= n; i++) {
      var t = i / n;
      this.eraseAt(p0.x + (p1.x - p0.x) * t, p0.y + (p1.y - p0.y) * t);
    }
  };

  Surface.prototype.eraseAt = function (x, y) {
    var rad = (prefs.eraser.mode === 'partial' ? 12 : 15) / Math.max(0.5, this.vz);
    var radSq = rad * rad;
    var changed = false;

    if (prefs.eraser.mode === 'stroke') {
      for (var i = this.strokes.length - 1; i >= 0; i--) {
        var s = this.strokes[i];
        if (prefs.eraser.hlOnly && s.t !== 'hl') continue;
        var hit = false;
        for (var j = 0; j < s.p.length; j++) {
          var pt = this.toCanvasPt(s.p[j], s);
          if ((pt.x - x) * (pt.x - x) + (pt.y - y) * (pt.y - y) <= radSq) { hit = true; break; }
          if (j > 0) {
            var pr = this.toCanvasPt(s.p[j - 1], s);
            if (pointSegDistSq(x, y, pr.x, pr.y, pt.x, pt.y) <= radSq) { hit = true; break; }
          }
        }
        if (hit) {
          this.strokes.splice(i, 1);
          changed = true;
        }
      }
    } else {
      /* True analytical circle-segment intersection clipping (splits lines, shapes, highlighters & freehand cleanly) */
      var self = this;
      var nextList = [];
      for (var k = 0; k < this.strokes.length; k++) {
        var st = this.strokes[k];
        if (prefs.eraser.hlOnly && st.t !== 'hl') { nextList.push(st); continue; }
        var decoded = new Array(st.p.length);
        for (var di = 0; di < st.p.length; di++) decoded[di] = this.toCanvasPt(st.p[di], st);

        if (decoded.length === 1) {
          var d0 = decoded[0];
          if ((d0.x - x) * (d0.x - x) + (d0.y - y) * (d0.y - y) <= radSq) changed = true;
          else nextList.push(st);
          continue;
        }

        var curSeg = [];
        var wasCut = false;
        var flushSeg = function () {
          if (curSeg.length >= 2 && polyLength(curSeg) > 1.0) {
            var piece = cloneStroke(st);
            if (!self.normalized) piece.v = 2;
            piece.rw = self.normalized ? self.w : DEFAULT_WORLD_W;
            piece.p = curSeg.map(function (cp) { return self.encodePoint(cp.x, cp.y, cp.p); });
            nextList.push(piece);
          }
          curSeg = [];
        };

        for (var m = 0; m < decoded.length - 1; m++) {
          var a = decoded[m], b = decoded[m + 1];
          var res = clipSegmentOutsideCircle(a, b, x, y, rad);
          if (!res.hit) {
            if (!curSeg.length) curSeg.push(a);
            curSeg.push(b);
          } else {
            wasCut = true;
            if (res.leftEnd) {
              if (!curSeg.length) curSeg.push(a);
              curSeg.push(res.leftEnd);
            }
            flushSeg();
            if (res.rightStart) curSeg = [res.rightStart, b];
          }
        }
        if (!wasCut) nextList.push(st);
        else {
          changed = true;
          flushSeg();
        }
      }
      if (changed) this.strokes = nextList;
    }

    if (changed) {
      this.erasedChanged = true;
      this.redrawAll();
    }
  };

  Surface.prototype.insertEngineeringStamp = function (stampKind) {
    this.mount();
    this.resizeIfNeeded();
    var before = this.strokes.map(cloneStroke);
    var cx = this.normalized ? (this.w * 0.5) : (this.vx + (this.w * 0.5) / this.vz);
    var cy = this.normalized ? Math.min(this.h * 0.5, 160) : (this.vy + (this.h * 0.5) / this.vz);
    var col = currentSlot().color;
    var w = 2.0;
    var self = this;

    function addLine(pts, dashed) {
      var st = {
        t: 'pen', e: 'ballpoint', c: col, w: w, rw: self.normalized ? self.w : DEFAULT_WORLD_W,
        geom: true, dashed: !!dashed,
        p: pts.map(function (pt) { return self.encodePoint(pt.x, pt.y, 0.55); })
      };
      if (!self.normalized) st.v = 2;
      self.strokes.push(st);
    }

    if (stampKind === 'axes') {
      addLine(buildArrowPoints(cx - 110, cy + 40, cx + 115, cy + 40));
      addLine(buildArrowPoints(cx - 80, cy + 70, cx - 80, cy - 85));
      showToast('📈 已插入直角坐标系');
    } else if (stampKind === 'bode') {
      addLine(buildArrowPoints(cx - 130, cy - 10, cx + 135, cy - 10));
      addLine(buildArrowPoints(cx - 110, cy + 75, cx - 110, cy - 85));
      [-55, 0, 55, 105].forEach(function (dx) {
        addLine([{ x: cx + dx, y: cy - 65 }, { x: cx + dx, y: cy + 65 }], true);
      });
      showToast('📊 已插入波特图对数网格框');
    } else if (stampKind === 'opamp') {
      addLine([{ x: cx - 45, y: cy - 45 }, { x: cx + 48, y: cy }, { x: cx - 45, y: cy + 45 }, { x: cx - 45, y: cy - 45 }]);
      addLine([{ x: cx - 85, y: cy - 20 }, { x: cx - 45, y: cy - 20 }]);
      addLine([{ x: cx - 85, y: cy + 20 }, { x: cx - 45, y: cy + 20 }]);
      addLine([{ x: cx + 48, y: cy }, { x: cx + 92, y: cy }]);
      /* '-' and '+' symbols */
      addLine([{ x: cx - 36, y: cy - 20 }, { x: cx - 24, y: cy - 20 }]);
      addLine([{ x: cx - 36, y: cy + 20 }, { x: cx - 24, y: cy + 20 }]);
      addLine([{ x: cx - 30, y: cy + 14 }, { x: cx - 30, y: cy + 26 }]);
      showToast('🔺 已插入标准集成运放符号');
    } else if (stampKind === 'gnd') {
      addLine([{ x: cx, y: cy - 55 }, { x: cx, y: cy + 12 }]);
      addLine([{ x: cx - 22, y: cy + 12 }, { x: cx + 22, y: cy + 12 }]);
      addLine([{ x: cx - 14, y: cy + 20 }, { x: cx + 14, y: cy + 20 }]);
      addLine([{ x: cx - 6, y: cy + 28 }, { x: cx + 6, y: cy + 28 }]);
      addLine([{ x: cx - 12, y: cy - 55 }, { x: cx + 12, y: cy - 55 }]);
      showToast('⚡ 已插入电源与接地参考符号');
    }
    this.pushUndo({ op: 'snapshot', before: before, after: this.strokes.map(cloneStroke) });
    this.redrawAll();
    this.commitSave();
  };

  Surface.prototype.startPointer = function (e) {
    if (this.drawing) return;
    if (!this.shouldAcceptPointer(e)) return;
    closePopover();
    this.mount();
    this.resizeIfNeeded();
    if (!this.canvas || !this.ctx) return;

    e.preventDefault();
    e.stopPropagation();
    this.drawing = true;
    this.activePointerId = e.pointerId;
    this.activePointerType = e.pointerType;
    lastActiveSurface = this;
    try { this.canvas.setPointerCapture(e.pointerId); } catch (err) {}

    var pt = this.fromClientXY(e.clientX, e.clientY, e.pointerType === 'pen' ? e.pressure : 0.5);
    var hwEraser = (e.button === 5 || e.buttons === 32);
    var mode = hwEraser ? 'eraser' : prefs.tool;

    /* Check if starting a drag inside existing lasso selection */
    if (this.selectedIndices.length && this.selBox) {
      var b = this.selBox;
      if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) {
        this.activeMode = 'lassoDrag';
        this.dragOrigin = pt;
        this.dragDelta = { x: 0, y: 0 };
        hideLassoBar();
        this.redrawAll();
        this.renderSelectionBox(0, 0);
        return;
      } else {
        this.clearSelection();
      }
    }

    this.activeMode = mode;

    if (mode === 'eraser') {
      this.erasedBefore = this.strokes.map(cloneStroke);
      this.erasedChanged = false;
      this.lastEraserPt = pt;
      eraserRing.style.display = 'block';
      eraserRing.style.left = e.clientX + 'px';
      eraserRing.style.top = e.clientY + 'px';
      this.eraseAt(pt.x, pt.y);
      return;
    }

    if (mode === 'lasso') {
      this.lassoPoly = [pt];
      this.ensureLiveLayer();
      this.clearCanvas(this.liveCtx, this.liveCanvas);
      return;
    }

    if (mode === 'shape') {
      this.shapeOrigin = pt;
      this.ensureLiveLayer();
      this.clearCanvas(this.liveCtx, this.liveCanvas);
      return;
    }

    /* Pen or Highlighter */
    this.snappedShape = null;
    this.rawPts = [pt];
    this.lastPt = pt;
    this.lastMid = { x: pt.x, y: pt.y };
    this.holdAnchor = { x: pt.x, y: pt.y };
    this.smoothP = pt.p;
    clearTimeout(this.holdTimer);
    this.holdTimer = null;

    var slot = currentSlot();
    var isHl = (mode === 'hl');
    var stroke = {
      t: isHl ? 'hl' : 'pen',
      e: isHl ? 'hl' : 'ballpoint',
      c: isHl ? prefs.hl.color : slot.color,
      w: isHl ? prefs.hl.width : slot.width,
      rw: this.normalized ? this.w : DEFAULT_WORLD_W,
      p: [this.encodePoint(pt.x, pt.y, pt.p)]
    };
    if (!this.normalized) stroke.v = 2;
    this.currentStroke = stroke;

    if (isHl) {
      this.ensureLiveLayer();
      this.clearCanvas(this.liveCtx, this.liveCanvas);
      this.drawStroke(this.liveCtx, stroke);
    } else {
      var col = resolveStrokeColor(stroke.c, this.kind);
      this.ctx.save();
      this.ctx.fillStyle = col;
      this.ctx.beginPath();
      this.ctx.arc(pt.x, pt.y, Math.max(0.75, stroke.w * 0.5), 0, Math.PI * 2);
      this.ctx.fill();
      this.ctx.restore();
    }
    this.stage.classList.add('has-strokes');
  };

  Surface.prototype.scheduleHoldSnap = function () {
    var self = this;
    clearTimeout(this.holdTimer);
    this.holdTimer = null;
    if (!prefs.holdSnap || this.activeMode !== 'pen' || this.snappedShape) return;
    this.holdTimer = setTimeout(function () {
      self.holdTimer = null;
      if (!self.drawing || self.activeMode !== 'pen' || self.snappedShape) return;
      var snapped = recognizeSmartShape(self.rawPts);
      if (!snapped) return;
      self.snappedShape = snapped;
      self.currentStroke.geom = true;
      self.currentStroke.p = snapped.pts.map(function (pt) { return self.encodePoint(pt.x, pt.y, 0.55); });
      self.ensureLiveLayer();
      self.clearCanvas(self.liveCtx, self.liveCanvas);
      self.redrawAll();
      self.drawStroke(self.liveCtx, self.currentStroke);
      try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) {}
      showToast('✨ 一笔成形：已规整为' + snapped.label + '（拖动可微调）');
    }, 340);
  };

  Surface.prototype.movePointer = function (e) {
    if (!this.drawing || e.pointerId !== this.activePointerId) return;
    e.preventDefault();
    var samples = (e.getCoalescedEvents && e.getCoalescedEvents().length) ? e.getCoalescedEvents() : [e];
    var lastEv = samples[samples.length - 1];
    var lastPtNow = this.fromClientXY(lastEv.clientX, lastEv.clientY, lastEv.pointerType === 'pen' ? lastEv.pressure : 0.5);

    if (this.activeMode === 'eraser') {
      eraserRing.style.left = lastEv.clientX + 'px';
      eraserRing.style.top = lastEv.clientY + 'px';
      for (var ei = 0; ei < samples.length; ei++) {
        var ept = this.fromClientXY(samples[ei].clientX, samples[ei].clientY, 0.5);
        this.eraseSegment(this.lastEraserPt, ept);
        this.lastEraserPt = ept;
      }
      return;
    }

    if (this.activeMode === 'lassoDrag') {
      this.dragDelta = { x: lastPtNow.x - this.dragOrigin.x, y: lastPtNow.y - this.dragOrigin.y };
      this.renderSelectionBox(this.dragDelta.x, this.dragDelta.y);
      return;
    }

    if (this.activeMode === 'lasso') {
      var minLasso = 4 / Math.max(0.5, this.vz);
      for (var li = 0; li < samples.length; li++) {
        var lp = this.fromClientXY(samples[li].clientX, samples[li].clientY, 0.5);
        var prevL = this.lassoPoly[this.lassoPoly.length - 1];
        if (!prevL || dist(prevL.x, prevL.y, lp.x, lp.y) > minLasso) this.lassoPoly.push(lp);
      }
      var invZ = 1 / Math.max(0.5, this.vz);
      this.clearCanvas(this.liveCtx, this.liveCanvas);
      this.liveCtx.save();
      this.liveCtx.strokeStyle = '#145349';
      this.liveCtx.fillStyle = 'rgba(20, 83, 73, 0.08)';
      this.liveCtx.lineWidth = 1.6 * invZ;
      this.liveCtx.setLineDash([6 * invZ, 4 * invZ]);
      this.liveCtx.beginPath();
      this.liveCtx.moveTo(this.lassoPoly[0].x, this.lassoPoly[0].y);
      for (var lj = 1; lj < this.lassoPoly.length; lj++) this.liveCtx.lineTo(this.lassoPoly[lj].x, this.lassoPoly[lj].y);
      this.liveCtx.stroke();
      this.liveCtx.fill();
      this.liveCtx.restore();
      return;
    }

    if (this.activeMode === 'shape') {
      var o = this.shapeOrigin;
      var slot = currentSlot();
      var pts = null;
      var kind = prefs.shape.kind;
      if (kind === 'line' || kind === 'dashed') {
        var se = snapAngleEndpoint(o.x, o.y, lastPtNow.x, lastPtNow.y);
        pts = [{ x: o.x, y: o.y, p: 0.55 }, { x: se.x, y: se.y, p: 0.55 }];
      } else if (kind === 'arrow') {
        var ae = snapAngleEndpoint(o.x, o.y, lastPtNow.x, lastPtNow.y);
        pts = buildArrowPoints(o.x, o.y, ae.x, ae.y);
      } else if (kind === 'rect') {
        pts = buildRectPoints(o.x, o.y, lastPtNow.x, lastPtNow.y);
      } else if (kind === 'circle') {
        var cx = (o.x + lastPtNow.x) * 0.5, cy = (o.y + lastPtNow.y) * 0.5;
        var rx = Math.abs(lastPtNow.x - o.x) * 0.5, ry = Math.abs(lastPtNow.y - o.y) * 0.5;
        pts = buildEllipsePoints(cx, cy, Math.max(4, rx), Math.max(4, ry), 44);
      }
      this.currentStroke = {
        t: 'pen', e: 'ballpoint', c: slot.color, w: slot.width,
        rw: this.normalized ? this.w : DEFAULT_WORLD_W,
        geom: true, dashed: (kind === 'dashed'),
        p: pts.map(function (pt) { return this.encodePoint(pt.x, pt.y, 0.55); }, this)
      };
      if (!this.normalized) this.currentStroke.v = 2;
      this.clearCanvas(this.liveCtx, this.liveCanvas);
      this.drawStroke(this.liveCtx, this.currentStroke);
      return;
    }

    /* Pen / Highlighter live drawing */
    var s = this.currentStroke;
    if (!s) return;

    /* If already snapped via Hold-to-Snap, dragging live-aims the shape! */
    if (this.snappedShape) {
      if (this.snappedShape.kind === 'line') {
        var p0 = this.rawPts[0];
        var aimed = snapAngleEndpoint(p0.x, p0.y, lastPtNow.x, lastPtNow.y);
        s.p = [this.encodePoint(p0.x, p0.y, 0.55), this.encodePoint(aimed.x, aimed.y, 0.55)];
      } else if (this.snappedShape.kind === 'rect') {
        var r0 = this.rawPts[0];
        s.p = buildRectPoints(r0.x, r0.y, lastPtNow.x, lastPtNow.y).map(function (pt) { return this.encodePoint(pt.x, pt.y, 0.55); }, this);
      } else if (this.snappedShape.kind === 'circle') {
        var radC = Math.max(10, dist(this.snappedShape.cx, this.snappedShape.cy, lastPtNow.x, lastPtNow.y));
        s.p = buildEllipsePoints(this.snappedShape.cx, this.snappedShape.cy, radC, radC, 48).map(function (pt) { return this.encodePoint(pt.x, pt.y, 0.55); }, this);
      }
      this.clearCanvas(this.liveCtx, this.liveCanvas);
      this.drawStroke(this.liveCtx, s);
      return;
    }

    var col = resolveStrokeColor(s.c, this.kind);
    var minStep = 1.15 / Math.max(0.5, this.vz);
    var minStepSq = minStep * minStep;
    for (var i = 0; i < samples.length; i++) {
      var ev = samples[i];
      var rawP = ev.pointerType === 'pen' && ev.pressure > 0 ? ev.pressure : 0.5;
      var pt = this.fromClientXY(ev.clientX, ev.clientY, rawP);
      var dx = pt.x - this.lastPt.x, dy = pt.y - this.lastPt.y;
      var dSq = dx * dx + dy * dy;
      if (dSq < minStepSq) continue;

      this.smoothP = 0.65 * this.smoothP + 0.35 * pt.p;
      this.rawPts.push({ x: pt.x, y: pt.y, p: this.smoothP });
      s.p.push(this.encodePoint(pt.x, pt.y, this.smoothP));

      if (s.t === 'pen') {
        var mx = (this.lastPt.x + pt.x) * 0.5;
        var my = (this.lastPt.y + pt.y) * 0.5;
        this.ctx.save();
        this.ctx.lineCap = 'round';
        this.ctx.lineJoin = 'round';
        this.ctx.strokeStyle = col;
        this.ctx.lineWidth = Math.max(1.0, s.w);
        this.ctx.beginPath();
        this.ctx.moveTo(this.lastMid.x, this.lastMid.y);
        this.ctx.quadraticCurveTo(this.lastPt.x, this.lastPt.y, mx, my);
        this.ctx.stroke();
        this.ctx.restore();
        this.lastMid = { x: mx, y: my };
      }
      this.lastPt = pt;
    }

    if (s.t === 'hl' && this.liveCtx) {
      /* Straight-line highlighter auto-snap preview */
      var previewStroke = s;
      if (prefs.hl.straightLine && this.rawPts.length >= 3) {
        var hs = this.rawPts[0], he = this.rawPts[this.rawPts.length - 1];
        if (dist(hs.x, hs.y, he.x, he.y) > 22 / Math.max(0.5, this.vz)) {
          var snappedHe = snapAngleEndpoint(hs.x, hs.y, he.x, he.y);
          previewStroke = {
            t: 'hl', e: 'hl', c: s.c, w: s.w, rw: s.rw, geom: true, v: s.v,
            p: [this.encodePoint(hs.x, hs.y, 0.5), this.encodePoint(snappedHe.x, snappedHe.y, 0.5)]
          };
        }
      }
      this.clearCanvas(this.liveCtx, this.liveCanvas);
      this.drawStroke(this.liveCtx, previewStroke);
    }

    /* Jitter-immune Hold-to-Snap: only reset timer if pen moved > 8 screen px from hold anchor */
    if (this.activeMode === 'pen' && prefs.holdSnap && !this.snappedShape && this.rawPts.length >= 4) {
      var drift = dist(lastPtNow.x, lastPtNow.y, this.holdAnchor.x, this.holdAnchor.y);
      if (drift > 8 / Math.max(0.5, this.vz)) {
        this.holdAnchor = { x: lastPtNow.x, y: lastPtNow.y };
        this.scheduleHoldSnap();
      } else if (!this.holdTimer) {
        this.scheduleHoldSnap();
      }
    }
  };

  Surface.prototype.cancelActiveStroke = function () {
    if (!this.drawing) return;
    clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.drawing = false;
    this.activePointerId = null;
    this.activePointerType = null;
    this.activeMode = null;
    this.currentStroke = null;
    this.lastEraserPt = null;
    eraserRing.style.display = 'none';
    this.removeLiveLayer();
    this.redrawAll();
  };

  Surface.prototype.endPointer = function (e) {
    if (!this.drawing || (e && e.pointerId !== this.activePointerId)) return;
    clearTimeout(this.holdTimer);
    this.drawing = false;
    this.activePointerId = null;
    this.activePointerType = null;
    this.lastEraserPt = null;
    eraserRing.style.display = 'none';

    var mode = this.activeMode;
    this.activeMode = null;

    if (mode === 'eraser') {
      if (this.erasedChanged) {
        this.pushUndo({ op: 'snapshot', before: this.erasedBefore, after: this.strokes.map(cloneStroke) });
        this.commitSave();
      }
      this.erasedBefore = null;
      if (prefs.eraser.autoReturn && prefs.tool === 'eraser') {
        prefs.tool = prevDrawTool || 'pen';
        savePrefs();
        syncDockUI();
      }
      return;
    }

    if (mode === 'lassoDrag') {
      var dx = this.dragDelta.x, dy = this.dragDelta.y;
      if (Math.hypot(dx, dy) > 1.5) {
        var beforeM = this.strokes.map(cloneStroke);
        for (var mi = 0; mi < this.selectedIndices.length; mi++) {
          var st = this.strokes[this.selectedIndices[mi]];
          st.p = st.p.map(function (pt) {
            var c = this.toCanvasPt(pt, st);
            return this.encodePoint(c.x + dx, c.y + dy, c.p);
          }, this);
          if (!this.normalized) st.v = 2;
          st.rw = this.normalized ? this.w : DEFAULT_WORLD_W;
        }
        this.pushUndo({ op: 'snapshot', before: beforeM, after: this.strokes.map(cloneStroke) });
        this.commitSave();
      }
      this.redrawAll();
      showLassoBarFor(this);
      return;
    }

    if (mode === 'lasso') {
      this.clearCanvas(this.liveCtx, this.liveCanvas);
      if (this.lassoPoly.length >= 4) {
        var hits = [];
        for (var si = 0; si < this.strokes.length; si++) {
          var stL = this.strokes[si];
          var step = Math.max(1, Math.floor(stL.p.length / 10));
          for (var pj = 0; pj < stL.p.length; pj += step) {
            var ptL = this.toCanvasPt(stL.p[pj], stL);
            if (pointInPoly(ptL.x, ptL.y, this.lassoPoly)) { hits.push(si); break; }
          }
        }
        if (hits.length) {
          this.selectedIndices = hits;
          activeLassoSurface = this;
          this.renderSelectionBox();
          showLassoBarFor(this);
          return;
        }
      }
      this.clearSelection();
      return;
    }

    if (mode === 'shape') {
      this.removeLiveLayer();
      if (this.currentStroke && this.currentStroke.p.length >= 2) {
        var sh = this.currentStroke;
        this.currentStroke = null;
        this.strokes.push(sh);
        this.pushUndo({ op: 'add', stroke: sh });
        this.drawStroke(this.ctx, sh);
        this.commitSave();
      }
      return;
    }

    /* Commit Pen or Highlighter */
    var committed = this.currentStroke;
    this.currentStroke = null;
    if (!committed) { this.removeLiveLayer(); return; }

    /* Finalize Straight-Line Highlighter */
    if (mode === 'hl' && prefs.hl.straightLine && this.rawPts.length >= 3) {
      var hs = this.rawPts[0], he = this.rawPts[this.rawPts.length - 1];
      if (dist(hs.x, hs.y, he.x, he.y) > 22 / Math.max(0.5, this.vz)) {
        var snappedE = snapAngleEndpoint(hs.x, hs.y, he.x, he.y);
        committed.geom = true;
        committed.p = [this.encodePoint(hs.x, hs.y, 0.5), this.encodePoint(snappedE.x, snappedE.y, 0.5)];
      }
    }

    this.removeLiveLayer();
    this.strokes.push(committed);
    this.pushUndo({ op: 'add', stroke: committed });
    if (committed.t === 'hl' || committed.geom) {
      this.drawStroke(this.ctx, committed);
    } else if (this.lastPt && this.lastMid) {
      var colEnd = resolveStrokeColor(committed.c, this.kind);
      this.ctx.save();
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      this.ctx.strokeStyle = colEnd;
      this.ctx.lineWidth = Math.max(1.0, committed.w);
      this.ctx.beginPath();
      this.ctx.moveTo(this.lastMid.x, this.lastMid.y);
      this.ctx.lineTo(this.lastPt.x, this.lastPt.y);
      this.ctx.stroke();
      this.ctx.restore();
    }
    this.commitSave();
  };

  /* Global single-dispatch pointermove/up/cancel */
  window.addEventListener('pointermove', function (e) {
    if (lastActiveSurface && lastActiveSurface.drawing) lastActiveSurface.movePointer(e);
  }, { passive: false });
  window.addEventListener('pointerup', function (e) {
    if (lastActiveSurface && lastActiveSurface.drawing) lastActiveSurface.endPointer(e);
  });
  window.addEventListener('pointercancel', function (e) {
    if (lastActiveSurface && lastActiveSurface.drawing) lastActiveSurface.endPointer(e);
  });

  /* 7. Two-Finger Tap Undo & Three-Finger Tap Redo (GoodNotes / Procreate Gesture) */
  var touchGesture = { maxFingers: 0, startTime: 0, moved: false, startPts: [] };
  document.addEventListener('touchstart', function (e) {
    if (!prefs.fingerGestures) return;
    if (e.touches.length >= 2) {
      if (touchGesture.maxFingers < e.touches.length) touchGesture.maxFingers = e.touches.length;
      if (!touchGesture.startTime) {
        touchGesture.startTime = Date.now();
        touchGesture.moved = false;
        touchGesture.startPts = Array.prototype.map.call(e.touches, function (t) { return { x: t.clientX, y: t.clientY }; });
      }
    }
  }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    if (!touchGesture.startTime || touchGesture.moved) return;
    if (e.touches.length && touchGesture.startPts[0]) {
      if (dist(e.touches[0].clientX, e.touches[0].clientY, touchGesture.startPts[0].x, touchGesture.startPts[0].y) > 18) {
        touchGesture.moved = true;
      }
    }
  }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (e.touches.length === 0 && touchGesture.startTime) {
      var dt = Date.now() - touchGesture.startTime;
      var mf = touchGesture.maxFingers;
      var mv = touchGesture.moved;
      touchGesture.maxFingers = 0;
      touchGesture.startTime = 0;
      if (!mv && dt < 300 && lastActiveSurface) {
        if (mf === 2 && lastActiveSurface.undo()) showToast('↩ 双指轻点已撤销');
        else if (mf === 3 && lastActiveSurface.redo()) showToast('↪ 三指轻点已重做');
      }
    }
  }, { passive: true });

  /* 8. Lasso Action Bar */
  var lassoBar = document.createElement('div');
  lassoBar.className = 'lasso-bar';
  lassoBar.innerHTML =
    PEN_COLORS.slice(0, 5).map(function (c) {
      return '<button type="button" class="lasso-dot" data-recolor="' + c.color + '" title="改为' + c.label + '" style="background:' + c.color + '"></button>';
    }).join('') +
    '<button type="button" class="lasso-btn" data-lact="dup">📋 复制</button>' +
    '<button type="button" class="lasso-btn danger" data-lact="del">🗑 删除</button>' +
    '<button type="button" class="lasso-btn" data-lact="done">完成</button>';
  document.body.appendChild(lassoBar);

  function hideLassoBar() { lassoBar.classList.remove('open'); }
  function showLassoBarFor(surf) {
    if (!surf || !surf.selBox || !surf.canvas) { hideLassoBar(); return; }
    var rect = surf.canvas.getBoundingClientRect();
    var scaleX = rect.width / Math.max(1, surf.w);
    var scaleY = rect.height / Math.max(1, surf.h);
    var sx = surf.normalized ? surf.selBox.x : (surf.selBox.x - surf.vx) * surf.vz;
    var sy = surf.normalized ? surf.selBox.y : (surf.selBox.y - surf.vy) * surf.vz;
    var left = Math.max(10, Math.min(window.innerWidth - 260, rect.left + sx * scaleX));
    var top = Math.max(10, Math.min(window.innerHeight - 56, rect.top + sy * scaleY - 46));
    lassoBar.style.left = left + 'px';
    lassoBar.style.top = top + 'px';
    lassoBar.classList.add('open');
  }

  lassoBar.addEventListener('click', function (e) {
    var surf = activeLassoSurface;
    if (!surf) return;
    var btn = e.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-recolor')) {
      var col = btn.getAttribute('data-recolor');
      var beforeC = surf.strokes.map(cloneStroke);
      surf.selectedIndices.forEach(function (i) { if (surf.strokes[i]) surf.strokes[i].c = col; });
      surf.pushUndo({ op: 'snapshot', before: beforeC, after: surf.strokes.map(cloneStroke) });
      surf.redrawAll();
      surf.commitSave();
      showToast('🎨 已批量改色');
    } else if (btn.getAttribute('data-lact') === 'dup') {
      var beforeD = surf.strokes.map(cloneStroke);
      var newIds = [];
      surf.selectedIndices.forEach(function (i) {
        var copy = cloneStroke(surf.strokes[i]);
        copy.p = copy.p.map(function (pt) {
          var c = surf.toCanvasPt(pt, copy);
          return surf.encodePoint(c.x + 18, c.y + 18, c.p);
        });
        if (!surf.normalized) copy.v = 2;
        copy.rw = surf.normalized ? surf.w : DEFAULT_WORLD_W;
        newIds.push(surf.strokes.push(copy) - 1);
      });
      surf.selectedIndices = newIds;
      surf.pushUndo({ op: 'snapshot', before: beforeD, after: surf.strokes.map(cloneStroke) });
      surf.redrawAll();
      surf.commitSave();
      showLassoBarFor(surf);
      showToast('📋 已复制选中笔记（可直接拖动）');
    } else if (btn.getAttribute('data-lact') === 'del') {
      var beforeX = surf.strokes.map(cloneStroke);
      surf.selectedIndices.slice().sort(function (a, b) { return b - a; }).forEach(function (i) { surf.strokes.splice(i, 1); });
      surf.pushUndo({ op: 'snapshot', before: beforeX, after: surf.strokes.map(cloneStroke) });
      surf.clearSelection();
      surf.redrawAll();
      surf.commitSave();
      showToast('🗑 已删除选中笔记');
    } else if (btn.getAttribute('data-lact') === 'done') {
      surf.clearSelection();
    }
  });

  /* 9. Focus Zoom & Split Studio Modal (Zero-Copy DOM Reparenting + Free Draggable Splitter) */
  var focusModal = document.createElement('div');
  focusModal.className = 'focus-modal';
  focusModal.innerHTML =
    '<div class="focus-topbar">' +
      '<span class="focus-title" id="focus-title">专注精写工作台</span>' +
      '<div class="focus-controls">' +
        '<button type="button" class="ink-sub-btn" data-ftab="scratch">📝 草稿纸</button>' +
        '<button type="button" class="ink-sub-btn" data-ftab="wrong">🩺 错因板</button>' +
        '<button type="button" class="ink-sub-btn" data-fact="ans">👀 答案</button>' +
        '<button type="button" class="action-btn primary" data-fact="close">✕ 退出专注</button>' +
      '</div>' +
    '</div>' +
    '<div class="focus-split" id="focus-split">' +
      '<div class="focus-pane focus-pane-left">' +
        '<div class="focus-pane-head"><span>📖 题干与高清电路图（双指缩放 + 笔尖直批）</span><span id="focus-zoom-lbl">100%</span></div>' +
        '<div class="focus-scroll" id="focus-prompt-scroll">' +
          '<div class="focus-zoom-sizer" id="focus-prompt-sizer">' +
            '<div class="focus-zoom-wrap" id="focus-prompt-slot"></div>' +
          '</div>' +
          '<div id="focus-ans-slot" style="margin-top:12px"></div>' +
        '</div>' +
      '</div>' +
      '<div class="focus-splitter" id="focus-splitter" title="按住拖动调节分栏比例（双击恢复默认）"></div>' +
      '<div class="focus-pane focus-pane-right">' +
        '<div class="focus-pane-head"><span id="focus-right-title">📝 专注演算草稿区</span><div class="ink-sub-actions" id="focus-right-actions"><button type="button" class="ink-sub-btn" data-fgrid="1">切换底纹</button><button type="button" class="ink-sub-btn" data-fundo="1">↩ 撤销</button><button type="button" class="ink-sub-btn danger" data-fclear="1">🗑 清空</button></div></div>' +
        '<div class="focus-pad-host" id="focus-pad-slot"></div>' +
        '<div class="focus-vp-bar" id="focus-vp-bar">' +
          '<div class="ink-vp-group">' +
            '<button type="button" class="ink-vp-btn" data-fvp="fit" id="focus-vp-fit" title="缩放并定位以查看全部笔记">⊡ 全览</button>' +
          '</div>' +
          '<span class="focus-vp-tip">单指滑动漫游 · 双指捏合缩放</span>' +
          '<div class="ink-vp-group">' +
            '<button type="button" class="ink-vp-btn" data-fvp="up" title="画布视野上移">↑ 上移</button>' +
            '<button type="button" class="ink-vp-btn" data-fvp="down" title="画布视野下移续页">↓ 续页</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  document.body.appendChild(focusModal);

  var focusSplitEl = document.getElementById('focus-split');
  var focusSplitterEl = document.getElementById('focus-splitter');
  var focusPromptScrollEl = document.getElementById('focus-prompt-scroll');
  var focusPromptSizerEl = document.getElementById('focus-prompt-sizer');
  var focusPromptSlotEl = document.getElementById('focus-prompt-slot');

  var focusState = {
    ctrl: null,
    tab: 'scratch',
    zoom: 1,
    promptBaseW: 0,
    phPrompt: null,
    phScratch: null,
    phWrong: null,
    phAns: null
  };

  function isFocusPortrait() {
    return window.innerWidth <= 900 || window.innerHeight > window.innerWidth;
  }

  function applyFocusSplit() {
    focusSplitEl.style.setProperty('--split-ratio', prefs.focusSplitH + '%');
    focusSplitEl.style.setProperty('--split-ratio-v', prefs.focusSplitV + '%');
  }
  applyFocusSplit();

  function activeFocusPadSurface() {
    if (!focusState.ctrl) return null;
    return focusState.tab === 'scratch' ? focusState.ctrl.sScratch : focusState.ctrl.sWrong;
  }

  function syncFocusVpBar() {
    var surf = activeFocusPadSurface();
    if (!surf) return;
    var fitBtn = document.getElementById('focus-vp-fit');
    if (fitBtn) {
      fitBtn.classList.toggle('has-overflow', surf.hasOffscreenStrokes());
    }
  }

  function updateFocusPromptSizer(recomputeBase) {
    if (!focusState.ctrl) return;
    if (recomputeBase || !focusState.promptBaseW) {
      var padH = 28;
      focusState.promptBaseW = Math.max(200, focusPromptScrollEl.clientWidth - padH);
    }
    var baseW = focusState.promptBaseW;
    var z = focusState.zoom;
    focusPromptSlotEl.style.width = baseW + 'px';
    var baseH = focusPromptSlotEl.offsetHeight || 120;
    focusPromptSizerEl.style.width = Math.ceil(baseW * z) + 'px';
    focusPromptSizerEl.style.height = Math.ceil(baseH * z) + 'px';
  }

  function setFocusZoom(z, animate) {
    var nextZ = clamp(Math.round(z * 100) / 100, 1, 2.5);
    focusState.zoom = nextZ;
    focusPromptSlotEl.classList.toggle('is-animating', !!animate);
    focusPromptSlotEl.style.transform = 'scale(' + nextZ + ')';
    updateFocusPromptSizer(false);
    document.getElementById('focus-zoom-lbl').textContent = Math.round(nextZ * 100) + '%';
  }

  /* Draggable Focus Splitter (Horizontal in Landscape / Vertical in Portrait) */
  var splitDrag = null;
  var splitRaf = null;
  focusSplitterEl.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    var rect = focusSplitEl.getBoundingClientRect();
    splitDrag = { id: e.pointerId, vertical: isFocusPortrait(), rect: rect };
    focusSplitterEl.classList.add('dragging');
    try { focusSplitterEl.setPointerCapture(e.pointerId); } catch (err) {}
  });
  focusSplitterEl.addEventListener('pointermove', function (e) {
    if (!splitDrag || e.pointerId !== splitDrag.id) return;
    e.preventDefault();
    var r = splitDrag.rect;
    if (splitDrag.vertical) {
      var pctV = clamp(((e.clientY - r.top) / Math.max(1, r.height)) * 100, 22, 76);
      prefs.focusSplitV = Math.round(pctV * 10) / 10;
    } else {
      var pctH = clamp(((e.clientX - r.left) / Math.max(1, r.width)) * 100, 22, 78);
      prefs.focusSplitH = Math.round(pctH * 10) / 10;
    }
    applyFocusSplit();
    if (!splitRaf) {
      splitRaf = requestAnimationFrame(function () {
        splitRaf = null;
        if (!focusState.ctrl) return;
        updateFocusPromptSizer(true);
        if (focusState.ctrl.sOverlay.canvas) focusState.ctrl.sOverlay.resizeIfNeeded(true);
        var sf = activeFocusPadSurface();
        if (sf && sf.canvas) sf.resizeIfNeeded(true);
      });
    }
  });
  function endSplitDrag(e) {
    if (!splitDrag || (e && e.pointerId !== splitDrag.id)) return;
    splitDrag = null;
    focusSplitterEl.classList.remove('dragging');
    savePrefs();
    requestAnimationFrame(function () {
      if (!focusState.ctrl) return;
      updateFocusPromptSizer(true);
      if (focusState.ctrl.sOverlay.canvas) focusState.ctrl.sOverlay.resizeIfNeeded(true);
      var sf = activeFocusPadSurface();
      if (sf && sf.canvas) sf.resizeIfNeeded(true);
    });
  }
  focusSplitterEl.addEventListener('pointerup', endSplitDrag);
  focusSplitterEl.addEventListener('pointercancel', endSplitDrag);
  focusSplitterEl.addEventListener('dblclick', function () {
    prefs.focusSplitH = 46;
    prefs.focusSplitV = 40;
    applyFocusSplit();
    savePrefs();
    requestAnimationFrame(function () {
      if (!focusState.ctrl) return;
      updateFocusPromptSizer(true);
      if (focusState.ctrl.sOverlay.canvas) focusState.ctrl.sOverlay.resizeIfNeeded(true);
      var sf = activeFocusPadSurface();
      if (sf && sf.canvas) sf.resizeIfNeeded(true);
    });
    showToast('已恢复默认分栏比例');
  });

  /* Two-Finger Pinch-to-Zoom on Focus Left Prompt Pane (No Text Reflow, Zero Ink Drift) */
  var promptPinch = null;
  focusPromptScrollEl.addEventListener('touchstart', function (e) {
    if (!focusState.ctrl || e.touches.length !== 2) { promptPinch = null; return; }
    var t0 = e.touches[0], t1 = e.touches[1];
    if (t0.touchType === 'stylus' || t1.touchType === 'stylus') return;
    if (focusState.ctrl.sOverlay.drawing) return;
    var rect = focusPromptScrollEl.getBoundingClientRect();
    var d0 = Math.max(20, dist(t0.clientX, t0.clientY, t1.clientX, t1.clientY));
    var mx = (t0.clientX + t1.clientX) * 0.5 - rect.left;
    var my = (t0.clientY + t1.clientY) * 0.5 - rect.top;
    promptPinch = {
      d0: d0,
      z0: focusState.zoom,
      cx: (focusPromptScrollEl.scrollLeft + mx) / focusState.zoom,
      cy: (focusPromptScrollEl.scrollTop + my) / focusState.zoom,
      moved: false
    };
  }, { passive: false });
  focusPromptScrollEl.addEventListener('touchmove', function (e) {
    if (!promptPinch || e.touches.length !== 2) return;
    var t0 = e.touches[0], t1 = e.touches[1];
    var d = dist(t0.clientX, t0.clientY, t1.clientX, t1.clientY);
    if (!promptPinch.moved && Math.abs(d - promptPinch.d0) < 8) return;
    promptPinch.moved = true;
    touchGesture.moved = true;
    e.preventDefault();
    var rect = focusPromptScrollEl.getBoundingClientRect();
    var mx = (t0.clientX + t1.clientX) * 0.5 - rect.left;
    var my = (t0.clientY + t1.clientY) * 0.5 - rect.top;
    var nextZ = clamp(promptPinch.z0 * (d / promptPinch.d0), 1, 2.5);
    setFocusZoom(nextZ, false);
    focusPromptScrollEl.scrollLeft = Math.max(0, promptPinch.cx * nextZ - mx);
    focusPromptScrollEl.scrollTop = Math.max(0, promptPinch.cy * nextZ - my);
  }, { passive: false });
  focusPromptScrollEl.addEventListener('touchend', function (e) {
    if (e.touches.length < 2) promptPinch = null;
  }, { passive: true });

  function showFocusTab(tab) {
    if (!focusState.ctrl) return;
    focusState.tab = tab;
    var ctrl = focusState.ctrl;
    var slot = document.getElementById('focus-pad-slot');
    if (tab === 'scratch') {
      document.getElementById('focus-right-title').textContent = '📝 专注演算草稿区';
      ctrl.wrongPanel.style.display = 'none';
      ctrl.scratchStage.style.display = 'block';
      slot.appendChild(ctrl.scratchStage);
      ctrl.sScratch.mount();
      ctrl.sScratch.resizeIfNeeded(true);
      requestAnimationFrame(function () { ctrl.sScratch.resizeIfNeeded(true); syncFocusVpBar(); });
    } else {
      document.getElementById('focus-right-title').textContent = '🩺 错题原因 & 红笔复盘区';
      ctrl.scratchStage.style.display = 'none';
      ctrl.wrongPanel.style.display = 'flex';
      ctrl.wrongPanel.classList.add('is-open');
      slot.appendChild(ctrl.wrongPanel);
      ctrl.sWrong.mount();
      ctrl.sWrong.resizeIfNeeded(true);
      requestAnimationFrame(function () { ctrl.sWrong.resizeIfNeeded(true); syncFocusVpBar(); });
    }
    syncFocusVpBar();
  }

  function openFocusStudio(ctrl) {
    if (focusState.ctrl) closeFocusStudio();
    focusState.ctrl = ctrl;
    var label = ctrl.card.getAttribute('data-label') || ctrl.qid;
    document.getElementById('focus-title').textContent = '⛶ 专注精写工作台 · ' + label;

    /* Create placeholders and reparent live DOM nodes cleanly */
    focusState.phPrompt = document.createComment('ph-prompt');
    ctrl.stage.parentNode.insertBefore(focusState.phPrompt, ctrl.stage);
    focusPromptSlotEl.appendChild(ctrl.stage);

    focusState.phScratch = document.createComment('ph-scratch');
    ctrl.scratchStage.parentNode.insertBefore(focusState.phScratch, ctrl.scratchStage);
    ctrl.scratchStage.classList.add('is-focus-canvas');

    focusState.phWrong = document.createComment('ph-wrong');
    ctrl.wrongPanel.parentNode.insertBefore(focusState.phWrong, ctrl.wrongPanel);
    ctrl.wrongStage.classList.add('is-focus-canvas');

    var ans = ctrl.card.querySelector('details.answer-box');
    if (ans) {
      focusState.phAns = document.createComment('ph-ans');
      ans.parentNode.insertBefore(focusState.phAns, ans);
      document.getElementById('focus-ans-slot').appendChild(ans);
    }

    applyFocusSplit();
    focusModal.classList.add('open');
    if (window.__lePageInk) window.__lePageInk.setVisible(false);
    document.body.style.overflow = 'hidden';
    focusState.promptBaseW = 0;
    setFocusZoom(1, false);
    showFocusTab('scratch');
    requestAnimationFrame(function () {
      updateFocusPromptSizer(true);
      ctrl.sOverlay.mount();
      ctrl.sOverlay.resizeIfNeeded(true);
    });
  }

  function closeFocusStudio() {
    var ctrl = focusState.ctrl;
    if (!ctrl) return;
    focusPromptSlotEl.style.width = '';
    focusPromptSlotEl.style.transform = '';
    focusPromptSizerEl.style.width = '';
    focusPromptSizerEl.style.height = '';

    if (focusState.phPrompt && focusState.phPrompt.parentNode) {
      focusState.phPrompt.parentNode.insertBefore(ctrl.stage, focusState.phPrompt);
      focusState.phPrompt.remove();
    }
    ctrl.scratchStage.classList.remove('is-focus-canvas');
    ctrl.scratchStage.style.display = '';
    if (focusState.phScratch && focusState.phScratch.parentNode) {
      focusState.phScratch.parentNode.insertBefore(ctrl.scratchStage, focusState.phScratch);
      focusState.phScratch.remove();
    }
    ctrl.wrongStage.classList.remove('is-focus-canvas');
    ctrl.wrongPanel.style.display = '';
    if (focusState.phWrong && focusState.phWrong.parentNode) {
      focusState.phWrong.parentNode.insertBefore(ctrl.wrongPanel, focusState.phWrong);
      focusState.phWrong.remove();
    }
    var ans = document.getElementById('focus-ans-slot').querySelector('details.answer-box');
    if (ans && focusState.phAns && focusState.phAns.parentNode) {
      focusState.phAns.parentNode.insertBefore(ans, focusState.phAns);
      focusState.phAns.remove();
    }
    focusModal.classList.remove('open');
    if (window.__lePageInk) window.__lePageInk.setVisible(true);
    document.body.style.overflow = '';
    focusState.ctrl = null;
    requestAnimationFrame(function () {
      if (ctrl.sOverlay.canvas) ctrl.sOverlay.resizeIfNeeded(true);
      if (ctrl.sScratch.canvas) ctrl.sScratch.resizeIfNeeded(true);
      if (ctrl.sWrong.canvas) ctrl.sWrong.resizeIfNeeded(true);
    });
  }

  focusModal.addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn || !focusState.ctrl) return;
    if (btn.hasAttribute('data-ftab')) showFocusTab(btn.getAttribute('data-ftab'));
    else if (btn.getAttribute('data-fact') === 'close') closeFocusStudio();
    else if (btn.getAttribute('data-fact') === 'ans') {
      var ans = document.getElementById('focus-ans-slot').querySelector('details.answer-box');
      if (ans) {
        ans.open = !ans.open;
        if (ans.open) formatAnswerEquations(ans);
      }
    } else if (btn.hasAttribute('data-fgrid')) {
      cycleGridStyle();
    } else if (btn.hasAttribute('data-fundo')) {
      var sf = activeFocusPadSurface();
      if (sf) sf.undo();
    } else if (btn.hasAttribute('data-fclear')) {
      var sc = activeFocusPadSurface();
      if (sc && confirm('清空当前画板笔迹吗？')) sc.clear();
    } else if (btn.hasAttribute('data-fvp')) {
      var act = btn.getAttribute('data-fvp');
      var vpSurf = activeFocusPadSurface();
      if (!vpSurf) return;
      if (act === 'fit') vpSurf.fitStrokesInView();
      else if (act === 'up') vpSurf.setViewport(vpSurf.vx, Math.max(0, vpSurf.vy - Math.round((vpSurf.h * 0.45) / vpSurf.vz)), vpSurf.vz, true);
      else if (act === 'down') vpSurf.advancePage(Math.round(vpSurf.h * 0.45), true);
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && focusState.ctrl) closeFocusStudio();
  });

  /* 10. Upgrade Every Card with Layers A / B / C + Focus Studio Button */

  /* 10a. LaTeX-Style One-Equation-Per-Line Solution Formatter (Lazy per answer-box) */
  function countParenDelta(str) {
    var d = 0;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charAt(i);
      if (ch === '(' || ch === '（' || ch === '[' || ch === '【') d++;
      else if (ch === ')' || ch === '）' || ch === ']' || ch === '】') d--;
    }
    return d;
  }

  function splitNodesAtTopLevel(nodes, splitRe, keepMatchAsPrefix) {
    var parts = [[]];
    var depth = 0;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.nodeType !== 3) {
        parts[parts.length - 1].push(n);
        depth = Math.max(0, depth + countParenDelta(n.textContent || ''));
        continue;
      }
      var txt = n.nodeValue || '';
      var cursor = 0;
      var scanDepth = depth;
      for (var k = 0; k < txt.length; k++) {
        var ch = txt.charAt(k);
        if (ch === '(' || ch === '（' || ch === '[' || ch === '【') { scanDepth++; continue; }
        if (ch === ')' || ch === '）' || ch === ']' || ch === '】') { scanDepth = Math.max(0, scanDepth - 1); continue; }
        if (scanDepth !== 0) continue;
        var rest = txt.slice(k);
        var m = splitRe.exec(rest);
        if (m && m.index === 0) {
          var before = txt.slice(cursor, k);
          if (before) parts[parts.length - 1].push(document.createTextNode(before));
          var matched = m[0];
          if (keepMatchAsPrefix === 'prefix') {
            var nextPart = [];
            var normPrefix = (matched === 'implies' || matched === '⟹') ? '⇒ ' : (matched + ' ');
            nextPart.push(document.createTextNode(normPrefix));
            parts.push(nextPart);
          } else if (keepMatchAsPrefix === 'suffix') {
            parts[parts.length - 1].push(document.createTextNode(matched));
            parts.push([]);
          } else {
            parts.push([]);
          }
          cursor = k + matched.length;
          k = cursor - 1;
        }
      }
      var tail = txt.slice(cursor);
      if (tail) parts[parts.length - 1].push(document.createTextNode(tail));
      depth = scanDepth;
    }
    return parts;
  }

  function nodesPlainText(nodes) {
    var out = '';
    for (var i = 0; i < nodes.length; i++) out += (nodes[i].textContent || '');
    return out;
  }

  function hasElementDescendant(nodes, selector) {
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.nodeType === 1 && ((n.matches && n.matches(selector)) || (n.querySelector && n.querySelector(selector)))) {
        return true;
      }
    }
    return false;
  }

  function trimNodesPunct(nodes, trimLeading, trimTrailing) {
    var arr = nodes.slice();
    while (arr.length && arr[0].nodeType === 3) {
      var s0 = arr[0].nodeValue.replace(trimLeading ? /^[\s\u00a0，,；;。]+/ : /^[\s\u00a0]+/, '');
      if (!s0) arr.shift();
      else { arr[0] = document.createTextNode(s0); break; }
    }
    while (arr.length && arr[arr.length - 1].nodeType === 3) {
      var s1 = arr[arr.length - 1].nodeValue.replace(trimTrailing ? /[\s\u00a0，,；;。]+$/ : /[\s\u00a0]+$/, '');
      if (!s1) arr.pop();
      else { arr[arr.length - 1] = document.createTextNode(s1); break; }
    }
    return arr;
  }

  function buildEqDisplay(nodes) {
    var wrap = document.createElement('div');
    wrap.className = 'eq-display';
    /* Split chained derivations (⇒ / ⟹ / implies / ； / ;) into one equation per line */
    var stepParts = splitNodesAtTopLevel(nodes, /^(?:⇒|⟹|\bimplies\b)/, 'prefix');
    var allLines = [];
    stepParts.forEach(function (part) {
      var semiParts = splitNodesAtTopLevel(part, /^[；;]/, 'drop');
      semiParts.forEach(function (sp) {
        /* If comma separates 2 independent equations (both sides have '=' or '≈'), split too */
        var commaParts = splitNodesAtTopLevel(sp, /^[，,]/, 'drop');
        if (commaParts.length >= 2) {
          var eqSides = 0;
          for (var c = 0; c < commaParts.length; c++) {
            if (/[=≈≤≥]/.test(nodesPlainText(commaParts[c]))) eqSides++;
          }
          if (eqSides >= 2) {
            commaParts.forEach(function (cp) { allLines.push(cp); });
            return;
          }
        }
        allLines.push(sp);
      });
    });
    allLines.forEach(function (lineNodes) {
      var cleaned = trimNodesPunct(lineNodes, false, true);
      if (!nodesPlainText(cleaned).trim()) return;
      var row = document.createElement('span');
      row.className = 'eq-line';
      cleaned.forEach(function (n) { row.appendChild(n); });
      wrap.appendChild(row);
    });
    return wrap.childNodes.length ? wrap : null;
  }

  function isStandaloneMathElement(el) {
    var txt = (el.textContent || '').trim();
    if (!txt) return false;
    var hasFrac = !!(el.querySelector && el.querySelector('.frac'));
    var relMatches = txt.match(/[=≈⇒≤≥∝]/g);
    var relCount = relMatches ? relMatches.length : 0;
    if (hasFrac && (relCount >= 1 || txt.length >= 8)) return true;
    if (relCount >= 2) return true;
    var hasAlg = /[+\-−×÷/·∫∑√]|(?:sin|cos|tan|log|ln|lg)\b/.test(txt);
    if (relCount >= 1 && hasAlg && txt.length >= 12) return true;
    if (relCount >= 1 && txt.length >= 20) return true;
    return false;
  }

  function stripParenText(str) {
    return str.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '');
  }

  function isRawEquationSegment(segNodes) {
    var txt = nodesPlainText(segNodes).trim();
    if (!txt || txt.length < 6) return false;
    var hasFrac = hasElementDescendant(segNodes, '.frac');
    var relMatches = txt.match(/[=≈⇒≤≥∝]/g);
    var relCount = relMatches ? relMatches.length : 0;
    if (!hasFrac && relCount === 0) return false;
    var stripped = stripParenText(txt);
    var cjk = stripped.match(/[\u4e00-\u9fff]/g);
    var cjkCount = cjk ? cjk.length : 0;
    if (cjkCount > 4) return false;
    if (hasFrac && (relCount >= 1 || txt.length >= 8)) return true;
    if (relCount >= 2) return true;
    var hasAlg = /[+\-−×÷/·∫∑√]|(?:sin|cos|tan|log|ln|lg)\b/.test(txt);
    if (relCount >= 1 && hasAlg && txt.length >= 11) return true;
    if (relCount >= 1 && txt.length >= 18) return true;
    return false;
  }

  function extractLeadInFromSegment(segNodes) {
    if (!segNodes.length || segNodes[0].nodeType !== 3) return null;
    var val = segNodes[0].nodeValue || '';
    var m = val.match(/^([\s\u00a0]*(?:[•·]\s*)?(?:移项得|化简得|联立得|代入得|由此得|从而得|整理得|解得|求得|可得|得|故|则|即|其中|因此|所以|由\s*[A-Za-z0-9\u4e00-\u9fff]{1,6}\s*得)[：:\s]*)/);
    if (!m) return null;
    var leadText = m[1];
    var restText = val.slice(leadText.length);
    var restNodes = segNodes.slice(1);
    if (restText) restNodes.unshift(document.createTextNode(restText));
    if (!isRawEquationSegment(restNodes)) return null;
    return { lead: document.createTextNode(leadText.trimEnd() + ' '), eqNodes: restNodes };
  }

  function formatInlineContainer(blk) {
    /* 1. Promote qualifying <span class="math"> / <code> at top-level (outside parens) */
    var rawChildren = Array.prototype.slice.call(blk.childNodes);
    var outNodes = [];
    var depth = 0;

    function flushProseRun(runNodes) {
      if (!runNodes.length) return;
      var runTxt = nodesPlainText(runNodes);
      var hasMathTrigger = hasElementDescendant(runNodes, '.frac') || /[=≈⇒≤≥∝]/.test(runTxt);
      if (!hasMathTrigger) {
        runNodes.forEach(function (n) { outNodes.push(n); });
        return;
      }
      /* Split raw prose+equation run at top-level Chinese clause boundaries */
      var byColon = splitNodesAtTopLevel(runNodes, /^[：]/, 'suffix');
      var segments = [];
      byColon.forEach(function (part) {
        var bySemi = splitNodesAtTopLevel(part, /^[；。]/, 'suffix');
        bySemi.forEach(function (sp) {
          var byTrans = splitNodesAtTopLevel(
            sp,
            /^，(?=(?:其中|故|得|即|因此|所以|由|代入|化简|解得|则|可得|于是|从而|又|且|再|联立|移项|取|令|将|求得))/,
            'drop'
          );
          byTrans.forEach(function (tp) { segments.push(tp); });
        });
      });

      segments.forEach(function (seg) {
        var trimmed = trimNodesPunct(seg, false, false);
        if (!trimmed.length) return;
        if (isRawEquationSegment(trimmed)) {
          var eqBlock = buildEqDisplay(trimmed);
          if (eqBlock) { outNodes.push(eqBlock); return; }
        }
        var splitLead = extractLeadInFromSegment(trimmed);
        if (splitLead) {
          outNodes.push(splitLead.lead);
          var eqBlock2 = buildEqDisplay(splitLead.eqNodes);
          if (eqBlock2) { outNodes.push(eqBlock2); return; }
        }
        trimmed.forEach(function (n) { outNodes.push(n); });
      });
    }

    var proseRun = [];
    for (var i = 0; i < rawChildren.length; i++) {
      var child = rawChildren[i];
      if (child.nodeType === 1 && (child.classList.contains('math-block') || child.classList.contains('eq-display'))) {
        flushProseRun(proseRun);
        proseRun = [];
        outNodes.push(child);
        continue;
      }
      var isMathEl = child.nodeType === 1 && (
        child.classList.contains('math') ||
        child.tagName === 'CODE' ||
        (child.tagName === 'STRONG' && child.childNodes.length === 1 && child.firstChild.nodeType === 1 && child.firstChild.classList.contains('math'))
      );
      if (isMathEl && depth === 0 && isStandaloneMathElement(child)) {
        flushProseRun(proseRun);
        proseRun = [];
        var innerNodes = (child.tagName === 'CODE' || child.classList.contains('math'))
          ? Array.prototype.slice.call(child.childNodes)
          : [child];
        var eqEl = buildEqDisplay(innerNodes);
        if (eqEl) outNodes.push(eqEl);
        else outNodes.push(child);
        continue;
      }
      proseRun.push(child);
      depth = Math.max(0, depth + countParenDelta(child.textContent || ''));
    }
    flushProseRun(proseRun);

    /* 2. Remove orphan punctuation/bullet markers sitting right next to promoted .eq-display blocks */
    var finalNodes = [];
    for (var j = 0; j < outNodes.length; j++) {
      var cur = outNodes[j];
      var prevIsEq = finalNodes.length > 0 && finalNodes[finalNodes.length - 1].nodeType === 1 &&
        (finalNodes[finalNodes.length - 1].classList.contains('eq-display') || finalNodes[finalNodes.length - 1].classList.contains('math-block'));
      var nextIsEq = (j + 1 < outNodes.length) && outNodes[j + 1].nodeType === 1 &&
        (outNodes[j + 1].classList.contains('eq-display') || outNodes[j + 1].classList.contains('math-block'));
      if (cur.nodeType === 3) {
        var tv = cur.nodeValue || '';
        if ((prevIsEq || nextIsEq) && /^[\s\u00a0，,；;。\.、]+$/.test(tv)) continue;
        /* Drop standalone bullet/colon/dash sitting alone with no prose before an equation */
        if (nextIsEq && (finalNodes.length === 0 || prevIsEq) && /^[\s\u00a0]*(?:[•·\-–—:：]|(?:\d+\s*[\.、]\s*[-–—]?))[\s\u00a0]*$/.test(tv)) {
          /* If it's a step number like "3. ", prepend it onto the equation's first line instead of leaving an orphan line */
          var numMatch = tv.match(/^\s*(\d+\s*[\.、])\s*$/);
          if (numMatch && outNodes[j + 1].firstChild) {
            outNodes[j + 1].firstChild.insertBefore(document.createTextNode(numMatch[1] + ' '), outNodes[j + 1].firstChild.firstChild);
          }
          continue;
        }
        if (prevIsEq) tv = tv.replace(/^[\s\u00a0]*[，,；;。:：][\s\u00a0]*/, '');
        if (nextIsEq) tv = tv.replace(/[\s\u00a0]*[，,；;][\s\u00a0]*$/, '');
        if (!tv) continue;
        cur = document.createTextNode(tv);
      }
      finalNodes.push(cur);
    }

    blk.innerHTML = '';
    finalNodes.forEach(function (n) { blk.appendChild(n); });
  }

  function formatAnswerEquations(ansBox) {
    var body = ansBox && ansBox.querySelector('.answer-content, .ans-body');
    if (!body || body.getAttribute('data-eq-formatted') === '1') return;
    body.setAttribute('data-eq-formatted', '1');

    /* Step 1: Split multi-step .math-block derivations into one-equation-per-line stacks */
    Array.prototype.slice.call(body.querySelectorAll('.math-block')).forEach(function (mb) {
      var eq = buildEqDisplay(Array.prototype.slice.call(mb.childNodes));
      if (eq) {
        mb.innerHTML = '';
        while (eq.firstChild) mb.appendChild(eq.firstChild);
        mb.classList.add('eq-display');
      }
    });

    /* Step 2: Split multi-part .final-ans onto clean per-item lines */
    Array.prototype.slice.call(body.querySelectorAll('.final-ans')).forEach(function (fa) {
      var parts = splitNodesAtTopLevel(Array.prototype.slice.call(fa.childNodes), /^[；;]/, 'drop');
      if (parts.length < 2) return;
      var eqCount = 0;
      parts.forEach(function (p) {
        var pt = nodesPlainText(p);
        if (/[=≈]/.test(pt) || hasElementDescendant(p, '.frac') || /^[（(]?[1-9①-⑨]/.test(pt.trim())) eqCount++;
      });
      if (eqCount < 2) return;
      var headLead = null;
      if (parts[0].length && parts[0][0].nodeType === 3) {
        var hm = parts[0][0].nodeValue.match(/^(\s*✅?\s*标准答案[：:]\s*)/);
        if (hm) {
          headLead = hm[1].trim();
          var rest0 = parts[0][0].nodeValue.slice(hm[1].length);
          if (rest0) parts[0][0] = document.createTextNode(rest0);
          else parts[0].shift();
        }
      }
      fa.innerHTML = '';
      if (headLead) {
        var hDiv = document.createElement('div');
        hDiv.className = 'final-ans-head';
        hDiv.textContent = headLead;
        fa.appendChild(hDiv);
      }
      parts.forEach(function (p) {
        var cleaned = trimNodesPunct(p, false, true);
        if (!nodesPlainText(cleaned).trim()) return;
        var row = document.createElement('div');
        row.className = 'final-ans-row';
        cleaned.forEach(function (n) { row.appendChild(n); });
        fa.appendChild(row);
      });
    });

    /* Step 3: Turn <br>-separated derivation lines inside li/p/.ans-detail into clean blocks */
    Array.prototype.slice.call(body.querySelectorAll('li, p, .ans-detail')).forEach(function (el) {
      if (el.closest('table, svg, pre, .math-block, .eq-display')) return;
      var hasDirectBr = false;
      for (var i = 0; i < el.childNodes.length; i++) {
        if (el.childNodes[i].nodeType === 1 && el.childNodes[i].tagName === 'BR') { hasDirectBr = true; break; }
      }
      if (!hasDirectBr) return;
      var groups = [[]];
      Array.prototype.slice.call(el.childNodes).forEach(function (n) {
        if (n.nodeType === 1 && n.tagName === 'BR') groups.push([]);
        else groups[groups.length - 1].push(n);
      });
      el.innerHTML = '';
      groups.forEach(function (grp) {
        var cleaned = trimNodesPunct(grp, false, false);
        if (!cleaned.length || !nodesPlainText(cleaned).trim()) return;
        var lineDiv = document.createElement('div');
        lineDiv.className = 'ans-line-item';
        cleaned.forEach(function (n) { lineDiv.appendChild(n); });
        el.appendChild(lineDiv);
      });
    });

    /* Step 4: Lift equations inside every leaf prose container to centered LaTeX display lines */
    Array.prototype.slice.call(body.querySelectorAll('.ans-line-item, p, li, .ans-detail')).forEach(function (blk) {
      if (blk.closest('table, svg, pre, .math-block, .eq-display, .final-ans')) return;
      if (blk.querySelector('.ans-line-item, p, ul, ol, table, figure')) return;
      formatInlineContainer(blk);
    });
  }

  var cardCtrlMap = {};

  function updateCaptureClasses() {
    Object.keys(cardCtrlMap).forEach(function (qid) {
      var ctrl = cardCtrlMap[qid];
      var fingerOpen = !prefs.penOnly;
      /* Outside Focus Mode, full-page PageInk handles all writing without blocking scroll */
      var inFocus = (focusState.ctrl === ctrl);
      ctrl.overlayHost.classList.toggle('ink-capture', inFocus && fingerOpen);
      ctrl.scratchStage.classList.toggle('ink-capture', fingerOpen);
      ctrl.wrongStage.classList.toggle('ink-capture', fingerOpen);
    });
  }

  function applyGridStyle() {
    Object.keys(cardCtrlMap).forEach(function (qid) {
      var ctrl = cardCtrlMap[qid];
      var st = ctrl.scratchStage;
      st.classList.toggle('grid-square', prefs.grid === 'square');
      st.classList.toggle('grid-ruled', prefs.grid === 'ruled');
      st.classList.toggle('grid-blank', prefs.grid === 'blank');
      if (ctrl.sScratch) ctrl.sScratch.syncStageGrid();
    });
  }

  function cycleGridStyle() {
    var order = ['dot', 'square', 'ruled', 'blank'];
    var names = { dot: '点阵纸', square: '工程方格', ruled: '横线纸', blank: '纯白纸' };
    prefs.grid = order[(order.indexOf(prefs.grid) + 1) % order.length];
    savePrefs();
    applyGridStyle();
    showToast('底纹已切换：' + names[prefs.grid]);
  }

  /* Wrong-reason analytics strip inside .controls-row */
  var controlsRow = document.querySelector('.controls-row');
  var wrongStatsBar = null;
  if (controlsRow) {
    wrongStatsBar = document.createElement('div');
    wrongStatsBar.className = 'wrong-stats-bar';
    controlsRow.appendChild(wrongStatsBar);
  }

  function updateWrongStatsBar() {
    if (!wrongStatsBar) return;
    var counts = {};
    var wrongCards = 0;
    cards.forEach(function (card) {
      var wc = card.querySelector('.wrong-check');
      var qid = card.getAttribute('data-qid');
      if (wc && wc.checked) {
        wrongCards++;
        var en = wrongMeta[qid];
        if (en && en.tags) {
          en.tags.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; });
        }
      }
    });
    var entries = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
    if (!wrongCards && !entries.length) {
      wrongStatsBar.classList.remove('has-stats');
      return;
    }
    var chips = entries.slice(0, 5).map(function (t) {
      return '<span class="ws-chip">' + t + ' ×' + counts[t] + '</span>';
    }).join('');
    wrongStatsBar.innerHTML =
      '<span>🩺 错因分布：</span>' + (chips || '<span>已标记 ' + wrongCards + ' 题（点开卡片选择错因标签即可统计）</span>') +
      '<button type="button" class="ws-print-btn" id="print-wrong-only-btn">🖨️ 打印错题与手写批注</button>';
    wrongStatsBar.classList.add('has-stats');
    var pbtn = document.getElementById('print-wrong-only-btn');
    if (pbtn) {
      pbtn.addEventListener('click', function () {
        document.documentElement.classList.add('print-wrong-only');
        window.print();
        setTimeout(function () { document.documentElement.classList.remove('print-wrong-only'); }, 600);
      });
    }
  }

  function buildResizeBarHTML(defaultH) {
    return '<div class="ink-resize-bar">' +
      '<div class="ink-vp-group">' +
        '<button type="button" class="ink-vp-btn" data-vp="fit" title="缩放查看全部笔记">⊡ 全览</button>' +
      '</div>' +
      '<div class="ink-resize-grip" title="上下拖拽自由调节画布高度（双击贴合内容高度）">' +
        '<span class="ink-resize-pill"></span>' +
        '<span class="ink-resize-readout">⇅ ' + defaultH + 'px</span>' +
      '</div>' +
      '<div class="ink-vp-group">' +
        '<button type="button" class="ink-vp-btn" data-vp="more" title="一键续页加高">+续页</button>' +
      '</div>' +
    '</div>';
  }

  function wireResizeBar(barEl, surf) {
    var fitBtn = barEl.querySelector('[data-vp="fit"]');
    var gripEl = barEl.querySelector('.ink-resize-grip');
    var readoutEl = barEl.querySelector('.ink-resize-readout');

    function syncBar() {
      if (fitBtn) fitBtn.classList.toggle('has-overflow', surf.hasOffscreenStrokes());
      if (readoutEl) {
        var hNow = surf.customHeight || surf.stage.clientHeight || surf.defaultH;
        readoutEl.textContent = '⇅ ' + Math.round(hNow) + 'px';
      }
      if (surf.isInFocusModal()) syncFocusVpBar();
    }

    barEl.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-vp]');
      if (!btn) return;
      var act = btn.getAttribute('data-vp');
      surf.mount();
      if (act === 'fit') surf.fitStrokesInView();
      else if (act === 'more') surf.advancePage();
    });

    var drag = null;
    var lastTapAt = 0;
    gripEl.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      var now = Date.now();
      if (now - lastTapAt < 320) {
        lastTapAt = 0;
        surf.mount();
        surf.fitHeightToStrokes();
        return;
      }
      lastTapAt = now;
      surf.mount();
      var startH = surf.stage.clientHeight || surf.customHeight || surf.defaultH;
      drag = { id: e.pointerId, startY: e.clientY, startH: startH, moved: false };
      gripEl.classList.add('dragging');
      try { gripEl.setPointerCapture(e.pointerId); } catch (err) {}
    });
    gripEl.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      e.preventDefault();
      var dy = e.clientY - drag.startY;
      if (!drag.moved && Math.abs(dy) < 3) return;
      drag.moved = true;
      lastTapAt = 0;
      surf.setStageHeight(drag.startH + dy, false);
    });
    function endResizeDrag(e) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      var didMove = drag.moved;
      drag = null;
      gripEl.classList.remove('dragging');
      if (didMove) surf.commitSave();
    }
    gripEl.addEventListener('pointerup', endResizeDrag);
    gripEl.addEventListener('pointercancel', endResizeDrag);

    return syncBar;
  }

  function attachCanvasGestures(padEl, surf) {
    var pinch = null;
    var pan1 = null;

    padEl.addEventListener('touchstart', function (e) {
      if (e.touches.length === 2) {
        var t0 = e.touches[0], t1 = e.touches[1];
        if (t0.touchType === 'stylus' || t1.touchType === 'stylus') return;
        if (surf.drawing) {
          if (surf.activePointerType === 'touch' && surf.rawPts.length <= 8) surf.cancelActiveStroke();
          else { pinch = null; pan1 = null; return; }
        }
        pan1 = null;
        e.preventDefault();
        surf.mount();
        var rect = padEl.getBoundingClientRect();
        var d0 = Math.max(20, dist(t0.clientX, t0.clientY, t1.clientX, t1.clientY));
        var m0x = (t0.clientX + t1.clientX) * 0.5;
        var m0y = (t0.clientY + t1.clientY) * 0.5;
        pinch = {
          d0: d0,
          m0x: m0x,
          m0y: m0y,
          vz0: surf.vz,
          wmx: (m0x - rect.left) / surf.vz + surf.vx,
          wmy: (m0y - rect.top) / surf.vz + surf.vy,
          moved: false
        };
      } else if (e.touches.length === 1 && surf.isInFocusModal() && prefs.penOnly) {
        if (surf.drawing) { pinch = null; pan1 = null; return; }
        var t = e.touches[0];
        if (t.touchType === 'stylus') return;
        surf.mount();
        pan1 = {
          sx: t.clientX,
          sy: t.clientY,
          vx0: surf.vx,
          vy0: surf.vy,
          moved: false
        };
      }
    }, { passive: false });

    padEl.addEventListener('touchmove', function (e) {
      if (surf.drawing) { pinch = null; pan1 = null; return; }
      if (pinch && e.touches.length === 2) {
        var t0 = e.touches[0], t1 = e.touches[1];
        var d = dist(t0.clientX, t0.clientY, t1.clientX, t1.clientY);
        var mx = (t0.clientX + t1.clientX) * 0.5;
        var my = (t0.clientY + t1.clientY) * 0.5;
        if (!pinch.moved && Math.abs(d - pinch.d0) < 7 && dist(mx, my, pinch.m0x, pinch.m0y) < 10) return;
        pinch.moved = true;
        touchGesture.moved = true;
        e.preventDefault();
        var rect = padEl.getBoundingClientRect();
        var nextZ = clamp(pinch.vz0 * (d / pinch.d0), MIN_ZOOM, MAX_ZOOM);
        var nextVx = pinch.wmx - (mx - rect.left) / nextZ;
        var nextVy = pinch.wmy - (my - rect.top) / nextZ;
        surf.setViewport(nextVx, nextVy, nextZ, false);
        return;
      }
      if (pan1 && e.touches.length === 1) {
        var t = e.touches[0];
        var dx = t.clientX - pan1.sx;
        var dy = t.clientY - pan1.sy;
        if (!pan1.moved && Math.hypot(dx, dy) < 5) return;
        pan1.moved = true;
        e.preventDefault();
        surf.setViewport(pan1.vx0 - dx / surf.vz, pan1.vy0 - dy / surf.vz, surf.vz, false);
      }
    }, { passive: false });

    padEl.addEventListener('touchend', function (e) {
      if (e.touches.length < 2) pinch = null;
      if (e.touches.length === 0) pan1 = null;
    }, { passive: true });
    padEl.addEventListener('touchcancel', function () {
      pinch = null;
      pan1 = null;
    }, { passive: true });

    /* Desktop trackpad pinch / Ctrl+Wheel zoom & middle-button pan */
    padEl.addEventListener('wheel', function (e) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      surf.mount();
      var rect = padEl.getBoundingClientRect();
      var factor = Math.exp(-e.deltaY * 0.004);
      surf.zoomAround(surf.vz * factor, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });

    var mousePan = null;
    padEl.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button === 1) {
        e.preventDefault();
        surf.mount();
        mousePan = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx0: surf.vx, vy0: surf.vy };
        try { padEl.setPointerCapture(e.pointerId); } catch (err) {}
      }
    });
    padEl.addEventListener('pointermove', function (e) {
      if (!mousePan || e.pointerId !== mousePan.id) return;
      e.preventDefault();
      surf.setViewport(mousePan.vx0 - (e.clientX - mousePan.sx) / surf.vz, mousePan.vy0 - (e.clientY - mousePan.sy) / surf.vz, surf.vz, false);
    });
    padEl.addEventListener('pointerup', function (e) {
      if (mousePan && e.pointerId === mousePan.id) mousePan = null;
    });
  }

  cards.forEach(function (card) {
    var qid = card.getAttribute('data-qid');
    if (!qid) return;

    var cardTop = card.querySelector('.card-top');
    var toggles = card.querySelector('.card-toggles');
    var ansBox = card.querySelector('details.answer-box');
    if (ansBox) {
      ansBox.addEventListener('toggle', function () {
        if (ansBox.open) formatAnswerEquations(ansBox);
      });
      if (ansBox.open) formatAnswerEquations(ansBox);
    }
    var wrongCheck = card.querySelector('.wrong-check');

    /* Wrap prompt & figures cleanly (leaving .card-top, .video-jump, .answer-box outside) */
    var stage = document.createElement('div');
    stage.className = 'ink-prompt-stage';
    var toWrap = [];
    var node = cardTop ? cardTop.nextSibling : card.firstChild;
    while (node && node !== ansBox) {
      var next = node.nextSibling;
      var skip = (node.nodeType === 1 && node.classList.contains('video-jump'));
      if (!skip) toWrap.push(node);
      node = next;
    }
    var anchor = toWrap.length ? toWrap[0] : ansBox;
    if (anchor && anchor.parentNode === card) card.insertBefore(stage, anchor);
    else card.appendChild(stage);
    toWrap.forEach(function (el) { stage.appendChild(el); });

    var overlayHost = document.createElement('div');
    overlayHost.className = 'ink-overlay-host';
    stage.appendChild(overlayHost);

    var miniBar = document.createElement('div');
    miniBar.className = 'ink-mini-bar';
    miniBar.innerHTML =
      '<button type="button" class="ink-mini-btn" data-act="undo" title="撤销一笔">↩</button>' +
      '<button type="button" class="ink-mini-btn" data-act="vis" title="显示/隐藏题图批注">👁</button>' +
      '<button type="button" class="ink-mini-btn danger" data-act="clear" title="清空本题题图批注">🗑</button>';
    stage.appendChild(miniBar);

    /* Layer B: Hidden Scratchpad Holder (used inside Focus Mode only; preserves ::scratch IDB ink) */
    var scratchHolder = document.createElement('div');
    scratchHolder.className = 'ink-scratch-holder';
    scratchHolder.style.display = 'none';
    scratchHolder.innerHTML =
      '<div class="ink-pad-stage">' +
        '<div class="ink-pad-hint">手写笔直接落笔 · 单指滑动漫游 · 双指捏合缩放</div>' +
      '</div>';

    /* Layer C: Wrong-Reason Reflection & Stylus Pad */
    var wrongPanel = document.createElement('div');
    wrongPanel.className = 'wrong-note-panel';
    var tagHtml = WRONG_TAGS.map(function (t) {
      return '<button type="button" class="wn-tag" data-tag="' + t + '">' + t + '</button>';
    }).join('');
    wrongPanel.innerHTML =
      '<div class="ink-sub-header">' +
        '<span>🩺 错题原因 &amp; 避坑批注</span>' +
        '<div class="ink-sub-actions">' +
          '<button type="button" class="ink-sub-btn" data-act="undo">↩ 撤销</button>' +
          '<button type="button" class="ink-sub-btn danger" data-act="clear">🗑 清空手写</button>' +
          '<button type="button" class="ink-sub-btn" data-act="close">收起</button>' +
        '</div>' +
      '</div>' +
      '<div class="wn-body">' +
        '<div class="wn-top-row">' +
          '<div class="wn-tags">' + tagHtml + '</div>' +
          '<div class="wn-mastery">' +
            '<button type="button" class="wn-m-btn" data-m="unmastered">🔴 未懂</button>' +
            '<button type="button" class="wn-m-btn" data-m="review">🟡 需二刷</button>' +
            '<button type="button" class="wn-m-btn" data-m="mastered">🟢 已攻克</button>' +
          '</div>' +
        '</div>' +
        '<textarea class="wn-text" rows="2" placeholder="一句话写下错因或考场秒杀口诀（自动保存，下方横线区可直接红笔手写/画波形）..."></textarea>' +
        '<div class="wn-canvas-stage">' +
          '<div class="ink-pad-hint">✍️ 手写笔批注错因 · 底部手柄自由调高 · 双指缩放/平移画布</div>' +
        '</div>' +
        buildResizeBarHTML(200) +
      '</div>';

    if (ansBox && ansBox.parentNode === card) {
      card.insertBefore(scratchHolder, ansBox);
      card.insertBefore(wrongPanel, ansBox);
    } else {
      card.appendChild(scratchHolder);
      card.appendChild(wrongPanel);
    }

    var scratchStage = scratchHolder.querySelector('.ink-pad-stage');
    var wrongStage = wrongPanel.querySelector('.wn-canvas-stage');
    var wrongResizeBar = wrongPanel.querySelector('.ink-resize-bar');
    var wnTextarea = wrongPanel.querySelector('.wn-text');
    var wnTagEls = Array.prototype.slice.call(wrongPanel.querySelectorAll('.wn-tag'));
    var wnMasteryEls = Array.prototype.slice.call(wrongPanel.querySelectorAll('.wn-m-btn'));

    /* Card Action Pills (Small questions: write directly anywhere via PageInk; Big questions: Focus Mode) */
    var btnWrongNote = document.createElement('button');
    btnWrongNote.type = 'button';
    btnWrongNote.className = 'studio-card-btn wrong-btn';
    btnWrongNote.innerHTML = '🩺 错因<span class="ink-dot"></span>';

    var btnFocus = document.createElement('button');
    btnFocus.type = 'button';
    btnFocus.className = 'studio-card-btn focus-btn';
    btnFocus.innerHTML = '⛶ 专注<span class="ink-dot"></span>';
    btnFocus.title = '大题专用：打开全屏分栏专注精写工作台（含草稿纸与错因板）';

    if (toggles) {
      toggles.appendChild(btnWrongNote);
      toggles.appendChild(btnFocus);
    }

    var ctrl = {
      qid: qid, card: card, stage: stage, overlayHost: overlayHost,
      scratchHolder: scratchHolder, scratchStage: scratchStage,
      wrongPanel: wrongPanel, wrongStage: wrongStage,
      btnWrongNote: btnWrongNote, btnFocus: btnFocus
    };

    function refreshDots() {
      var hasPage = window.__lePageInk ? window.__lePageInk.cardHasStrokes(qid) : false;
      var hasAnnot = ctrl.sOverlay.hasStrokes() || hasPage;
      stage.classList.toggle('has-strokes', hasAnnot);
      btnFocus.classList.toggle('has-data', ctrl.sScratch.hasStrokes());
      var entry = wrongMeta[qid];
      var hasWrongData = ctrl.sWrong.hasStrokes() ||
        (entry && ((entry.tags && entry.tags.length > 0) || (entry.text && entry.text.trim().length > 0)));
      btnWrongNote.classList.toggle('has-data', !!hasWrongData);
    }

    ctrl.sOverlay = new Surface({ qid: qid, kind: 'overlay', host: overlayHost, stage: stage, card: card, onChange: refreshDots });
    ctrl.sScratch = new Surface({ qid: qid, kind: 'scratch', host: scratchStage, stage: scratchStage, card: card, onChange: refreshDots });
    ctrl.sWrong = new Surface({ qid: qid, kind: 'wrong', host: wrongStage, stage: wrongStage, card: card, onChange: refreshDots });
    ctrl.sScratch.onViewChange = function () { if (ctrl.sScratch.isInFocusModal()) syncFocusVpBar(); };
    ctrl.sWrong.onViewChange = wireResizeBar(wrongResizeBar, ctrl.sWrong);
    attachCanvasGestures(scratchStage, ctrl.sScratch);
    attachCanvasGestures(wrongStage, ctrl.sWrong);
    ctrl.refreshDots = refreshDots;
    cardCtrlMap[qid] = ctrl;

    /* Hydrate saved wrong meta */
    var savedEntry = wrongMeta[qid];
    if (savedEntry) {
      wnTextarea.value = savedEntry.text || '';
      var tset = savedEntry.tags || [];
      wnTagEls.forEach(function (el) { el.classList.toggle('selected', tset.indexOf(el.getAttribute('data-tag')) !== -1); });
      var ms = savedEntry.mastery || 'unmastered';
      wnMasteryEls.forEach(function (el) { el.classList.toggle('active', el.getAttribute('data-m') === ms); });
    } else {
      wnMasteryEls[0].classList.add('active');
    }

    wnTagEls.forEach(function (el) {
      el.addEventListener('click', function () {
        var tag = el.getAttribute('data-tag');
        var entry = getWrongEntry(qid);
        var idx = entry.tags.indexOf(tag);
        if (idx === -1) { entry.tags.push(tag); el.classList.add('selected'); }
        else { entry.tags.splice(idx, 1); el.classList.remove('selected'); }
        saveWrongMeta();
        refreshDots();
      });
    });

    wnMasteryEls.forEach(function (el) {
      el.addEventListener('click', function () {
        var m = el.getAttribute('data-m');
        var entry = getWrongEntry(qid);
        entry.mastery = m;
        wnMasteryEls.forEach(function (b) { b.classList.toggle('active', b === el); });
        saveWrongMeta();
      });
    });

    var txtTimer = null;
    wnTextarea.addEventListener('input', function () {
      clearTimeout(txtTimer);
      txtTimer = setTimeout(function () {
        getWrongEntry(qid).text = wnTextarea.value;
        saveWrongMeta();
        refreshDots();
      }, 220);
    });

    /* OnePlus Stylo activation on stage: used inside Focus Mode (outside Focus, PageInk covers entire page!) */
    function engagePenOnOverlay() {
      ctrl.sOverlay.mount();
      overlayHost.classList.add('ink-capture');
    }
    stage.addEventListener('pointerenter', function (e) {
      if (focusState.ctrl === ctrl && e.pointerType === 'pen') engagePenOnOverlay();
    });
    stage.addEventListener('pointerdown', function (e) {
      if (focusState.ctrl !== ctrl) return;
      if (e.target && e.target.closest && e.target.closest('.ink-mini-bar')) return;
      if (e.pointerType === 'pen') {
        engagePenOnOverlay();
        if (e.target !== ctrl.sOverlay.canvas) ctrl.sOverlay.startPointer(e);
      } else if (e.pointerType === 'touch' && prefs.penOnly) {
        overlayHost.classList.remove('ink-capture');
      }
    }, true);
    stage.addEventListener('touchstart', function (e) {
      if (focusState.ctrl !== ctrl) return;
      if (e.target && e.target.closest && e.target.closest('.ink-mini-bar')) return;
      if (e.touches && e.touches.length === 1 && e.touches[0].touchType === 'stylus') {
        engagePenOnOverlay();
        e.preventDefault();
      }
    }, { passive: false });

    function wirePadPen(padEl, surf) {
      padEl.addEventListener('pointerenter', function (e) {
        if (e.pointerType === 'pen') { surf.mount(); padEl.classList.add('ink-capture'); }
      });
      padEl.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'pen') {
          surf.mount(); padEl.classList.add('ink-capture');
          if (e.target !== surf.canvas) surf.startPointer(e);
        } else if (e.pointerType === 'touch' && prefs.penOnly) {
          padEl.classList.remove('ink-capture');
        } else if (!prefs.penOnly || e.pointerType === 'mouse') {
          surf.mount(); padEl.classList.add('ink-capture');
          if (e.target !== surf.canvas) surf.startPointer(e);
        }
      }, true);
      padEl.addEventListener('touchstart', function (e) {
        if (e.touches && e.touches.length === 1 && e.touches[0].touchType === 'stylus') {
          surf.mount(); padEl.classList.add('ink-capture');
          e.preventDefault();
        }
      }, { passive: false });
    }
    wirePadPen(scratchStage, ctrl.sScratch);
    wirePadPen(wrongStage, ctrl.sWrong);

    /* Card toggle button handlers */
    function openWrongPanel(open) {
      wrongPanel.classList.toggle('is-open', open);
      btnWrongNote.classList.toggle('is-active', open);
      if (open) requestAnimationFrame(function () { ctrl.sWrong.mount(); ctrl.sWrong.resizeIfNeeded(true); });
    }
    btnWrongNote.addEventListener('click', function () { openWrongPanel(!wrongPanel.classList.contains('is-open')); });
    btnFocus.addEventListener('click', function () { openFocusStudio(ctrl); });

    if (wrongCheck) {
      wrongCheck.addEventListener('change', function () {
        if (wrongCheck.checked) openWrongPanel(true);
        updateWrongStatsBar();
      });
      if (wrongCheck.checked && savedEntry && ((savedEntry.tags && savedEntry.tags.length) || (savedEntry.text && savedEntry.text.trim()))) {
        openWrongPanel(true);
      }
    }

    miniBar.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-act]');
      if (!btn) return;
      var act = btn.getAttribute('data-act');
      if (act === 'undo') {
        if (window.__lePageInk && window.__lePageInk.undoForCard(qid)) return;
        ctrl.sOverlay.mount(); ctrl.sOverlay.undo();
      } else if (act === 'vis') {
        var hidden = overlayHost.classList.toggle('ink-hidden');
        if (window.__lePageInk) window.__lePageInk.setCardHidden(qid, hidden);
        btn.textContent = hidden ? '🙈' : '👁';
      } else if (act === 'clear') {
        if (confirm('清空本题的全部批注笔迹吗？')) {
          if (window.__lePageInk) window.__lePageInk.clearCard(qid);
          if (ctrl.sOverlay.hasStrokes()) { ctrl.sOverlay.mount(); ctrl.sOverlay.clear(); }
          refreshDots();
        }
      }
    });

    wrongPanel.querySelector('.ink-sub-actions').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-act]');
      if (!btn) return;
      var act = btn.getAttribute('data-act');
      if (act === 'undo') { ctrl.sWrong.mount(); ctrl.sWrong.undo(); }
      else if (act === 'clear') { if (confirm('清空本题错因手写批注吗？（标签与文字保留）')) { ctrl.sWrong.mount(); ctrl.sWrong.clear(); } }
      else if (act === 'close') openWrongPanel(false);
    });

    refreshDots();
  });

  applyGridStyle();
  updateWrongStatsBar();

  /* 10b. Full-Page Anchored Freehand Ink Engine (write anywhere on page without blocking scroll!) */
  var pageInk = (function () {
    var layer = document.createElement('div');
    layer.className = 'page-ink-layer';
    layer.id = 'le-page-ink-layer';
    var baseCanvas = document.createElement('canvas');
    baseCanvas.className = 'page-ink-canvas';
    var liveCanvas = document.createElement('canvas');
    liveCanvas.className = 'page-ink-live';
    layer.appendChild(baseCanvas);
    layer.appendChild(liveCanvas);
    document.body.appendChild(layer);

    var baseCtx = baseCanvas.getContext('2d', { alpha: true }) || baseCanvas.getContext('2d');
    var liveCtx = liveCanvas.getContext('2d', { alpha: true }) || liveCanvas.getContext('2d');
    var drawHelper = {
      normalized: false,
      kind: 'page',
      toCanvasPt: function (pt) { return { x: pt[0], y: pt[1], p: pt[2] }; }
    };

    var anchors = {};      /* anchorId -> { strokes: [] } */
    var hiddenCards = {};  /* qid -> true */
    var undoStack = [];
    var redoStack = [];
    var vw = 0, vh = 0, dpr = 1;
    var rafId = null;
    var visible = true;

    var INTERACTIVE_SEL =
      'button, a, summary, input, textarea, select, label, ' +
      '.ink-dock, .dock-popover, .focus-modal, .fig-lightbox, .ink-lasso-bar, ' +
      '.ink-mini-bar, .wrong-note-panel, .sync-panel, .tab-bar, .filter-bar, ' +
      '.card-toggles, .video-jump, .drawer > summary';

    function isInteractive(target) {
      return !!(target && target.closest && target.closest(INTERACTIVE_SEL));
    }

    function getAnchorElement(anchorId) {
      if (anchorId === '__page__') return document.querySelector('header') || document.body;
      var isAns = anchorId.slice(-4) === '@ans';
      var qid = isAns ? anchorId.slice(0, -4) : anchorId;
      var ctrl = cardCtrlMap[qid];
      if (!ctrl || !ctrl.card) return null;
      if (isAns) {
        var ans = ctrl.card.querySelector('details.answer-box');
        return (ans && ans.open) ? ans : null;
      }
      return ctrl.card;
    }

    function pickAnchorForPoint(clientX, clientY, target) {
      var ansEl = target && target.closest ? target.closest('details.answer-box') : null;
      if (ansEl && ansEl.open) {
        var ansCard = ansEl.closest('.card[data-qid]');
        if (ansCard) {
          var aq = ansCard.getAttribute('data-qid');
          var ar = ansEl.getBoundingClientRect();
          if (ar.width > 0 && ar.height > 0) return { id: aq + '@ans', qid: aq, el: ansEl, rect: ar };
        }
      }
      var best = null;
      var bestDist = Infinity;
      for (var i = 0; i < cards.length; i++) {
        var c = cards[i];
        var r = c.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (clientY >= r.top - 24 && clientY <= r.bottom + 24) {
          return { id: c.getAttribute('data-qid'), qid: c.getAttribute('data-qid'), el: c, rect: r };
        }
        var distY = (clientY < r.top) ? (r.top - clientY) : (clientY - r.bottom);
        if (distY < bestDist) {
          bestDist = distY;
          best = { id: c.getAttribute('data-qid'), qid: c.getAttribute('data-qid'), el: c, rect: r };
        }
      }
      if (best && bestDist <= 180) return best;
      var hdr = document.querySelector('header') || document.body;
      return { id: '__page__', qid: null, el: hdr, rect: hdr.getBoundingClientRect() };
    }

    function ensureAnchor(anchorId) {
      if (!anchors[anchorId]) anchors[anchorId] = { strokes: [] };
      return anchors[anchorId];
    }

    function persistAnchor(anchorId) {
      var a = anchors[anchorId];
      var strokes = a ? a.strokes : [];
      persistLayer(layerKey(anchorId, 'page'), {
        strokes: strokes,
        height: 0,
        updatedAt: Date.now()
      });
      var qid = anchorId.slice(-4) === '@ans' ? anchorId.slice(0, -4) : anchorId;
      if (cardCtrlMap[qid]) cardCtrlMap[qid].refreshDots();
    }

    function resizeCanvas() {
      var nw = window.innerWidth;
      var nh = window.innerHeight;
      var ndpr = getDpr();
      if (nw === vw && nh === vh && ndpr === dpr) return;
      vw = nw; vh = nh; dpr = ndpr;
      baseCanvas.width = Math.max(1, Math.round(nw * ndpr));
      baseCanvas.height = Math.max(1, Math.round(nh * ndpr));
      liveCanvas.width = baseCanvas.width;
      liveCanvas.height = baseCanvas.height;
      baseCtx.setTransform(ndpr, 0, 0, ndpr, 0, 0);
      liveCtx.setTransform(ndpr, 0, 0, ndpr, 0, 0);
    }

    function clearLive() {
      liveCtx.save();
      liveCtx.setTransform(1, 0, 0, 1, 0, 0);
      liveCtx.clearRect(0, 0, liveCanvas.width, liveCanvas.height);
      liveCtx.restore();
      liveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function redrawAll() {
      rafId = null;
      if (!visible) return;
      resizeCanvas();
      baseCtx.save();
      baseCtx.setTransform(1, 0, 0, 1, 0, 0);
      baseCtx.clearRect(0, 0, baseCanvas.width, baseCanvas.height);
      baseCtx.restore();
      baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      var ids = Object.keys(anchors);
      for (var i = 0; i < ids.length; i++) {
        var aid = ids[i];
        var a = anchors[aid];
        if (!a || !a.strokes.length) continue;
        var qid = aid.slice(-4) === '@ans' ? aid.slice(0, -4) : aid;
        if (hiddenCards[qid]) continue;
        var el = getAnchorElement(aid);
        if (!el) continue;
        var r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (r.bottom < -220 || r.top > vh + 220) continue;
        for (var j = 0; j < a.strokes.length; j++) {
          Surface.prototype.drawStroke.call(drawHelper, baseCtx, a.strokes[j], r.left, r.top);
        }
      }
    }

    function scheduleRedraw() {
      if (!visible || rafId) return;
      rafId = requestAnimationFrame(redrawAll);
    }

    function pushUndo(cmd) {
      undoStack.push(cmd);
      if (undoStack.length > 80) undoStack.shift();
      redoStack = [];
    }

    function distPointToSeg(px, py, x1, y1, x2, y2) {
      var dx = x2 - x1, dy = y2 - y1;
      var lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
      var t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }

    var api = {
      drawing: false,
      activePointerId: null,
      activeMode: null,
      anchor: null,
      currentStroke: null,
      rawPts: [],
      lastPt: null,
      lastMid: null,
      lastEraserPt: null,
      shapeOrigin: null,
      holdTimer: null,
      snappedShape: null,
      erasedSnapshots: null,

      setVisible: function (show) {
        visible = !!show;
        layer.style.display = visible ? '' : 'none';
        if (!visible) {
          penHovering = false;
          document.documentElement.classList.remove('le-pen-capturing');
        }
        if (visible) scheduleRedraw();
      },

      syncFromCache: function () {
        var prefix = WORKBOOK_KEY + '::';
        var suffix = '::page';
        Object.keys(layerCache).forEach(function (k) {
          if (k.indexOf(prefix) === 0 && k.slice(-suffix.length) === suffix) {
            var aid = k.slice(prefix.length, -suffix.length);
            var cached = layerCache[k];
            if (cached && Array.isArray(cached.strokes) && cached.strokes.length) {
              anchors[aid] = { strokes: cached.strokes };
            }
          }
        });
        Object.keys(cardCtrlMap).forEach(function (qid) { cardCtrlMap[qid].refreshDots(); });
        scheduleRedraw();
      },

      cardHasStrokes: function (qid) {
        var a1 = anchors[qid];
        var a2 = anchors[qid + '@ans'];
        return !!((a1 && a1.strokes.length) || (a2 && a2.strokes.length));
      },

      setCardHidden: function (qid, hide) {
        if (hide) hiddenCards[qid] = true;
        else delete hiddenCards[qid];
        scheduleRedraw();
      },

      clearCard: function (qid) {
        var snaps = {};
        var changed = false;
        [qid, qid + '@ans'].forEach(function (aid) {
          if (anchors[aid] && anchors[aid].strokes.length) {
            snaps[aid] = { before: anchors[aid].strokes.map(cloneStroke), after: [] };
            anchors[aid].strokes = [];
            persistAnchor(aid);
            changed = true;
          }
        });
        if (changed) {
          pushUndo({ op: 'multi', map: snaps });
          scheduleRedraw();
        }
      },

      undoForCard: function (qid) {
        for (var i = undoStack.length - 1; i >= 0; i--) {
          var cmd = undoStack[i];
          var hit = (cmd.anchorId && (cmd.anchorId === qid || cmd.anchorId === qid + '@ans')) ||
            (cmd.map && (cmd.map[qid] || cmd.map[qid + '@ans']));
          if (hit) {
            if (i === undoStack.length - 1) return api.undo();
            break;
          }
        }
        return false;
      },

      redrawAll: function () { redrawAll(); },

      scheduleRedraw: scheduleRedraw,

      undo: function () {
        if (!undoStack.length) return false;
        var cmd = undoStack.pop();
        redoStack.push(cmd);
        if (cmd.op === 'add') {
          var a = anchors[cmd.anchorId];
          if (a) {
            var idx = a.strokes.lastIndexOf(cmd.stroke);
            if (idx !== -1) a.strokes.splice(idx, 1);
            persistAnchor(cmd.anchorId);
          }
        } else if (cmd.op === 'multi') {
          Object.keys(cmd.map).forEach(function (aid) {
            ensureAnchor(aid).strokes = cmd.map[aid].before.map(cloneStroke);
            persistAnchor(aid);
          });
        }
        redrawAll();
        return true;
      },

      redo: function () {
        if (!redoStack.length) return false;
        var cmd = redoStack.pop();
        undoStack.push(cmd);
        if (cmd.op === 'add') {
          ensureAnchor(cmd.anchorId).strokes.push(cmd.stroke);
          persistAnchor(cmd.anchorId);
        } else if (cmd.op === 'multi') {
          Object.keys(cmd.map).forEach(function (aid) {
            ensureAnchor(aid).strokes = cmd.map[aid].after.map(cloneStroke);
            persistAnchor(aid);
          });
        }
        redrawAll();
        return true;
      },

      eraseAt: function (cx, cy) {
        var radius = (prefs.eraser.mode === 'pixel') ? 16 : 18;
        var changed = false;
        var ids = Object.keys(anchors);
        for (var i = 0; i < ids.length; i++) {
          var aid = ids[i];
          var a = anchors[aid];
          if (!a || !a.strokes.length) continue;
          var qid = aid.slice(-4) === '@ans' ? aid.slice(0, -4) : aid;
          if (hiddenCards[qid]) continue;
          var el = getAnchorElement(aid);
          if (!el) continue;
          var r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          if (r.bottom < -220 || r.top > vh + 220) continue;
          var lx = cx - r.left, ly = cy - r.top;
          var next = [];
          var hitAnchor = false;
          for (var j = 0; j < a.strokes.length; j++) {
            var s = a.strokes[j];
            if (prefs.eraser.hlOnly && s.t !== 'hl') { next.push(s); continue; }
            var pts = s.p;
            var hit = false;
            if (pts.length === 1) {
              hit = Math.hypot(pts[0][0] - lx, pts[0][1] - ly) <= radius + (s.w || 2);
            } else {
              for (var k = 1; k < pts.length; k++) {
                if (distPointToSeg(lx, ly, pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1]) <= radius + (s.w || 2)) {
                  hit = true; break;
                }
              }
            }
            if (hit) {
              if (!api.erasedSnapshots[aid]) {
                api.erasedSnapshots[aid] = { before: a.strokes.map(cloneStroke), after: null };
              }
              hitAnchor = true;
              changed = true;
            } else {
              next.push(s);
            }
          }
          if (hitAnchor) {
            a.strokes = next;
            api.erasedSnapshots[aid].after = next.map(cloneStroke);
            persistAnchor(aid);
          }
        }
        /* Also erase any legacy ::overlay strokes directly under eraser tip */
        for (var cIdx = 0; cIdx < cards.length; cIdx++) {
          var c = cards[cIdx];
          var q = c.getAttribute('data-qid');
          var ctrl = cardCtrlMap[q];
          if (!ctrl || !ctrl.sOverlay.hasStrokes()) continue;
          var sr = ctrl.stage.getBoundingClientRect();
          if (cx >= sr.left - 18 && cx <= sr.right + 18 && cy >= sr.top - 18 && cy <= sr.bottom + 18) {
            ctrl.sOverlay.mount();
            var ox = (cx - sr.left) * (ctrl.sOverlay.w / Math.max(1, sr.width));
            var oy = (cy - sr.top) * (ctrl.sOverlay.h / Math.max(1, sr.height));
            var oBefore = ctrl.sOverlay.strokes.length;
            ctrl.sOverlay.strokes = ctrl.sOverlay.strokes.filter(function (st) {
              if (prefs.eraser.hlOnly && st.t !== 'hl') return true;
              for (var m = 0; m < st.p.length; m++) {
                var sp = ctrl.sOverlay.toCanvasPt(st.p[m], st);
                if (Math.hypot(sp.x - ox, sp.y - oy) <= 18) return false;
              }
              return true;
            });
            if (ctrl.sOverlay.strokes.length !== oBefore) {
              ctrl.sOverlay.redrawAll();
              ctrl.sOverlay.commitSave();
            }
          }
        }
        if (changed) redrawAll();
      },

      startPointer: function (e) {
        if (!visible || focusState.ctrl) return;
        resizeCanvas();
        closePopover();
        api.drawing = true;
        api.activePointerId = e.pointerId;
        lastActiveSurface = api;
        api.snappedShape = null;
        clearTimeout(api.holdTimer);

        var cx = e.clientX, cy = e.clientY;
        var p = (typeof e.pressure === 'number' && e.pressure > 0 && e.pressure <= 1) ? e.pressure : 0.5;
        var isPenEraser = (e.pointerType === 'pen' && ((e.buttons & 32) || e.button === 5));
        var tool = isPenEraser ? 'eraser' : prefs.tool;
        if (tool === 'lasso') tool = 'pen';

        if (tool === 'eraser') {
          api.activeMode = 'eraser';
          api.erasedSnapshots = {};
          api.lastEraserPt = { x: cx, y: cy };
          api.eraseAt(cx, cy);
          return;
        }

        api.anchor = pickAnchorForPoint(cx, cy, e.target);
        var lx = Math.round((cx - api.anchor.rect.left) * 10) / 10;
        var ly = Math.round((cy - api.anchor.rect.top) * 10) / 10;

        if (tool === 'shape') {
          api.activeMode = 'shape';
          api.shapeOrigin = { cx: cx, cy: cy, lx: lx, ly: ly };
          api.currentStroke = null;
          return;
        }

        api.activeMode = (tool === 'hl') ? 'hl' : 'pen';
        var slot = currentSlot();
        var col = (tool === 'hl') ? prefs.hl.color : slot.color;
        var width = (tool === 'hl') ? prefs.hl.width : slot.width;
        api.currentStroke = {
          v: 2,
          t: api.activeMode,
          c: col,
          w: width,
          p: [[lx, ly, Math.round(p * 100) / 100]]
        };
        api.rawPts = [{ x: cx, y: cy, lx: lx, ly: ly }];
        api.lastPt = { x: cx, y: cy };
        api.lastMid = { x: cx, y: cy };

        clearLive();
        if (api.activeMode === 'pen') {
          liveCtx.save();
          liveCtx.fillStyle = resolveStrokeColor(col, 'page');
          liveCtx.beginPath();
          liveCtx.arc(cx, cy, Math.max(0.7, width * 0.5), 0, Math.PI * 2);
          liveCtx.fill();
          liveCtx.restore();
        }
      },

      movePointer: function (e) {
        if (!api.drawing || e.pointerId !== api.activePointerId) return;
        e.preventDefault();
        var evts = (e.getCoalescedEvents && api.activeMode === 'pen') ? e.getCoalescedEvents() : [e];
        if (!evts || !evts.length) evts = [e];

        if (api.activeMode === 'eraser') {
          api.eraseAt(e.clientX, e.clientY);
          clearLive();
          liveCtx.save();
          liveCtx.strokeStyle = 'rgba(180, 35, 24, 0.72)';
          liveCtx.lineWidth = 1.6;
          liveCtx.beginPath();
          liveCtx.arc(e.clientX, e.clientY, 16, 0, Math.PI * 2);
          liveCtx.stroke();
          liveCtx.restore();
          return;
        }

        if (api.activeMode === 'shape') {
          var o = api.shapeOrigin;
          var rx = e.clientX - api.anchor.rect.left;
          var ry = e.clientY - api.anchor.rect.top;
          var kind = prefs.shape.kind || 'line';
          var ptsLocal = null;
          if (kind === 'line' || kind === 'dashed') {
            var se = snapAngleEndpoint(o.lx, o.ly, rx, ry);
            ptsLocal = [{ x: o.lx, y: o.ly }, { x: se.x, y: se.y }];
          } else if (kind === 'arrow') {
            var ae = snapAngleEndpoint(o.lx, o.ly, rx, ry);
            ptsLocal = buildArrowPoints(o.lx, o.ly, ae.x, ae.y);
          } else if (kind === 'rect') {
            ptsLocal = buildRectPoints(o.lx, o.ly, rx, ry);
          } else if (kind === 'circle') {
            var scx = (o.lx + rx) * 0.5, scy = (o.ly + ry) * 0.5;
            ptsLocal = buildEllipsePoints(scx, scy, Math.max(4, Math.abs(rx - o.lx) * 0.5), Math.max(4, Math.abs(ry - o.ly) * 0.5), 44);
          } else {
            ptsLocal = [{ x: o.lx, y: o.ly }, { x: rx, y: ry }];
          }
          var slotS = currentSlot();
          api.currentStroke = {
            v: 2, t: 'pen', c: slotS.color, w: slotS.width,
            geom: true, dashed: (kind === 'dashed'),
            p: ptsLocal.map(function (pt) { return [Math.round(pt.x * 10) / 10, Math.round(pt.y * 10) / 10, 0.55]; })
          };
          clearLive();
          Surface.prototype.drawStroke.call(drawHelper, liveCtx, api.currentStroke, api.anchor.rect.left, api.anchor.rect.top);
          return;
        }

        for (var i = 0; i < evts.length; i++) {
          var ce = evts[i];
          var cx = ce.clientX, cy = ce.clientY;
          if (Math.hypot(cx - api.lastPt.x, cy - api.lastPt.y) < 1.1) continue;
          var p = (typeof ce.pressure === 'number' && ce.pressure > 0 && ce.pressure <= 1) ? ce.pressure : 0.5;
          var lx = Math.round((cx - api.anchor.rect.left) * 10) / 10;
          var ly = Math.round((cy - api.anchor.rect.top) * 10) / 10;
          api.currentStroke.p.push([lx, ly, Math.round(p * 100) / 100]);
          api.rawPts.push({ x: cx, y: cy, lx: lx, ly: ly });

          if (api.activeMode === 'hl') {
            clearLive();
            Surface.prototype.drawStroke.call(drawHelper, liveCtx, api.currentStroke, api.anchor.rect.left, api.anchor.rect.top);
          } else {
            var midX = (api.lastPt.x + cx) * 0.5;
            var midY = (api.lastPt.y + cy) * 0.5;
            liveCtx.save();
            liveCtx.lineCap = 'round';
            liveCtx.lineJoin = 'round';
            liveCtx.strokeStyle = resolveStrokeColor(api.currentStroke.c, 'page');
            liveCtx.lineWidth = Math.max(1.0, api.currentStroke.w);
            liveCtx.beginPath();
            liveCtx.moveTo(api.lastMid.x, api.lastMid.y);
            liveCtx.quadraticCurveTo(api.lastPt.x, api.lastPt.y, midX, midY);
            liveCtx.stroke();
            liveCtx.restore();
            api.lastMid = { x: midX, y: midY };
          }
          api.lastPt = { x: cx, y: cy };
        }
      },

      endPointer: function (e) {
        if (!api.drawing || (e && e.pointerId !== api.activePointerId)) return;
        api.drawing = false;
        api.activePointerId = null;
        clearTimeout(api.holdTimer);
        var mode = api.activeMode;
        api.activeMode = null;
        clearLive();

        if (mode === 'eraser') {
          if (api.erasedSnapshots && Object.keys(api.erasedSnapshots).length) {
            pushUndo({ op: 'multi', map: api.erasedSnapshots });
          }
          api.erasedSnapshots = null;
          if (prefs.eraser.autoReturn && prefs.tool === 'eraser') {
            prefs.tool = prevDrawTool || 'pen';
            savePrefs(); syncDockUI();
          }
          return;
        }

        var committed = api.currentStroke;
        var anc = api.anchor;
        api.currentStroke = null;
        api.anchor = null;
        if (!committed || !anc || !committed.p || !committed.p.length) return;

        if (mode === 'hl' && prefs.hl.straightLine && api.rawPts.length >= 3) {
          var hs = api.rawPts[0], he = api.rawPts[api.rawPts.length - 1];
          if (Math.hypot(he.lx - hs.lx, he.ly - hs.ly) > 22) {
            var sn = snapAngleEndpoint(hs.lx, hs.ly, he.lx, he.ly);
            committed.geom = true;
            committed.p = [
              [Math.round(hs.lx * 10) / 10, Math.round(hs.ly * 10) / 10, 0.5],
              [Math.round(sn.x * 10) / 10, Math.round(sn.y * 10) / 10, 0.5]
            ];
          }
        }

        ensureAnchor(anc.id).strokes.push(committed);
        pushUndo({ op: 'add', anchorId: anc.id, stroke: committed });
        persistAnchor(anc.id);
        redrawAll();
        if (penHovering) setPenHoverCapture(true);
      },

      cancelActive: function () {
        if (!api.drawing) return;
        api.drawing = false;
        api.activePointerId = null;
        api.activeMode = null;
        api.currentStroke = null;
        api.anchor = null;
        clearLive();
      },

      insertEngineeringStamp: function (st) {
        var cx = window.innerWidth * 0.5;
        var cy = window.innerHeight * 0.45;
        var anc = pickAnchorForPoint(cx, cy, document.body);
        var ox = Math.round((cx - anc.rect.left) * 10) / 10;
        var oy = Math.round((cy - anc.rect.top) * 10) / 10;
        var slot = currentSlot();
        var stroke = { v: 2, t: 'pen', c: slot.color, w: slot.width, geom: true, p: [[ox - 40, oy, 0.5], [ox + 40, oy, 0.5]] };
        ensureAnchor(anc.id).strokes.push(stroke);
        pushUndo({ op: 'add', anchorId: anc.id, stroke: stroke });
        persistAnchor(anc.id);
        redrawAll();
        showToast('已插入图元到当前页面');
      }
    };

    /* Global capture listeners: triple-lock against Android WebView scroll during Stylo writing,
       while keeping 100% native 120Hz finger scrolling! */
    var penHovering = false;
    var penHoverTimer = null;

    function setPenHoverCapture(active) {
      penHovering = !!active;
      document.documentElement.classList.toggle('le-pen-capturing', penHovering);
      clearTimeout(penHoverTimer);
      if (penHovering) {
        penHoverTimer = setTimeout(function () {
          if (!api.drawing) {
            penHovering = false;
            document.documentElement.classList.remove('le-pen-capturing');
          }
        }, 450);
      }
    }

    function handlePenHover(e) {
      if (e.pointerType !== 'pen') return;
      if (!visible || focusState.ctrl) {
        if (penHovering) setPenHoverCapture(false);
        return;
      }
      if (api.drawing) return;
      if (isInteractive(e.target)) {
        if (penHovering) setPenHoverCapture(false);
      } else {
        setPenHoverCapture(true);
      }
    }
    window.addEventListener('pointerover', handlePenHover, true);
    window.addEventListener('pointermove', handlePenHover, true);
    window.addEventListener('pointerout', function (e) {
      if (e.pointerType === 'pen' && !api.drawing && (!e.relatedTarget || e.relatedTarget === document.documentElement)) {
        setPenHoverCapture(false);
      }
    }, true);
    document.addEventListener('pointerleave', function (e) {
      if (e.pointerType === 'pen' && !api.drawing) setPenHoverCapture(false);
    });

    window.addEventListener('pointerdown', function (e) {
      if (!visible || focusState.ctrl) return;
      /* Finger touch in penOnly mode: immediately release pen hover capture so 120Hz native scroll is untouched */
      if (e.pointerType === 'touch' && prefs.penOnly) {
        if (penHovering) setPenHoverCapture(false);
        return;
      }
      if (isInteractive(e.target)) {
        if (e.pointerType === 'pen' && penHovering) setPenHoverCapture(false);
        return;
      }
      var accept = (e.pointerType === 'pen') ||
        (e.pointerType === 'mouse' && e.button === 0 && !prefs.penOnly) ||
        (e.pointerType === 'touch' && !prefs.penOnly);
      if (!accept) return;
      if (e.pointerType === 'pen') setPenHoverCapture(true);
      e.preventDefault();
      api.startPointer(e);
    }, true);

    window.addEventListener('touchstart', function (e) {
      if (!visible || focusState.ctrl) return;
      if (e.touches.length >= 2) {
        api.cancelActive();
        return;
      }
      if (isInteractive(e.target)) return;
      var t0 = e.touches[0];
      if (api.drawing || penHovering || (t0 && t0.touchType === 'stylus')) {
        e.preventDefault();
      } else if (!prefs.penOnly && e.touches.length === 1) {
        e.preventDefault();
      }
    }, { passive: false, capture: true });

    window.addEventListener('touchmove', function (e) {
      if (!visible || focusState.ctrl) return;
      if (e.touches.length >= 2) {
        if (api.drawing && !penHovering) api.cancelActive();
        return;
      }
      if (api.drawing || penHovering) {
        e.preventDefault();
      }
    }, { passive: false, capture: true });

    window.addEventListener('scroll', scheduleRedraw, { passive: true });
    window.addEventListener('resize', function () { resizeCanvas(); scheduleRedraw(); });
    document.addEventListener('toggle', function () { scheduleRedraw(); }, true);
    document.addEventListener('change', function (e) {
      if (e.target && (e.target.name === 'path' || e.target.type === 'radio' || e.target.classList.contains('done-check') || e.target.classList.contains('wrong-check'))) {
        requestAnimationFrame(scheduleRedraw);
      }
    }, true);
    document.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('.filter-btn, .tab-label, summary')) {
        requestAnimationFrame(scheduleRedraw);
      }
    }, true);

    return api;
  })();
  window.__lePageInk = pageInk;

  /* 11. Lazy IntersectionObserver Canvas Hydration */
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var qid = entry.target.getAttribute('data-qid');
        var ctrl = cardCtrlMap[qid];
        if (!ctrl || focusState.ctrl === ctrl) return;
        if (entry.isIntersecting) {
          if (ctrl.sOverlay.hasStrokes()) ctrl.sOverlay.mount();
          if (ctrl.wrongPanel.classList.contains('is-open')) ctrl.sWrong.mount();
        } else {
          ctrl.sOverlay.unmount();
          ctrl.sScratch.unmount();
          ctrl.sWrong.unmount();
        }
      });
    }, { rootMargin: '650px 0px' });
    cards.forEach(function (card) { io.observe(card); });
  }

  loadAllWorkbookLayers(function () {
    if (window.__lePageInk) window.__lePageInk.syncFromCache();
    Object.keys(cardCtrlMap).forEach(function (qid) {
      var ctrl = cardCtrlMap[qid];
      ctrl.sOverlay.syncFromCache();
      ctrl.sScratch.syncFromCache();
      ctrl.sWrong.syncFromCache();
      var wc = ctrl.card.querySelector('.wrong-check');
      if (wc && wc.checked && ctrl.sWrong.hasStrokes()) {
        ctrl.wrongPanel.classList.add('is-open');
        ctrl.btnWrongNote.classList.add('is-active');
      }
      var rect = ctrl.card.getBoundingClientRect();
      if (rect.bottom > -500 && rect.top < window.innerHeight + 500) {
        if (ctrl.sOverlay.hasStrokes()) ctrl.sOverlay.mount();
        if (ctrl.wrongPanel.classList.contains('is-open')) ctrl.sWrong.mount();
      }
    });
  });

  var resizeRaf = null;
  window.addEventListener('resize', function () {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(function () {
      if (focusState.ctrl) updateFocusPromptSizer(true);
      Object.keys(surfaces).forEach(function (k) { if (surfaces[k].canvas) surfaces[k].resizeIfNeeded(true); });
      clampDockToViewport();
    });
  });

  /* 12. Flagship Draggable Magnet Studio Dock + Contextual Tool Popover */
  var dock = document.createElement('div');
  dock.className = 'ink-dock' + (prefs.dockOrient === 'vertical' ? ' vertical' : '') + (prefs.collapsed ? ' collapsed' : '');
  dock.setAttribute('role', 'toolbar');
  dock.setAttribute('aria-label', '旗舰手写笔工具栏');

  dock.innerHTML =
    '<button type="button" class="ink-dock-fab" title="展开旗舰手写笔盒">🖋️</button>' +
    '<div class="dock-body">' +
      '<span class="dock-grip" title="按住拖动笔盒（拖至左右贴边自动竖放，拖至上下贴边自动横放）">⋮⋮</span>' +
      '<button type="button" class="pen-slot-btn" data-slot="0" title="笔槽 1（再次点击调颜色/粗细）"><i class="pen-slot-nib"></i><span class="pen-slot-tag"></span></button>' +
      '<button type="button" class="pen-slot-btn" data-slot="1" title="笔槽 2（再次点击调颜色/粗细）"><i class="pen-slot-nib"></i><span class="pen-slot-tag"></span></button>' +
      '<button type="button" class="pen-slot-btn" data-slot="2" title="笔槽 3（再次点击调颜色/粗细）"><i class="pen-slot-nib"></i><span class="pen-slot-tag"></span></button>' +
      '<button type="button" class="dock-btn" data-tool="hl" title="荧光笔（再次点击调颜色与直尺拉直）">🖍️</button>' +
      '<button type="button" class="dock-btn" data-tool="eraser" title="橡皮擦（再次点击切换整笔擦/局部精擦/自动切回）">🧹</button>' +
      '<button type="button" class="dock-btn" data-tool="lasso" title="套索工具（圈选拖动、批量改色、复制、删除）">〰️</button>' +
      '<button type="button" class="dock-btn" data-tool="shape" title="图形与工科印章（直线/箭头/矩形/圆/坐标系/波特图/运放）">📐</button>' +
      '<span class="dock-sep"></span>' +
      '<button type="button" class="dock-btn" data-act="undo" title="撤销（支持双指轻点）">↩</button>' +
      '<button type="button" class="dock-btn" data-act="redo" title="重做（支持三指轻点）">↪</button>' +
      '<button type="button" class="dock-btn" data-act="mode" title="切换仅笔写防误触 / 手指鼠标可写"></button>' +
      '<button type="button" class="dock-btn" data-act="theme" title="切换日间暖纸 / 夜间护眼暗色"></button>' +
      '<button type="button" class="dock-btn" data-act="orient" title="切换笔盒横放 / 竖放"></button>' +
      '<button type="button" class="dock-btn" data-act="collapse" title="收起笔盒">✕</button>' +
    '</div>';
  document.body.appendChild(dock);

  var popover = document.createElement('div');
  popover.className = 'dock-popover';
  document.body.appendChild(popover);
  var openPopKind = null;

  function closePopover() {
    openPopKind = null;
    popover.classList.remove('open');
  }

  function positionPopover() {
    var dr = dock.getBoundingClientRect();
    var pw = Math.min(288, window.innerWidth - 24);
    var ph = popover.offsetHeight || 280;
    if (prefs.dockOrient === 'vertical') {
      var spaceLeft = dr.left;
      var spaceRight = window.innerWidth - dr.right;
      var leftV = (spaceLeft >= spaceRight)
        ? Math.max(10, dr.left - pw - 10)
        : Math.min(window.innerWidth - pw - 10, dr.right + 10);
      var topV = Math.max(12, Math.min(window.innerHeight - ph - 12, dr.top + dr.height * 0.5 - ph * 0.5));
      popover.style.left = leftV + 'px';
      popover.style.top = topV + 'px';
      popover.style.bottom = 'auto';
      return;
    }
    var left = Math.max(12, Math.min(window.innerWidth - pw - 12, dr.left + dr.width * 0.5 - pw * 0.5));
    popover.style.left = left + 'px';
    if (dr.top > ph + 20) {
      popover.style.top = 'auto';
      popover.style.bottom = (window.innerHeight - dr.top + 10) + 'px';
    } else {
      popover.style.bottom = 'auto';
      popover.style.top = Math.min(window.innerHeight - ph - 12, dr.bottom + 10) + 'px';
    }
  }

  function openPopover(kind) {
    if (openPopKind === kind) { closePopover(); return; }
    openPopKind = kind;
    if (kind === 'pen') {
      var sl = currentSlot();
      popover.innerHTML =
        '<div class="pop-title"><span>🖊️ 笔槽 ' + (prefs.activeSlot + 1) + ' 精调</span><span style="font-weight:600;color:var(--muted)">' + sl.width.toFixed(1) + ' px</span></div>' +
        '<div class="pop-swatches">' + PEN_COLORS.map(function (c) {
          return '<button type="button" class="dock-swatch ' + (sl.color === c.color ? 'active' : '') + '" data-pcol="' + c.color + '" title="' + c.label + '" style="background:' + c.color + '"></button>';
        }).join('') + '</div>' +
        '<div class="pop-slider-row"><span>粗细</span><input type="range" min="1.2" max="5.5" step="0.1" value="' + sl.width + '" data-pw="1" /></div>' +
        '<label class="pop-toggle"><span>✨ 一笔成形（停笔规整直线/圆/矩形）</span><input type="checkbox" data-ptog="holdSnap" ' + (prefs.holdSnap ? 'checked' : '') + ' /></label>' +
        '<label class="pop-toggle"><span>✌️ 双指撤销 / 三指重做手势</span><input type="checkbox" data-ptog="fingerGestures" ' + (prefs.fingerGestures ? 'checked' : '') + ' /></label>';
    } else if (kind === 'hl') {
      popover.innerHTML =
        '<div class="pop-title"><span>🖍️ 荧光笔设置</span><span style="font-weight:600;color:var(--muted)">不遮底字</span></div>' +
        '<div class="pop-swatches">' + HL_COLORS.map(function (c) {
          return '<button type="button" class="dock-swatch ' + (prefs.hl.color === c.color ? 'active' : '') + '" data-hlcol="' + c.color + '" title="' + c.label + '" style="background:' + c.color + '"></button>';
        }).join('') + '</div>' +
        '<div class="pop-slider-row"><span>宽度</span><input type="range" min="3" max="9" step="0.5" value="' + prefs.hl.width + '" data-hlw="1" /></div>' +
        '<label class="pop-toggle"><span>📏 荧光笔自动拉直（GoodNotes 同款）</span><input type="checkbox" data-hltog="straightLine" ' + (prefs.hl.straightLine ? 'checked' : '') + ' /></label>';
    } else if (kind === 'eraser') {
      popover.innerHTML =
        '<div class="pop-title"><span>🧹 橡皮擦设置</span></div>' +
        '<div class="pop-row">' +
          '<button type="button" class="pop-seg ' + (prefs.eraser.mode === 'stroke' ? 'active' : '') + '" data-emode="stroke">整笔擦（快）</button>' +
          '<button type="button" class="pop-seg ' + (prefs.eraser.mode === 'partial' ? 'active' : '') + '" data-emode="partial">局部精准擦</button>' +
        '</div>' +
        '<label class="pop-toggle"><span>⚡ 擦完自动切回画笔（高效）</span><input type="checkbox" data-etog="autoReturn" ' + (prefs.eraser.autoReturn ? 'checked' : '') + ' /></label>' +
        '<label class="pop-toggle"><span>🖍️ 仅擦除荧光笔（保留推导字迹）</span><input type="checkbox" data-etog="hlOnly" ' + (prefs.eraser.hlOnly ? 'checked' : '') + ' /></label>';
    } else if (kind === 'shape') {
      var sk = prefs.shape.kind;
      popover.innerHTML =
        '<div class="pop-title"><span>📐 图形绘制 &amp; 工科印章</span></div>' +
        '<div class="pop-row">' +
          '<button type="button" class="pop-seg ' + (sk === 'line' ? 'active' : '') + '" data-sk="line">／ 直线</button>' +
          '<button type="button" class="pop-seg ' + (sk === 'arrow' ? 'active' : '') + '" data-sk="arrow">↗ 箭头</button>' +
          '<button type="button" class="pop-seg ' + (sk === 'dashed' ? 'active' : '') + '" data-sk="dashed">┄ 虚线</button>' +
        '</div>' +
        '<div class="pop-row">' +
          '<button type="button" class="pop-seg ' + (sk === 'rect' ? 'active' : '') + '" data-sk="rect">▭ 矩形</button>' +
          '<button type="button" class="pop-seg ' + (sk === 'circle' ? 'active' : '') + '" data-sk="circle">◯ 圆/椭圆</button>' +
        '</div>' +
        '<div class="pop-title" style="margin-top:4px;font-size:0.78rem"><span>⚡ 一键插入工科矢量图元（插入至最近画板）</span></div>' +
        '<div class="pop-row">' +
          '<button type="button" class="pop-seg" data-stamp="axes">📈 坐标系</button>' +
          '<button type="button" class="pop-seg" data-stamp="bode">📊 波特图</button>' +
        '</div>' +
        '<div class="pop-row">' +
          '<button type="button" class="pop-seg" data-stamp="opamp">🔺 运放符号</button>' +
          '<button type="button" class="pop-seg" data-stamp="gnd">⚡ 电源/接地</button>' +
        '</div>';
    }
    popover.classList.add('open');
    positionPopover();
  }

  popover.addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-pcol')) {
      currentSlot().color = btn.getAttribute('data-pcol');
      savePrefs(); syncDockUI(); openPopKind = null; openPopover('pen');
    } else if (btn.hasAttribute('data-hlcol')) {
      prefs.hl.color = btn.getAttribute('data-hlcol');
      savePrefs(); syncDockUI(); openPopKind = null; openPopover('hl');
    } else if (btn.hasAttribute('data-emode')) {
      prefs.eraser.mode = btn.getAttribute('data-emode');
      savePrefs(); openPopKind = null; openPopover('eraser');
    } else if (btn.hasAttribute('data-sk')) {
      prefs.shape.kind = btn.getAttribute('data-sk');
      prefs.tool = 'shape';
      savePrefs(); syncDockUI(); openPopKind = null; openPopover('shape');
    } else if (btn.hasAttribute('data-stamp')) {
      var st = btn.getAttribute('data-stamp');
      var targetSurf = lastActiveSurface || (focusState.ctrl && focusState.ctrl.sScratch);
      if (targetSurf) {
        targetSurf.insertEngineeringStamp(st);
        closePopover();
      } else {
        showToast('请先进入「⛶ 专注」或在题目画板上落笔后再插入图元');
      }
    }
  });

  popover.addEventListener('input', function (e) {
    var t = e.target;
    if (t.hasAttribute('data-pw')) {
      currentSlot().width = parseFloat(t.value);
      savePrefs(); syncDockUI();
      var span = popover.querySelector('.pop-title span:last-child');
      if (span) span.textContent = currentSlot().width.toFixed(1) + ' px';
    } else if (t.hasAttribute('data-hlw')) {
      prefs.hl.width = parseFloat(t.value);
      savePrefs();
    } else if (t.hasAttribute('data-ptog')) {
      prefs[t.getAttribute('data-ptog')] = t.checked;
      savePrefs();
    } else if (t.hasAttribute('data-hltog')) {
      prefs.hl[t.getAttribute('data-hltog')] = t.checked;
      savePrefs();
    } else if (t.hasAttribute('data-etog')) {
      prefs.eraser[t.getAttribute('data-etog')] = t.checked;
      savePrefs();
    }
  });

  document.addEventListener('pointerdown', function (e) {
    if (openPopKind && !popover.contains(e.target) && !dock.contains(e.target)) closePopover();
  });

  /* Draggable dock grip + magnetic edge-snap horizontal/vertical switching */
  function clampDockToViewport() {
    if (!prefs.dockPos) return;
    var r = dock.getBoundingClientRect();
    var left = Math.max(8, Math.min(window.innerWidth - r.width - 8, prefs.dockPos.left));
    var top = Math.max(8, Math.min(window.innerHeight - r.height - 8, prefs.dockPos.top));
    dock.style.left = left + 'px';
    dock.style.top = top + 'px';
    dock.style.right = 'auto';
    dock.style.bottom = 'auto';
    prefs.dockPos = { left: Math.round(left), top: Math.round(top) };
  }
  if (prefs.dockPos) requestAnimationFrame(clampDockToViewport);

  var grip = dock.querySelector('.dock-grip');
  var dockFab = dock.querySelector('.ink-dock-fab');
  var dragDock = null;
  var suppressFabClick = false;

  function startDockDrag(handleEl, isFab, e) {
    if (e.button && e.button !== 0) return;
    if (!isFab) e.preventDefault();
    closePopover();
    var r = dock.getBoundingClientRect();
    dragDock = {
      id: e.pointerId,
      isFab: isFab,
      ox: e.clientX - r.left,
      oy: e.clientY - r.top,
      startX: e.clientX,
      startY: e.clientY,
      moved: false
    };
    try { handleEl.setPointerCapture(e.pointerId); } catch (err) {}
  }

  function moveDockDrag(e) {
    if (!dragDock || e.pointerId !== dragDock.id) return;
    if (!dragDock.moved) {
      if (Math.hypot(e.clientX - dragDock.startX, e.clientY - dragDock.startY) <= 6) return;
      dragDock.moved = true;
    }
    e.preventDefault();
    var r = dock.getBoundingClientRect();
    var left = Math.max(8, Math.min(window.innerWidth - r.width - 8, e.clientX - dragDock.ox));
    var top = Math.max(8, Math.min(window.innerHeight - r.height - 8, e.clientY - dragDock.oy));
    dock.style.left = left + 'px';
    dock.style.top = top + 'px';
    dock.style.right = 'auto';
    dock.style.bottom = 'auto';
    prefs.dockPos = { left: Math.round(left), top: Math.round(top) };
  }

  function finishDockDrag(e) {
    if (!dragDock || e.pointerId !== dragDock.id) return;
    var didMove = dragDock.moved;
    var wasFab = dragDock.isFab;
    dragDock = null;
    if (wasFab) {
      if (didMove) {
        suppressFabClick = true;
        setTimeout(function () { suppressFabClick = false; }, 260);
        clampDockToViewport();
        savePrefs();
      }
      return;
    }
    if (didMove) {
      var r = dock.getBoundingClientRect();
      var distLeft = r.left;
      var distRight = window.innerWidth - r.right;
      var distTop = r.top;
      var distBottom = window.innerHeight - r.bottom;
      var minH = Math.min(distLeft, distRight);
      var minV = Math.min(distTop, distBottom);
      var snapThreshold = 34;
      if (minH <= snapThreshold && minH < minV) {
        prefs.dockOrient = 'vertical';
        dock.classList.add('vertical');
        syncDockUI();
        var nr = dock.getBoundingClientRect();
        var snapLeft = (distLeft <= distRight) ? 10 : Math.max(8, window.innerWidth - nr.width - 10);
        var snapTop = Math.max(10, Math.min(window.innerHeight - nr.height - 10, r.top));
        prefs.dockPos = { left: Math.round(snapLeft), top: Math.round(snapTop) };
        clampDockToViewport();
      } else if (minV <= snapThreshold && minV <= minH) {
        prefs.dockOrient = 'horizontal';
        dock.classList.remove('vertical');
        syncDockUI();
        var hr = dock.getBoundingClientRect();
        var snapTopH = (distTop <= distBottom) ? 10 : Math.max(8, window.innerHeight - hr.height - 10);
        var snapLeftH = Math.max(10, Math.min(window.innerWidth - hr.width - 10, r.left));
        prefs.dockPos = { left: Math.round(snapLeftH), top: Math.round(snapTopH) };
        clampDockToViewport();
      } else {
        clampDockToViewport();
      }
    }
    savePrefs();
  }

  grip.addEventListener('pointerdown', function (e) { startDockDrag(grip, false, e); });
  grip.addEventListener('pointermove', moveDockDrag);
  grip.addEventListener('pointerup', finishDockDrag);
  grip.addEventListener('pointercancel', finishDockDrag);

  dockFab.addEventListener('pointerdown', function (e) { startDockDrag(dockFab, true, e); });
  dockFab.addEventListener('pointermove', moveDockDrag);
  dockFab.addEventListener('pointerup', finishDockDrag);
  dockFab.addEventListener('pointercancel', finishDockDrag);

  function syncDockUI() {
    var isVertical = (prefs.dockOrient === 'vertical');
    dock.classList.toggle('vertical', isVertical);
    dock.querySelectorAll('.pen-slot-btn').forEach(function (b) {
      var idx = parseInt(b.getAttribute('data-slot'), 10);
      var sl = prefs.slots[idx];
      var isAct = (prefs.tool === 'pen' && prefs.activeSlot === idx);
      b.classList.toggle('active', isAct);
      var nib = b.querySelector('.pen-slot-nib');
      var sz = Math.round(Math.max(10, Math.min(20, 7 + sl.width * 2.4)));
      nib.style.width = sz + 'px';
      nib.style.height = sz + 'px';
      nib.style.background = sl.color;
      b.querySelector('.pen-slot-tag').textContent = sl.width.toFixed(1);
    });
    dock.querySelectorAll('[data-tool]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tool') === prefs.tool);
    });
    var hlBtn = dock.querySelector('[data-tool="hl"]');
    if (hlBtn) hlBtn.style.borderBottom = '3px solid ' + prefs.hl.color;
    var modeBtn = dock.querySelector('[data-act="mode"]');
    if (modeBtn) {
      modeBtn.textContent = isVertical
        ? (prefs.penOnly ? '🖊️' : '👆')
        : (prefs.penOnly ? '🖊️ 仅笔' : '👆 触控');
      modeBtn.className = 'dock-btn ' + (prefs.penOnly ? 'mode-pen' : 'mode-all');
    }
    var themeBtn = dock.querySelector('[data-act="theme"]');
    if (themeBtn) themeBtn.textContent = prefs.dark ? '☀️' : '🌙';
    var orientBtn = dock.querySelector('[data-act="orient"]');
    if (orientBtn) {
      orientBtn.textContent = isVertical ? '⇔' : '⇕';
      orientBtn.title = isVertical ? '切换笔盒横放' : '切换笔盒竖放';
    }
    updateCaptureClasses();
  }

  dockFab.addEventListener('click', function (e) {
    if (suppressFabClick) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    prefs.collapsed = false;
    dock.classList.remove('collapsed');
    savePrefs();
    clampDockToViewport();
  });

  dock.querySelector('.dock-body').addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-slot')) {
      var idx = parseInt(btn.getAttribute('data-slot'), 10);
      var already = (prefs.tool === 'pen' && prefs.activeSlot === idx);
      prefs.tool = 'pen';
      prevDrawTool = 'pen';
      prefs.activeSlot = idx;
      savePrefs(); syncDockUI();
      if (already) openPopover('pen');
      else closePopover();
    } else if (btn.hasAttribute('data-tool')) {
      var tl = btn.getAttribute('data-tool');
      var same = (prefs.tool === tl);
      if (tl !== 'eraser' && tl !== 'lasso') prevDrawTool = tl;
      prefs.tool = tl;
      if (tl !== 'lasso' && activeLassoSurface) activeLassoSurface.clearSelection();
      savePrefs(); syncDockUI();
      if (tl === 'shape' || (same && (tl === 'hl' || tl === 'eraser'))) openPopover(tl);
      else closePopover();
      if (tl === 'lasso' && !same) showToast('〰️ 套索：圈选笔记后可拖动、改色、复制或删除');
    } else if (btn.hasAttribute('data-act')) {
      var act = btn.getAttribute('data-act');
      closePopover();
      if (act === 'mode') {
        prefs.penOnly = !prefs.penOnly;
        savePrefs(); syncDockUI();
        showToast(prefs.penOnly ? '已开启防误触：一加手写笔直接写，手指滑动翻页' : '已开启触控/鼠标书写模式');
      } else if (act === 'undo') {
        if (lastActiveSurface && lastActiveSurface.undo()) showToast('已撤销');
      } else if (act === 'redo') {
        if (lastActiveSurface && lastActiveSurface.redo()) showToast('已重做');
      } else if (act === 'theme') {
        document.documentElement.classList.add('theme-switching');
        prefs.dark = !prefs.dark;
        if (prefs.dark) document.documentElement.setAttribute('data-theme', 'dark');
        else document.documentElement.removeAttribute('data-theme');
        savePrefs(); syncDockUI();
        Object.keys(surfaces).forEach(function (k) { if (surfaces[k].canvas) surfaces[k].redrawAll(); });
        if (window.__lePageInk) window.__lePageInk.redrawAll();
        requestAnimationFrame(function () { document.documentElement.classList.remove('theme-switching'); });
      } else if (act === 'orient') {
        var prevRect = dock.getBoundingClientRect();
        prefs.dockOrient = (prefs.dockOrient === 'vertical') ? 'horizontal' : 'vertical';
        syncDockUI();
        var nextRect = dock.getBoundingClientRect();
        if (prefs.dockPos) {
          var nextLeft = Math.max(8, Math.min(window.innerWidth - nextRect.width - 8, prevRect.left));
          var nextTop = Math.max(8, Math.min(window.innerHeight - nextRect.height - 8, prevRect.top));
          prefs.dockPos = { left: Math.round(nextLeft), top: Math.round(nextTop) };
          clampDockToViewport();
        }
        savePrefs();
        showToast(prefs.dockOrient === 'vertical' ? '笔盒已切换为竖放' : '笔盒已切换为横放');
      } else if (act === 'collapse') {
        prefs.collapsed = true;
        dock.classList.add('collapsed');
        savePrefs();
      }
    }
  });
  syncDockUI();

  /* 13. Full Backup Export/Import in #sync-panel */
  var syncPanel = document.getElementById('sync-panel');
  if (syncPanel) {
    var actionsRow = syncPanel.querySelector('.progress-actions');
    if (actionsRow) {
      var btnExportFull = document.createElement('button');
      btnExportFull.type = 'button';
      btnExportFull.className = 'action-btn primary';
      btnExportFull.textContent = '🖋️ 导出含手写与错因完整备份';

      var btnImportFull = document.createElement('button');
      btnImportFull.type = 'button';
      btnImportFull.className = 'action-btn';
      btnImportFull.textContent = '📂 导入完整备份(.json)';

      var fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = '.json,application/json';
      fileInput.style.display = 'none';

      actionsRow.appendChild(btnExportFull);
      actionsRow.appendChild(btnImportFull);
      syncPanel.appendChild(fileInput);

      btnExportFull.addEventListener('click', function () {
        var prog = null;
        try { prog = JSON.parse(localStorage.getItem(WORKBOOK_KEY) || 'null'); } catch (e) {}
        var payload = {
          schema: 'learn_everything_full_backup_v1',
          workbookKey: WORKBOOK_KEY,
          exportedAt: new Date().toISOString(),
          progress: prog,
          wrongMeta: wrongMeta,
          inkLayers: layerCache
        };
        var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = WORKBOOK_KEY + '_full_studio_backup.json';
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 1200);
        showToast('✅ 已导出含进度、错因与全部手写笔记的完整备份');
      });

      btnImportFull.addEventListener('click', function () { fileInput.click(); });
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function () {
          try {
            var data = JSON.parse(String(reader.result || ''));
            if (data.progress && typeof data.progress === 'object') {
              try { localStorage.setItem(WORKBOOK_KEY, JSON.stringify(data.progress)); } catch (e) {}
            }
            if (data.wrongMeta && typeof data.wrongMeta === 'object') {
              wrongMeta = data.wrongMeta;
              saveWrongMeta();
            }
            if (data.inkLayers && typeof data.inkLayers === 'object') {
              Object.keys(data.inkLayers).forEach(function (k) { persistLayer(k, data.inkLayers[k]); });
            }
            showToast('✅ 完整备份已导入，正在刷新页面同步...');
            setTimeout(function () { location.reload(); }, 600);
          } catch (err) {
            showToast('❌ 备份文件格式无效');
          }
        };
        reader.readAsText(f);
        fileInput.value = '';
      });
    }
  }

  /* 14. Universal Click-to-Zoom Lightbox */
  if (!document.querySelector('.fig-lightbox')) {
    var lb = document.createElement('div');
    lb.className = 'fig-lightbox';
    lb.setAttribute('role', 'dialog');
    lb.setAttribute('aria-modal', 'true');
    lb.innerHTML =
      '<button type="button" class="fig-lightbox-close" aria-label="关闭放大图">✕ 关闭</button>' +
      '<div class="fig-lightbox-stage"></div>' +
      '<div class="fig-lightbox-cap"></div>';
    document.body.appendChild(lb);
    var lbStage = lb.querySelector('.fig-lightbox-stage');
    var lbCap = lb.querySelector('.fig-lightbox-cap');
    var lbClose = lb.querySelector('.fig-lightbox-close');
    function closeLb() { lb.classList.remove('open'); lbStage.innerHTML = ''; }
    lb.addEventListener('click', function (e) { if (e.target === lb || e.target === lbClose) closeLb(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && lb.classList.contains('open')) closeLb(); });
    document.querySelectorAll('.pdf-fig img, .pdf-fig svg, .fig-box svg, .ans-fig svg').forEach(function (el) {
      el.setAttribute('title', '手指轻点放大查看高清原图');
      el.addEventListener('click', function () {
        if (!prefs.penOnly || focusState.ctrl) return;
        lbStage.innerHTML = '';
        var clone = el.cloneNode(true);
        clone.removeAttribute('style');
        clone.removeAttribute('width');
        clone.removeAttribute('height');
        lbStage.appendChild(clone);
        var fig = el.closest('figure');
        var cap = fig && fig.querySelector('figcaption');
        lbCap.textContent = cap ? cap.textContent : (el.getAttribute('alt') || el.getAttribute('aria-label') || '点击背景或按 Esc 关闭');
        lb.classList.add('open');
      });
    });
  }
})();
