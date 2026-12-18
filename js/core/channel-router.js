// ============================================================================
// ChannelRouter: lays out all cable channels of a tabletop together, around
// everything else milled into it and around each other.
//
// Each channel starts at its source node ({x, y, dir}) and may end at any of
// several target nodes (a T-slot's two entry points, a cable pocket's four
// sides): the router picks whichever routes best. A route is found by A* on
// a square grid (GRID mm) moving in 8 directions (axis and 45 deg):
//   - it leaves the source straight along the source's own direction and
//     arrives at the target straight against the target's direction, each
//     for at least MIN_LEG;
//   - every joint turns by at most 90 deg (a sharper one can't be offset
//     into a clean groove), and every leg between two turns is at least
//     MIN_LEG long, so two turns never pile up into a hairpin;
//   - each turn costs extra, so the route has few, long legs.
// The grid route is then lined up exactly with the source and target (its
// first leg moved onto the line through the source, its last onto the line
// through the target) and its corners rounded (up to MAX_CORNER_RADIUS) by
// Geo.groovePolyline; a corner's radius is reduced where the arc would cut
// into a keep-out area (an arc cuts inside the polyline's own corner).
//
// Keep-out, measured from the channel's own edge:
//   - the tabletop's outline: hard, never closer than EDGE_CLEAR;
//   - other milled features (the obstacles passed in) and channels already
//     laid out: OBSTACLE_CLEAR / CHANNEL_CLEAR. These are soft: crossing one
//     costs SOFT_COST per mm, so the route goes around whenever it can at
//     all, and a channel still exists when it can't.
//   - grooves a channel may pass under (the crossings passed in: the light's
//     groove, see Layers' channelCrossing): CROSS_COST per mm within the
//     same clearance (CROSS_SLANT_COST more per mm for a diagonal step):
//     little enough to cross over instead of going around (and to keep the
//     search quick), enough not to run along one; square across rather
//     than slantwise; no turns there, so a channel crosses in one straight
//     leg. The caller deepens the channel
//     where it crosses (js/elements/logic/cable-channels.js).
// A request may list stretches that must stay straight (`straight`: [[s0,
// s1], ...], mm along the channel from its source: where a rigid cable
// connector lies, see cableNode.connectors in
// js/elements/logic/cable-channels.js): a turn whose rounded corner would
// reach into one, and passing under a groove there (the channel dips, a
// connector's pocket can't), cost STRAIGHT_COST more, so the route puts
// its bends and crossings elsewhere when it can (the length along the
// route is the grid route's, a few mm off the final one).
// Right at its own two ends a channel is exempt from the edge (a T-slot's
// entry point is on the outline) and from the feature it starts or ends in.
// Channels are laid out shortest first; every later one avoids the earlier
// ones, and none runs over the first MIN_LEG of another one's source.
//
// Only depends on Geo and Routing (whose single-channel construction is the
// fallback when the grid has no route at all, e.g. a source outside the
// tabletop).
// ============================================================================
const ChannelRouter = (() => {
  const GRID = 5;
  const MIN_LEG = 20;
  const MAX_CORNER_RADIUS = 50;
  const EDGE_CLEAR = 15;
  const OBSTACLE_CLEAR = 8;
  const CHANNEL_CLEAR = 8;
  // A grid route can pass up to half a diagonal step closer to something
  // than the grid nodes it runs between, and lining it up with the exact
  // (off-grid) source/target shifts an end leg by up to as much again.
  const MARGIN = GRID * 0.75;
  const SOFT_COST = 60;          // per mm, on top of the length itself
  const CROSS_COST = 1;          // per mm, near a groove the channel may pass under
  const CROSS_SLANT_COST = 3;    // per mm more for a diagonal step there
  const TURN_COST = [0, 30, 70]; // 0, 45, 90 deg
  const STRAIGHT_COST = 400;
  // How far a rounded corner reaches along the route from its grid corner:
  // the fillet's tangent length at MAX_CORNER_RADIUS (45 / 90 deg turn);
  // and a dip's slope beyond the groove's clearance (40 mm, see
  // DIP_SLOPE in js/elements/logic/cable-channels.js).
  const TURN_REACH = [0, MAX_CORNER_RADIUS * Math.tan(Math.PI / 8), MAX_CORNER_RADIUS];
  const DIP_REACH = 45;
  const FIELD_CAP = 25;          // distances beyond this are never needed (largest keep-out + slack)
  const LEG_STEPS = Math.round(MIN_LEG / GRID);
  const RUNS = LEG_STEPS + 1;    // run-length states per (node, heading): 0..LEG_STEPS
  // The search's estimate of the remaining cost is scaled up a little: a
  // route may then cost up to this much more than the best one (in
  // practice +0.1% length over all order projects), but open stretches,
  // where many routes tie, are searched several times faster.
  const H_WEIGHT = 1.15;

  // 8 headings, counter-clockwise from +X.
  const DIRS = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
  const headingOf = (d) => ((Math.round(Math.atan2(d.y, d.x) / (Math.PI / 4)) % 8) + 8) % 8;
  const turnSteps = (a, b) => { const t = Math.abs(a - b) % 8; return t > 4 ? 8 - t : t; };

  function segDist(px, py, ax, ay, bx, by){
    const dx = bx - ax, dy = by - ay, l = dx*dx + dy*dy;
    let t = l ? ((px - ax)*dx + (py - ay)*dy) / l : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = px - ax - t*dx, ey = py - ay - t*dy;
    return Math.sqrt(ex*ex + ey*ey);
  }

  // ---------- grid and distance fields ----------

  function makeGrid(outlines){
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const P of outlines) for (const q of P) {
      minX = Math.min(minX, q.x); minY = Math.min(minY, q.y);
      maxX = Math.max(maxX, q.x); maxY = Math.max(maxY, q.y);
    }
    const x0 = Math.floor(minX / GRID) * GRID, y0 = Math.floor(minY / GRID) * GRID;
    const nx = Math.floor((maxX - x0) / GRID) + 1, ny = Math.floor((maxY - y0) / GRID) + 1;
    return { x0, y0, nx, ny, n: nx * ny };
  }
  const nodeX = (grid, k) => grid.x0 + (k % grid.nx) * GRID;
  const nodeY = (grid, k) => grid.y0 + Math.floor(k / grid.nx) * GRID;
  function nodeOf(grid, pt){
    const i = Math.round((pt.x - grid.x0) / GRID), j = Math.round((pt.y - grid.y0) / GRID);
    if (i < 0 || j < 0 || i >= grid.nx || j >= grid.ny) return -1;
    return j * grid.nx + i;
  }

  // x-coordinates where the horizontal line at `y` crosses polygon P, sorted.
  function crossings(P, y){
    const xs = [];
    for (let s = 0, t = P.length - 1; s < P.length; t = s++) {
      const a = P[s], b = P[t];
      if ((a.y > y) !== (b.y > y)) xs.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y));
    }
    return xs.sort((p, q) => p - q);
  }
  function insidePoly(P, x, y){
    let c = false;
    for (let s = 0, t = P.length - 1; s < P.length; t = s++) {
      const a = P[s], b = P[t];
      if ((a.y > y) !== (b.y > y) && x < a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)) c = !c;
    }
    return c;
  }
  function polyDist(P, x, y){
    if (insidePoly(P, x, y)) return 0;
    let d = Infinity;
    for (let s = 0; s < P.length; s++) {
      const a = P[s], b = P[(s + 1) % P.length];
      const e = segDist(x, y, a.x, a.y, b.x, b.y);
      if (e < d) d = e;
    }
    return d;
  }

  // Lowers `field` (distance to the nearest of `polys`, 0 inside one) by
  // every polygon in `polys`, out to FIELD_CAP: insides by scanline, then
  // each edge over the nodes near it only.
  function addPolygons(grid, field, polys){
    const { x0, y0, nx, ny } = grid;
    const clampI = (v) => Math.max(0, Math.min(nx - 1, v)), clampJ = (v) => Math.max(0, Math.min(ny - 1, v));
    for (const P of polys) {
      let by0 = Infinity, by1 = -Infinity;
      for (const q of P) { by0 = Math.min(by0, q.y); by1 = Math.max(by1, q.y); }
      for (let j = clampJ(Math.ceil((by0 - y0) / GRID)); j <= clampJ(Math.floor((by1 - y0) / GRID)); j++) {
        const xs = crossings(P, y0 + j * GRID);
        for (let c = 0; c + 1 < xs.length; c += 2) {
          for (let i = clampI(Math.ceil((xs[c] - x0) / GRID)); i <= clampI(Math.floor((xs[c + 1] - x0) / GRID)); i++) field[j * nx + i] = 0;
        }
      }
      addSegments(grid, field, P);
    }
  }
  function addSegments(grid, field, P){
    const { x0, y0, nx, ny } = grid;
    for (let s = 0; s < P.length; s++) {
      const a = P[s], b = P[(s + 1) % P.length];
      const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - FIELD_CAP - x0) / GRID)), i1 = Math.min(nx - 1, Math.ceil((Math.max(a.x, b.x) + FIELD_CAP - x0) / GRID));
      const j0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - FIELD_CAP - y0) / GRID)), j1 = Math.min(ny - 1, Math.ceil((Math.max(a.y, b.y) + FIELD_CAP - y0) / GRID));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * nx + i;
        if (field[k] === 0) continue;
        const d = segDist(x0 + i * GRID, y0 + j * GRID, a.x, a.y, b.x, b.y);
        if (d < field[k]) field[k] = d;
      }
    }
  }

  // Distance from each node to the tabletop's edge, 0 outside the tabletop.
  function edgeField(grid, outlines){
    const { x0, y0, nx, ny, n } = grid;
    const field = new Float32Array(n);
    for (let j = 0; j < ny; j++) {
      const rows = outlines.map(P => crossings(P, y0 + j * GRID));
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * GRID;
        let c = 0;
        for (const xs of rows) for (const v of xs) { if (v < x) c++; else break; }
        field[j * nx + i] = c % 2 === 1 ? FIELD_CAP : 0;
      }
    }
    for (const P of outlines) addSegments(grid, field, P);
    return field;
  }

  // Field value at an arbitrary point: the lowest of the 4 surrounding
  // nodes, less half a diagonal step (a safe lower bound).
  function sample(grid, field, x, y){
    const { x0, y0, nx, ny } = grid;
    const i = Math.floor((x - x0) / GRID), j = Math.floor((y - y0) / GRID);
    if (i < 0 || j < 0 || i + 1 >= nx || j + 1 >= ny) return 0;
    const k = j * nx + i;
    return Math.min(field[k], field[k + 1], field[k + nx], field[k + nx + 1]) - GRID * Math.SQRT1_2;
  }

  // ---------- search ----------

  // Binary min-heap of state indices keyed by f.
  function makeHeap(){
    const ids = [], keys = [];
    return {
      size: () => ids.length,
      push(id, key){
        let i = ids.length; ids.push(id); keys.push(key);
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (keys[p] <= key) break;
          ids[i] = ids[p]; keys[i] = keys[p]; i = p;
        }
        ids[i] = id; keys[i] = key;
      },
      pop(){
        const top = ids[0], lastId = ids.pop(), lastKey = keys.pop();
        const n = ids.length;
        if (n) {
          let i = 0;
          for (;;) {
            let c = 2 * i + 1;
            if (c >= n) break;
            if (c + 1 < n && keys[c + 1] < keys[c]) c++;
            if (keys[c] >= lastKey) break;
            ids[i] = ids[c]; keys[i] = keys[c]; i = c;
          }
          ids[i] = lastId; keys[i] = lastKey;
        }
        return top;
      },
    };
  }

  // Search buffers, reused between calls: they're large (8 headings x RUNS
  // run lengths per node), so instead of clearing them, a state's entries
  // count only if its `stamp` is the current search's.
  let buf = null, searchId = 0;
  function buffers(size){
    if (!buf || buf.size < size || searchId >= 0xfffffffe) {
      buf = { size, g: new Float32Array(size), len: new Float32Array(size), parent: new Int32Array(size), stamp: new Uint32Array(size), closed: new Uint32Array(size) };
      searchId = 0;
    }
    searchId++;
    return buf;
  }

  // A* from the source node to any goal node. State = (node, heading, run):
  // `run` counts the steps taken since the last turn, capped at LEG_STEPS;
  // a turn needs run == LEG_STEPS, and so does arriving at a goal (whose
  // heading must be the goal's own). `cost[k]` is the extra cost per mm at
  // node k (Infinity = impassable); `straight` lists stretches along the
  // route not to turn in (see the header). Returns { pts: [{x,y,heading}], goal }.
  function search(grid, cost, start, goals, straight){
    const { nx, ny, n } = grid;
    const k0 = nodeOf(grid, start);
    if (k0 < 0) return null;
    const goalAt = new Map(), goalIJ = [];
    for (const goal of goals) {
      const k = nodeOf(grid, goal.target);
      if (k < 0) continue;
      if (!goalAt.has(k)) goalAt.set(k, []);
      goalAt.get(k).push(goal);
      // The last LEG_STEPS steps into a goal are fixed (straight, along its
      // heading): what they cost is a lower bound to add to the distance.
      // Without it, a goal whose approach is taken by another channel
      // draws the search across the whole tabletop before it settles for
      // another goal.
      const [di, dj] = DIRS[goal.heading];
      let fixed = 0;
      for (let st = 0, ci = k % nx, cj = Math.floor(k / nx); st < LEG_STEPS; st++, ci -= di, cj -= dj) {
        if (ci < 0 || cj < 0 || ci >= nx || cj >= ny) break;
        fixed += ((di && dj) ? GRID * Math.SQRT2 : GRID) * cost[cj * nx + ci];
      }
      goalIJ.push([k % nx, Math.floor(k / nx), isFinite(fixed) ? fixed : 0, goal.heading]);
    }
    if (!goalAt.size) return null;
    // Lower bound per (node, heading): the distance; the fixed approach,
    // if not entered yet; and the turning still needed to face the goal's
    // heading (every 45 deg of it costs at least TURN_COST[1]).
    const hCache = new Float32Array(n * 8).fill(-1);
    const h = (k, hd) => {
      const c = k * 8 + hd;
      if (hCache[c] >= 0) return hCache[c];
      const i = k % nx, j = (k - i) / nx;
      let best = Infinity;
      for (const [gi, gj, fixed, gh] of goalIJ) {
        const dx = Math.abs(gi - i), dy = Math.abs(gj - j);
        const d = (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)) * GRID
          + (Math.max(dx, dy) > LEG_STEPS ? fixed : 0) + turnSteps(hd, gh) * TURN_COST[1];
        if (d < best) best = d;
      }
      return (hCache[c] = best);
    };

    const zones = straight || [];
    const inZone = (at, reach) => zones.some(([a, b]) => at > a - reach && at < b + reach);
    const { g, len, parent, stamp, closed } = buffers(n * 8 * RUNS);
    const id = searchId;
    const heap = makeHeap();
    const s0 = (k0 * 8 + headingOf(start.dir)) * RUNS;
    g[s0] = 0; len[s0] = 0; parent[s0] = -1; stamp[s0] = id;
    heap.push(s0, h(k0, headingOf(start.dir)) * H_WEIGHT);
    let best = -1, bestGoal = null, bestCost = Infinity;
    while (heap.size()) {
      const s = heap.pop();
      if (closed[s] === id) continue;
      closed[s] = id;
      const gs = g[s];
      const run = s % RUNS, hd = Math.floor(s / RUNS) % 8, k = Math.floor(s / RUNS / 8);
      if (gs + h(k, hd) * H_WEIGHT >= bestCost) break;
      if (run === LEG_STEPS) {
        const atGoal = goalAt.get(k);
        if (atGoal) for (const goal of atGoal) {
          if (goal.heading === hd && gs < bestCost) { bestCost = gs; best = s; bestGoal = goal; }
        }
      }
      const i = k % nx, j = (k - i) / nx;
      for (let d = 0; d < 8; d++) {
        const t = turnSteps(hd, d);
        if (t > 2 || (t > 0 && (run < LEG_STEPS || cost[k] === CROSS_COST))) continue;
        const ni = i + DIRS[d][0], nj = j + DIRS[d][1];
        if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
        const nk = nj * nx + ni;
        const extra = cost[nk];
        if (extra === Infinity) continue;
        const nrun = t > 0 ? 1 : Math.min(run + 1, LEG_STEPS);
        const ns = (nk * 8 + d) * RUNS + nrun;
        if (closed[ns] === id) continue;
        const step = (d & 1) ? GRID * Math.SQRT2 : GRID;
        const nc = gs + step * (1 + extra + ((d & 1) && extra === CROSS_COST ? CROSS_SLANT_COST : 0)) + TURN_COST[t]
          + (t > 0 && zones.length && inZone(len[s], TURN_REACH[t]) ? STRAIGHT_COST : 0)
          + (extra === CROSS_COST && cost[k] !== CROSS_COST && zones.length && inZone(len[s] + step, DIP_REACH) ? STRAIGHT_COST : 0);
        // A state at the same node and heading with at least as long a
        // straight run behind it, reached no dearer, can do all this one can.
        let dominated = false;
        for (let rr = nrun, base = ns - nrun; rr <= LEG_STEPS && !dominated; rr++) {
          dominated = stamp[base + rr] === id && g[base + rr] <= nc;
        }
        if (dominated) continue;
        g[ns] = nc; len[ns] = len[s] + step; parent[ns] = s; stamp[ns] = id; heap.push(ns, nc + h(nk, d) * H_WEIGHT);
      }
    }
    if (best < 0) return null;
    const states = [];
    for (let s = best; s >= 0; s = parent[s]) states.push(s);
    states.reverse();
    const pts = states.map(s => {
      const k = Math.floor(s / RUNS / 8);
      return { x: nodeX(grid, k), y: nodeY(grid, k), heading: Math.floor(s / RUNS) % 8 };
    });
    return { pts, goal: bestGoal };
  }

  // ---------- turning the grid route into a polyline ----------

  function lineIntersect(p, d, q, e){
    const den = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((q.x - p.x) * e[1] - (q.y - p.y) * e[0]) / den;
    return { x: p.x + d[0] * t, y: p.y + d[1] * t };
  }

  // The route's polyline from source to target. Every leg keeps its grid
  // line except the first, which goes through the source exactly, and the
  // last, through the target (both are off the grid by up to half a step);
  // corners are where consecutive legs' lines meet. If that would make a
  // leg run backwards, the grid corners are used as they are.
  function polylineOf(source, target, pts){
    const legs = [];
    for (let i = 1; i < pts.length; i++) {
      if (!legs.length || legs[legs.length - 1].heading !== pts[i].heading) legs.push({ heading: pts[i].heading, at: pts[i - 1] });
    }
    const gridRoute = () => [source, ...legs.slice(1).map(l => ({ x: l.at.x, y: l.at.y })), target];
    if (legs.length < 2) return [source, target];
    const lines = legs.map((l, i) => ({ d: DIRS[l.heading], p: i === 0 ? source : i === legs.length - 1 ? target : l.at }));
    const chain = [source];
    for (let i = 0; i < lines.length - 1; i++) {
      const c = lineIntersect(lines[i].p, lines[i].d, lines[i + 1].p, lines[i + 1].d);
      if (!c) return gridRoute();
      chain.push(c);
    }
    chain.push(target);
    for (let i = 0; i < chain.length - 1; i++) {
      const d = lines[i].d;
      if ((chain[i + 1].x - chain[i].x) * d[0] + (chain[i + 1].y - chain[i].y) * d[1] < GRID) return gridRoute();
    }
    return chain;
  }

  // Same short-leg merge as Geo.groovePolyline, so radii are judged on the
  // points it will actually round.
  function mergeShort(points, minLen){
    const pts = [points[0]];
    for (let i = 1; i < points.length; i++) {
      const p = points[i], prev = pts[pts.length - 1];
      const d = Math.hypot(p.x - prev.x, p.y - prev.y);
      if (d < 1e-6) continue;
      if (i < points.length - 1 && d < minLen) continue;
      pts.push(p);
    }
    while (pts.length > 2) {
      const a = pts[pts.length - 2], b = pts[pts.length - 1];
      if (Math.hypot(a.x - b.x, a.y - b.y) >= minLen) break;
      pts.splice(pts.length - 2, 1);
    }
    return pts;
  }

  // Centerline points of the fillet of radius r at corner b (between a and
  // c), sampled, for checking against the keep-out fields.
  function filletSamples(a, b, c, r){
    const ux = a.x - b.x, uy = a.y - b.y, vx = c.x - b.x, vy = c.y - b.y;
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu < 1e-9 || lv < 1e-9) return [];
    const half = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)))) / 2;
    if (half > Math.PI / 2 - 1e-6) return []; // straight through
    const bx = ux / lu + vx / lv, by = uy / lu + vy / lv, lb = Math.hypot(bx, by);
    const cd = r / Math.sin(half), tl = r / Math.tan(half);
    const cx = b.x + bx / lb * cd, cy = b.y + by / lb * cd;
    const t1 = { x: b.x + ux / lu * tl, y: b.y + uy / lu * tl }, t2 = { x: b.x + vx / lv * tl, y: b.y + vy / lv * tl };
    const out = [];
    for (let s = 0; s <= 8; s++) {
      const px = t1.x + (t2.x - t1.x) * s / 8 - cx, py = t1.y + (t2.y - t1.y) * s / 8 - cy;
      const l = Math.hypot(px, py) || 1;
      out.push({ x: cx + px / l * r, y: cy + py / l * r });
    }
    return out;
  }

  // ---------- public ----------

  // requests: [{ source: {x,y,dir}, targets: [{x,y,dir}, ...], width, straight? }]
  // obstacles: closed polygons [{x,y}, ...] (tessellated, world space);
  // outlines: the tabletop's outline polygon(s); crossings: polygons the
  // channels may pass under (optional, same form as obstacles).
  // Returns { contour, path } per request (same order): the groove contour
  // and its centerline from the source on; null for a request without
  // targets. The drawing is built several times per
  // redraw (preview, dimensions, exports) with the same input, so the last
  // few results are kept.
  const memo = [];
  function route(requests, obstacles, outlines, crossings = []){
    const key = JSON.stringify([requests, obstacles, outlines, crossings]);
    const hit = memo.find(m => m.key === key);
    if (hit) return hit.results;
    const results = routeAll(requests, obstacles, outlines, crossings);
    memo.unshift({ key, results });
    memo.length = Math.min(memo.length, 4);
    return results;
  }

  function routeAll(requests, obstacles, outlines, crossings){
    const results = requests.map(() => null);
    if (!requests.length) return results;
    const fallback = (r) => Routing.channel(r.source, nearest(r.source, r.targets), r.width);
    if (!outlines.length) {
      requests.forEach((r, i) => { if (r.targets.length) results[i] = fallback(r); });
      return results;
    }
    const grid = makeGrid(outlines);
    const edge = edgeField(grid, outlines);
    const obst = new Float32Array(grid.n).fill(FIELD_CAP);
    addPolygons(grid, obst, obstacles);
    const cross = new Float32Array(grid.n).fill(FIELD_CAP);
    addPolygons(grid, cross, crossings);
    const chan = new Float32Array(grid.n).fill(FIELD_CAP); // channels laid out so far
    const boxes = obstacles.map(P => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const q of P) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
      return { x0, y0, x1, y1 };
    });
    // The first MIN_LEG out of every source is reserved for that channel.
    const starts = requests.map(r => ({ a: r.source, b: { x: r.source.x + r.source.dir.x * MIN_LEG, y: r.source.y + r.source.dir.y * MIN_LEG }, hw: r.width / 2 }));

    const order = requests.map((r, i) => i).filter(i => requests[i].targets.length)
      .sort((a, b) => straight(requests[a]) - straight(requests[b]));
    for (const idx of order) {
      const r = requests[idx];
      const hw = r.width / 2;
      const needEdge = EDGE_CLEAR + hw + MARGIN, needObst = OBSTACLE_CLEAR + hw + MARGIN, needChan = CHANNEL_CLEAR + hw + MARGIN;
      const cost = new Float32Array(grid.n);
      for (let k = 0; k < grid.n; k++) {
        cost[k] = edge[k] < needEdge ? Infinity : (obst[k] < needObst || chan[k] < needChan) ? SOFT_COST : cross[k] < needObst ? CROSS_COST : 0;
      }
      starts.forEach((st, o) => {
        if (o === idx) return;
        const reach = st.hw + needChan;
        forNodesNear(grid, st.a, st.b, reach, (k, x, y) => {
          if (cost[k] === 0 && segDist(x, y, st.a.x, st.a.y, st.b.x, st.b.y) < reach) cost[k] = SOFT_COST;
        });
      });
      // Its own two ends: the first/last stretch of the channel may touch
      // the edge and the feature it starts or ends in (other features
      // still count, judged exactly here).
      const exemptEnd = (node) => {
        const touching = obstacles.filter((P, o) => near(boxes[o], node, 1) && polyDist(P, node.x, node.y) < 1);
        const reach = Math.max(EDGE_CLEAR, OBSTACLE_CLEAR) + hw + MARGIN + GRID;
        const b = { x: node.x + node.dir.x * reach, y: node.y + node.dir.y * reach };
        forNodesNear(grid, node, b, GRID * 1.5, (k, x, y) => {
          if (segDist(x, y, node.x, node.y, b.x, b.y) > GRID * 1.5) return;
          let soft = chan[k] < needChan;
          for (let o = 0; o < obstacles.length && !soft; o++) {
            if (touching.includes(obstacles[o]) || !near(boxes[o], { x, y }, needObst)) continue;
            if (polyDist(obstacles[o], x, y) < needObst) soft = true;
          }
          cost[k] = soft ? SOFT_COST : 0;
        });
      };
      exemptEnd(r.source);
      r.targets.forEach(exemptEnd);

      const goals = r.targets.map(t => ({ target: t, heading: headingOf({ x: -t.dir.x, y: -t.dir.y }) }));
      const found = search(grid, cost, r.source, goals, r.straight);
      let result = null;
      if (found) {
        const pts = mergeShort(polylineOf(r.source, found.goal.target, found.pts), r.width);
        const g = groove(pts, r.width, grid, edge, obst, chan);
        if (!Routing.contourSelfIntersects(g.contour)) result = g;
      }
      if (!result) result = fallback(r);
      results[idx] = result;
      addPolygons(grid, chan, [Geo.tessellateContour(result.contour, 32, true)]);
    }
    return results;
  }

  // Calls fn(k, x, y) for every node within `reach` of segment a-b's box.
  function forNodesNear(grid, a, b, reach, fn){
    const { x0, y0, nx, ny } = grid;
    const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach - x0) / GRID)), i1 = Math.min(nx - 1, Math.ceil((Math.max(a.x, b.x) + reach - x0) / GRID));
    const j0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - reach - y0) / GRID)), j1 = Math.min(ny - 1, Math.ceil((Math.max(a.y, b.y) + reach - y0) / GRID));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * nx + i, x0 + i * GRID, y0 + j * GRID);
  }
  const near = (box, p, d) => p.x >= box.x0 - d && p.x <= box.x1 + d && p.y >= box.y0 - d && p.y <= box.y1 + d;

  // Rounds the corners of `pts` as much as fits: a corner's radius is
  // halved (down to the channel's width) until its arc stays clear, unless
  // the corner itself isn't clear either (then the arc is no worse).
  // Returns { contour, path } like route.
  function groove(pts, width, grid, edge, obst, chan){
    const hw = width / 2;
    const ok = (q) =>
      sample(grid, edge, q.x, q.y) >= EDGE_CLEAR + hw &&
      sample(grid, obst, q.x, q.y) >= OBSTACLE_CLEAR + hw &&
      sample(grid, chan, q.x, q.y) >= CHANNEL_CLEAR + hw;
    const out = pts.map(p => ({ x: p.x, y: p.y }));
    for (let i = 1; i < out.length - 1; i++) {
      const segIn = Math.hypot(out[i].x - out[i-1].x, out[i].y - out[i-1].y);
      const segOut = Math.hypot(out[i+1].x - out[i].x, out[i+1].y - out[i].y);
      let r = Math.min(MAX_CORNER_RADIUS, segIn / 2, segOut / 2);
      if (ok(out[i])) while (r > width && !filletSamples(out[i-1], out[i], out[i+1], r).every(ok)) r /= 2;
      out[i].maxR = r;
    }
    return { contour: Geo.groovePolyline(out, width, MAX_CORNER_RADIUS), path: Geo.grooveCenterline(out, width, MAX_CORNER_RADIUS) };
  }

  function nearest(from, nodes){
    let best = nodes[0], bd = Infinity;
    for (const n of nodes) { const d = Math.hypot(n.x - from.x, n.y - from.y); if (d < bd) { bd = d; best = n; } }
    return best;
  }
  function straight(r){ const t = nearest(r.source, r.targets); return Math.hypot(t.x - r.source.x, t.y - r.source.y); }

  return { route };
})();
