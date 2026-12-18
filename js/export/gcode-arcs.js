// ============================================================================
// GCodeArcs — arc fitting: a tool-centre polyline -> G1 line and G2/G3 arc
// moves (see the Move shape in gcode-toolpath.js). See docs/gcode.md.
// ============================================================================
const GCodeArcs = (() => {
  const { simplifyPolyline, TIE } = GCodeGeometry;

  // First choice is an arc on one of the known centres (the drawing's own
  // arcs, or the cavalier offset's): exact. Otherwise a free least-squares
  // fit (Clipper output only has short segments). Otherwise a line.
  // An arc is accepted only if every vertex of the stretch is within
  // ARC_FIT_TOLERANCE of it, no segment between vertices is bulged past by
  // more than ARC_SEGMENT_BULGE (tessellated chords already sit that far
  // inside the true curve), it advances steadily one way, sweeps at most 90°
  // (so it is never ambiguous for the controller) and bulges visibly
  // (sagitta over ARC_MIN_SAGITTA — otherwise it is a straight run).
  const ARC_FIT_TOLERANCE = 0.02;   // mm, vertex distance from the arc
  const ARC_SEGMENT_BULGE = 0.03;   // mm, how far the arc may bulge past a polyline segment
  const ARC_MIN_SAGITTA = 0.01;     // mm
  const ARC_MAX_SWEEP = Math.PI / 2;
  const ARC_MAX_RADIUS = 20000;     // mm
  const ARC_LOOKAHEAD = 8;          // vertices tried past a failed fit
  // How close offset vertices must stay to a KNOWN circle to count as lying
  // on it. They sit within a few thousandths of it, so this is tight.
  const KNOWN_ARC_TOLERANCE = 0.01; // mm
  // Straight runs left after arc fitting are thinned out to this.
  const LINE_SIMPLIFY_TOLERANCE = 0.005; // mm
  // Merged arcs on one circle stay under this sweep.
  const ARC_MERGE_MAX_SWEEP = 340 * Math.PI / 180;

  const TWO_PI = 2 * Math.PI;
  const mod2pi = a => ((a % TWO_PI) + TWO_PI) % TWO_PI;

  function wrapAngle(a){
    while (a > Math.PI) a -= TWO_PI;
    while (a <= -Math.PI) a += TWO_PI;
    return a;
  }

  // Tries to fit ONE arc to P[i..j]: the circle through the stretch's two
  // end points that follows the vertices in between best. (Tessellated
  // curves offset into a zigzag a few hundredths of a mm around the true
  // circle; a circle forced through three vertices would sit on one side of
  // it, so the bulge is fitted to all of them.) Returns { cw, ctr } or null.
  function tryArc(P, i, j){
    const a = P[i], c = P[j];
    const L = Math.hypot(c.x - a.x, c.y - a.y);
    if (L < 1e-6) return null;
    const ux = (c.x - a.x) / L, uy = (c.y - a.y) / L; // along the chord
    const nx = -uy, ny = ux;                          // left of travel
    const mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2;
    // Chord-aligned coordinates of every vertex; least-squares sagitta
    // from the parabola approximation v = s * (1 - 4u²/L²).
    let sgv = 0, sgg = 0, prevU = -Infinity;
    for (let m = i; m <= j; m++){
      const dx = P[m].x - mx, dy = P[m].y - my;
      const u = dx * ux + dy * uy, v = dx * nx + dy * ny;
      // The stretch must advance steadily along the chord.
      if (u < prevU - ARC_FIT_TOLERANCE) return null;
      prevU = Math.max(prevU, u);
      const g = 1 - 4 * u * u / (L * L);
      sgv += v * g; sgg += g * g;
    }
    if (sgg < 1e-9) return null;
    const s = sgv / sgg;
    const aS = Math.abs(s);
    if (aS < ARC_MIN_SAGITTA) return null; // practically straight: stays G1
    const r = (L * L / 4 + s * s) / (2 * aS);
    if (r > ARC_MAX_RADIUS) return null;
    const sweep = 2 * Math.asin(Math.min(1, L / (2 * r)));
    if (aS > r || sweep > ARC_MAX_SWEEP + TIE) return null;
    // Bulge to the left of travel (s > 0) means the centre is on the
    // right, i.e. a clockwise arc.
    const sg = s > 0 ? 1 : -1;
    const ctr = { x: mx + nx * (s - sg * r), y: my + ny * (s - sg * r), r };
    for (let m = i; m <= j; m++){
      if (Math.abs(Math.hypot(P[m].x - ctr.x, P[m].y - ctr.y) - r) > ARC_FIT_TOLERANCE) return null;
      if (m < j) {
        // The arc must also hug each segment BETWEEN vertices: a long
        // segment replaced by an arc bulges by its sagitta.
        const half = Math.hypot(P[m + 1].x - P[m].x, P[m + 1].y - P[m].y) / 2;
        if (half >= r || r - Math.sqrt(r * r - half * half) > ARC_SEGMENT_BULGE) return null;
      }
    }
    return { cw: s > 0, ctr };
  }

  // From P[i], follows the polyline around one of the known centres as far
  // as the vertices stay on that circle (radius taken from the start point,
  // so the arc starts exactly where the tool is). Returns the longest such
  // arc: { cw, ctr, j, end } or null. The end point is P[j] moved onto the
  // circle, so the controller sees equal start and end radii.
  function tryKnownArc(P, i, centers){
    const a = P[i];
    let best = null;
    for (const c of centers){
      const rho = Math.hypot(a.x - c.x, a.y - c.y);
      if (rho < 0.05 || rho > ARC_MAX_RADIUS) continue;
      if (Math.abs(Math.hypot(P[i + 1].x - c.x, P[i + 1].y - c.y) - rho) > KNOWN_ARC_TOLERANCE) continue;
      let ang = Math.atan2(a.y - c.y, a.x - c.x), cum = 0, sign = 0, bestJ = -1, bestSweep = 0;
      for (let j = i + 1; j < P.length; j++){
        if (Math.abs(Math.hypot(P[j].x - c.x, P[j].y - c.y) - rho) > KNOWN_ARC_TOLERANCE) break;
        const next = Math.atan2(P[j].y - c.y, P[j].x - c.x);
        const delta = wrapAngle(next - ang);
        if (sign === 0) { if (Math.abs(delta) < 1e-9) continue; sign = delta > 0 ? 1 : -1; } // duplicate vertices: skip
        if (delta * sign < -KNOWN_ARC_TOLERANCE / rho) break; // turned back
        cum += delta; ang = next;
        if (Math.abs(cum) > ARC_MAX_SWEEP + TIE) break;
        if (j >= i + 2) { bestJ = j; bestSweep = Math.abs(cum); }
      }
      if (bestJ < 0 || rho * (1 - Math.cos(bestSweep / 2)) < ARC_MIN_SAGITTA) continue;
      if (!best || bestJ > best.j) {
        const endAng = Math.atan2(P[bestJ].y - c.y, P[bestJ].x - c.x);
        best = { cw: sign < 0, ctr: c, j: bestJ, end: { x: c.x + rho * Math.cos(endAng), y: c.y + rho * Math.sin(endAng) } };
      }
    }
    return best;
  }

  // Straight runs left after arc fitting are often hundreds of tiny
  // segments; thin them out so programs stay light. Arcs and run end points
  // are kept.
  function simplifyLineRuns(start, moves){
    const out = [];
    let pos = start, run = null;
    const flush = () => {
      if (!run) return;
      for (const p of simplifyPolyline(run, LINE_SIMPLIFY_TOLERANCE).slice(1)) out.push({ t: 'line', x: p.x, y: p.y });
      run = null;
    };
    for (const m of moves){
      if (m.t === 'line') {
        if (!run) run = [pos];
        run.push({ x: m.x, y: m.y });
      } else {
        flush();
        out.push(m);
      }
      pos = { x: m.x, y: m.y };
    }
    flush();
    return out;
  }

  // Neighbouring arcs on one circle turning the same way (the fitter cuts at
  // 90°, offsets split long arcs at vertices) become one arc — a single
  // G2/G3 can span far more than a quarter turn.
  function mergeArcs(start, moves){
    const out = [];
    let pos = start;                   // end of the last move pushed
    let last = null, lastStart = null; // last pushed arc and where it began
    for (const m of moves){
      const from = pos;
      if (m.t === 'arc' && last && last === out[out.length - 1] && m.cw === last.cw) {
        const c1 = { x: lastStart.x + last.i, y: lastStart.y + last.j };
        const c2 = { x: from.x + m.i, y: from.y + m.j };
        if (Math.hypot(c1.x - c2.x, c1.y - c2.y) < 0.005) {
          const a0 = Math.atan2(lastStart.y - c1.y, lastStart.x - c1.x);
          const a1 = Math.atan2(m.y - c1.y, m.x - c1.x);
          const aMid = Math.atan2(from.y - c1.y, from.x - c1.x);
          const sweep = mod2pi(last.cw ? a0 - a1 : a1 - a0);
          // Same-direction accumulation only: the merged arc must not wrap
          // past a full turn (its sweep cannot be less than the first arc's).
          const sweepA = mod2pi(last.cw ? a0 - aMid : aMid - a0);
          if (sweep < ARC_MERGE_MAX_SWEEP && sweep >= sweepA - 1e-9) {
            last.x = m.x; last.y = m.y;
            pos = { x: m.x, y: m.y };
            continue;
          }
        }
      }
      out.push(m);
      if (m.t === 'arc') { last = m; lastStart = from; } else last = null;
      pos = { x: m.x, y: m.y };
    }
    return out;
  }

  // Moves that travel P[0] -> P[last] (the tool is already at P[0]), using
  // arcs where the polyline allows it and G1 lines elsewhere.
  /** @param {Point[]} P @param {Point[]} [centers] @returns {Move[]} */
  function fitArcMoves(P, centers){
    centers = centers || [];
    /** @type {Move[]} */
    const moves = [];
    let i = 0;
    let cur = P[0]; // where the tool actually is (an arc end may be nudged onto its circle)
    while (i < P.length - 1){
      P[i] = cur;
      const known = centers.length ? tryKnownArc(P, i, centers) : null;
      if (known) {
        moves.push({ t: 'arc', cw: known.cw, x: known.end.x, y: known.end.y, i: known.ctr.x - cur.x, j: known.ctr.y - cur.y });
        cur = known.end; i = known.j;
        continue;
      }
      // Grow the stretch while it still fits one arc. A short stretch of
      // tiny segments (rounded coordinates) fits a circle badly even when
      // the whole curve is a clean arc, so a failed try is not the end:
      // look a few vertices further before giving up.
      let best = null, bestJ = i + 1, misses = 0;
      for (let j = i + 3; j < P.length && misses <= ARC_LOOKAHEAD; j++){
        const arc = tryArc(P, i, j);
        if (arc) { best = arc; bestJ = j; misses = 0; } else misses++;
      }
      if (best) {
        moves.push({ t: 'arc', cw: best.cw, x: P[bestJ].x, y: P[bestJ].y, i: best.ctr.x - P[i].x, j: best.ctr.y - P[i].y });
      } else {
        moves.push({ t: 'line', x: P[bestJ].x, y: P[bestJ].y });
      }
      cur = P[bestJ]; i = bestJ;
    }
    return mergeArcs(P[0], simplifyLineRuns(P[0], moves));
  }

  // One flat lap of a closed path { pts, centers }, back to its start.
  function lapMoves(path){
    return fitArcMoves(path.pts.concat([path.pts[0]]), path.centers);
  }

  return {
    fitArcMoves, lapMoves,
  };
})();
