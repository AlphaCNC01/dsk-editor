// ============================================================================
// GCodeMachine — design space -> machine space: the bottom-side mirror (the
// panel is flipped by hand), the panel orientation on the bed, and one
// drawing contour -> machine-space shape (circle, or polyline + exact
// vertices for offsetting). See docs/gcode.md.
// ============================================================================
const GCodeMachine = (() => {
  const { ARC_SEGMENTS_PER_CIRCLE, bulgeCenter, signedArea } = GCodeGeometry;

  // How the design-space drawing maps onto the machine bed. Only 'vertical'
  // is used (every job is milled with the panel standing up, rotated 90°
  // counter-clockwise from the design view). Written as a lookup so another
  // 90°-multiple is just another entry plus a UI toggle.
  const ORIENTATIONS = {
    vertical: {
      // (x, y) in design space (Y-up, origin at the panel's bottom-left) ->
      // machine space, rotated 90° CCW and shifted by the panel height so
      // the panel lands in X >= 0 and the XY zero is its bottom-left corner.
      //
      // Bottom (back) side: x arrives ALREADY mirrored (W - x), because the
      // panel is flipped over. The back-side program must have the panel's
      // back edge on the RIGHT and its front edge on the LEFT, so it is
      // rotated 90° CW instead: machine X = design y, machine Y = unmirrored
      // design x.
      apply: (x, y, W, H, side) => side === 'bottom' ? { x: y, y: W - x } : { x: H - y, y: x },
      invert: (x, y, W, H, side) => side === 'bottom' ? { x: W - y, y: x } : { x: y, y: H - x },
    },
    horizontal: {
      apply: (x, y) => ({ x, y }),
      invert: (x, y) => ({ x, y }),
    },
  };
  const orientation = ORIENTATIONS.vertical;

  // Design point -> machine point: bottom-side mirror, then orientation.
  function toMachinePoint(x, y, side, W, H){
    return orientation.apply(side === 'bottom' ? W - x : x, y, W, H, side);
  }

  // Machine point -> design point (for the toolpath overlay in the preview).
  function fromMachinePoint(x, y, side, W, H){
    const d = orientation.invert(x, y, W, H, side);
    return { x: side === 'bottom' ? W - d.x : d.x, y: d.y };
  }

  // Direction in the drawing -> the same direction in machine space.
  function toMachineDirection(dir, side, W, H){
    const o = orientation.apply(0, 0, W, H, side);
    const a = orientation.apply(side === 'bottom' ? -dir.x : dir.x, dir.y, W, H, side);
    return { x: a.x - o.x, y: a.y - o.y };
  }

  // Size of the stock in machine space.
  function machineExtent(W, H){
    const a = orientation.apply(0, 0, W, H);
    const b = orientation.apply(W, H, W, H);
    return { w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  }

  // ==========================================================================
  // Machine-space shapes
  // ==========================================================================
  // toMachineShape returns, for one drawing contour, either
  //   { circle: { cx, cy, r } }         — a full circle (holes, round pockets)
  // or
  //   { pts, centers, verts }           — anything else:
  //     pts     tessellated polyline (Clipper fallback input)
  //     centers points the offset curves are centred on (arc fitter hints)
  //     verts   exact {x, y, bulge} vertices, CCW (cavalier input), or null

  // A circle is authored as two bulge:1 vertices (see js/core/holes.js).
  // Offsetting a circle is just changing its radius, so circles skip
  // tessellation and offsetting and are cut as real G2/G3 arcs.
  function isCircleContour(contour){
    return contour.length === 2
      && Math.abs(contour[0].bulge - 1) < 1e-9
      && Math.abs(contour[1].bulge - 1) < 1e-9;
  }

  function toMachineShape(contour, side, W, H){
    if (isCircleContour(contour)) {
      const c = toMachinePoint((contour[0].x + contour[1].x) / 2, (contour[0].y + contour[1].y) / 2, side, W, H);
      const r = Math.hypot(contour[1].x - contour[0].x, contour[1].y - contour[0].y) / 2;
      return { circle: { cx: c.x, cy: c.y, r } };
    }
    return {
      pts: Geo.tessellateContour(contour, ARC_SEGMENTS_PER_CIRCLE, true).map(p => toMachinePoint(p.x, p.y, side, W, H)),
      centers: arcCenters(contour, side, W, H),
      verts: toMachineVertices(contour, side, W, H),
    };
  }

  // Every arc centre and every vertex of the contour (a convex corner of an
  // offset becomes a round join centred on that vertex), in machine space.
  // The arc fitter uses them to recognise arcs exactly instead of guessing.
  function arcCenters(contour, side, W, H){
    const out = [];
    const add = (x, y) => {
      const m = toMachinePoint(x, y, side, W, H);
      if (!out.some(q => Math.abs(q.x - m.x) < 1e-6 && Math.abs(q.y - m.y) < 1e-6)) out.push(m);
    };
    const n = contour.length;
    for (let i = 0; i < n; i++){
      const v = contour[i];
      add(v.x, v.y);
      const c = bulgeCenter(v, contour[(i + 1) % n]);
      if (c) add(c.x, c.y);
    }
    return out;
  }

  // The contour as machine-space {x, y, bulge} vertices, wound CCW (cavalier
  // offsets by: positive distance = inward). Null when it cannot be used.
  function toMachineVertices(contour, side, W, H){
    // Mirroring and the orientation may each reverse the winding, which
    // flips the sign of every bulge.
    const o = orientation.apply(0, 0, W, H, side);
    const ax = orientation.apply(1, 0, W, H, side), ay = orientation.apply(0, 1, W, H, side);
    const det = (ax.x - o.x) * (ay.y - o.y) - (ax.y - o.y) * (ay.x - o.x);
    const flip = (side === 'bottom') !== (det < 0);
    // The drawing stores quarter-circle bulges rounded (0.4142); cavalier
    // wants them exact or its offsetter chokes on the near-tangent joins.
    const Q = Math.tan(Math.PI / 8);
    const snap = b => (Math.abs(Math.abs(b) - Q) < 2e-4 ? Math.sign(b) * Q : b);
    let v = [];
    for (const c of contour){
      const m = toMachinePoint(c.x, c.y, side, W, H);
      const last = v[v.length - 1];
      if (last && Math.hypot(last.x - m.x, last.y - m.y) < 1e-6) continue;
      v.push({ x: m.x, y: m.y, bulge: snap(flip ? -(c.bulge || 0) : (c.bulge || 0)) });
    }
    if (v.length > 1 && Math.hypot(v[0].x - v[v.length - 1].x, v[0].y - v[v.length - 1].y) < 1e-6) v.pop();
    if (v.length < 3) return null;
    // Signed area including the arcs' circular segments.
    let a = signedArea(v);
    for (let i = 0; i < v.length; i++){
      const p = v[i], q = v[(i + 1) % v.length];
      if (!p.bulge) continue;
      const L = Math.hypot(q.x - p.x, q.y - p.y), th = 4 * Math.atan(p.bulge), r = L / (2 * Math.sin(th / 2));
      a += r * r * (th - Math.sin(th)) / 2;
    }
    if (a < 0) {
      // Reverse: vertex i keeps its position and takes the negated bulge of
      // the segment that used to arrive at it.
      const n = v.length;
      v = v.map((_, k) => { const i = n - 1 - k; return { x: v[i].x, y: v[i].y, bulge: -v[(i - 1 + n) % n].bulge }; });
    }
    return v;
  }

  return {
    toMachineShape, toMachinePoint, fromMachinePoint, toMachineDirection, machineExtent,
  };
})();
