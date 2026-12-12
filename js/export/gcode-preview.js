// ============================================================================
// GCodePreview — what the editor shows about the G-code before it is
// exported: a toolpath overlay for the SVG preview, a machining-time
// estimate per program, and warnings (a cut leaving the stock, Z below the
// table, a tool that does not fit its contour). It reads the very same
// programs the exporter writes (ExportGCode.buildPrograms), so the picture
// and the files cannot disagree. Pure analysis: never changes the output.
// ============================================================================
const GCodePreview = (() => {

  // Colour of the overlay per tool diameter.
  const TOOL_COLORS = { 4: '#d6336c', 8: '#1c7ed6' };

  // Visits every move with its start and end point (x, y, z) and the feed
  // in force; `visit(m, a, b, feed, arc)` — arc is { cx, cy, r, sweep }
  // (signed, radians; positive = counter-clockwise) for G2/G3.
  function walk(program, visit){
    let pos = { x: 0, y: 0, z: program.safeZ };
    let feed = program.tool.feed;
    for (const m of program.moves){
      const end = {
        x: m.x !== undefined ? m.x : pos.x,
        y: m.y !== undefined ? m.y : pos.y,
        z: m.z !== undefined ? m.z : pos.z,
      };
      if (m.t === 'line' && m.f !== undefined) feed = m.f;
      let arc = null;
      if (m.t === 'arc') {
        const cx = pos.x + m.i, cy = pos.y + m.j;
        const r = Math.hypot(pos.x - cx, pos.y - cy);
        let sweep = Math.atan2(end.y - cy, end.x - cx) - Math.atan2(pos.y - cy, pos.x - cx);
        if (m.cw) { while (sweep >= 0) sweep -= 2 * Math.PI; } else { while (sweep <= 0) sweep += 2 * Math.PI; }
        arc = { cx, cy, r, sweep };
      }
      visit(m, pos, end, feed, arc);
      pos = end;
    }
  }

  function moveLength(a, b, arc){
    const dz = b.z - a.z;
    const flat = arc ? Math.abs(arc.sweep) * arc.r : Math.hypot(b.x - a.x, b.y - a.y);
    return Math.hypot(flat, dz);
  }

  // Unit direction of travel (x, y, z) at the start and end of a move.
  function moveDirections(a, b, arc, len){
    if (!arc) {
      const u = [(b.x - a.x) / len, (b.y - a.y) / len, (b.z - a.z) / len];
      return [u, u];
    }
    const s = Math.sign(arc.sweep);
    const tangent = q => [-s * (q.y - arc.cy) / arc.r, s * (q.x - arc.cx) / arc.r, 0];
    return [tangent(a), tangent(b)];
  }

  // Machining time of one program, minutes: every move accelerates and
  // brakes at GCodeProfile.MOTION's rates. Speed is limited by the feed, by
  // the Z axis and, on arcs, by the radius; each corner is passed at a speed
  // that depends on how sharp it is, and G0 starts and ends at a standstill.
  // Includes the return to X0 Y0 that the post adds at the end, but not
  // cutter changes or the spindle starting.
  function programMinutes(program){
    const M = GCodeProfile.MOTION;
    const segs = [];
    const add = (rapid, a, b, feed, arc) => {
      const len = moveLength(a, b, arc);
      if (len < 1e-6) return;
      const [from, to] = moveDirections(a, b, arc, len);
      let v = (rapid ? M.rapidFeed : feed) / 60;
      const uz = Math.abs(b.z - a.z) / len;
      if (uz > 0) v = Math.min(v, M.maxFeedZ / 60 / uz);
      if (arc) v = Math.min(v, Math.sqrt(M.connectionAccel * arc.r));
      segs.push({ rapid, len, v, from, to });
    };
    let last = { x: 0, y: 0, z: program.safeZ };
    walk(program, (m, a, b, feed, arc) => { add(m.t === 'rapid', a, b, feed, arc); last = b; });
    const up = { x: last.x, y: last.y, z: program.safeZ };
    add(true, last, up);
    add(true, up, { x: 0, y: 0, z: program.safeZ });

    // joint[i] — squared speed at the start of segment i (0 at both ends).
    const n = segs.length;
    const joint = new Array(n + 1).fill(0);
    for (let i = 1; i < n; i++){
      const p = segs[i - 1], q = segs[i];
      if (p.rapid || q.rapid) continue;
      const turn = Math.hypot(q.from[0] - p.to[0], q.from[1] - p.to[1], q.from[2] - p.to[2]);
      const corner = turn > 1e-9 ? M.connectionAccel * M.cornerTime / turn : Infinity;
      joint[i] = Math.min(p.v, q.v, corner) ** 2;
    }
    // Look-ahead: no joint may be faster than the next stop / the previous
    // start allows.
    const A = M.linearAccel;
    for (let i = n - 1; i >= 0; i--) joint[i] = Math.min(joint[i], joint[i + 1] + 2 * A * segs[i].len);
    for (let i = 0; i < n; i++) joint[i + 1] = Math.min(joint[i + 1], joint[i] + 2 * A * segs[i].len);

    let seconds = 0;
    segs.forEach((s, i) => {
      const peak = Math.min(s.v, Math.sqrt((joint[i] + joint[i + 1]) / 2 + A * s.len));
      const ramps = (2 * peak * peak - joint[i] - joint[i + 1]) / (2 * A);
      seconds += (2 * peak - Math.sqrt(joint[i]) - Math.sqrt(joint[i + 1])) / A + Math.max(0, s.len - ramps) / peak;
    });
    return seconds / 60;
  }

  // Time, lengths and warnings for the programs of one panel.
  function analyze(programs, p, warnings){
    const ext = GCodeMachine.machineExtent(p.W, p.H);
    const out = { programs: [], totalMinutes: 0, warnings: [...(warnings || [])] };
    for (const program of programs){
      let cutMM = 0, rapidMM = 0, belowTable = false, outside = false;
      const margin = program.tool.diameter / 2 + 0.5;
      walk(program, (m, a, b, feed, arc) => {
        const len = moveLength(a, b, arc);
        if (m.t === 'rapid') { rapidMM += len; return; }
        cutMM += len;
        if (b.z < -1e-6) belowTable = true;
        if (!m.air && (b.x < -margin || b.y < -margin || b.x > ext.w + margin || b.y > ext.h + margin)) outside = true;
      });
      if (belowTable) out.warnings.push(`${program.filename}: рез ниже поверхности стола (Z < 0)`);
      if (outside) out.warnings.push(`${program.filename}: траектория выходит за пределы заготовки`);
      const minutes = programMinutes(program);
      out.programs.push({ filename: program.filename, minutes, cutMM, rapidMM });
      out.totalMinutes += minutes;
    }
    return out;
  }

  // SVG markup (in the editor preview's own coordinates: drawing X, and Y
  // flipped as RenderSVG does) with the cutting moves of every program.
  function overlaySvg(programs, p){
    const fmt = n => (Math.round(n * 10) / 10).toString();
    const parts = [];
    for (const program of programs){
      const toView = (x, y) => {
        const d = GCodeMachine.fromMachinePoint(x, y, program.side, p.W, p.H);
        return { x: d.x, y: p.H - d.y };
      };
      let d = '';
      let lastKey = null;
      const lineTo = (x, y, move) => {
        const v = toView(x, y);
        const key = fmt(v.x) + ' ' + fmt(v.y);
        if (key === lastKey) return;
        d += (move ? 'M' : 'L') + key;
        lastKey = key;
      };
      let penDown = false;
      walk(program, (m, a, b, feed, arc) => {
        if (m.t === 'rapid') { penDown = false; return; }
        if (!penDown) { lineTo(a.x, a.y, true); penDown = true; }
        if (arc) {
          const n = Math.max(2, Math.ceil(Math.abs(arc.sweep) / (Math.PI / 36)));
          for (let k = 1; k <= n; k++){
            const ang = Math.atan2(a.y - arc.cy, a.x - arc.cx) + arc.sweep * k / n;
            lineTo(arc.cx + arc.r * Math.cos(ang), arc.cy + arc.r * Math.sin(ang), false);
          }
        } else {
          lineTo(b.x, b.y, false);
        }
      });
      if (!d) continue;
      const color = TOOL_COLORS[program.tool.diameter] || '#2b8a3e';
      parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="1" stroke-opacity="0.75" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`);
    }
    return `<g id="gcodeOverlay" pointer-events="none">${parts.join('')}</g>`;
  }

  return { analyze, overlaySvg, programMinutes };
})();
