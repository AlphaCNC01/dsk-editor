// ============================================================================
// UI field helpers + UI.createEmbeddableManager — shared markup builders
// (anchor grid, inset fields, rotate/mirror row, cable-channel toggle) plus
// the factory built on top of them: every anchor-positioned, repeatable
// element (charger, tray, cable pocket, etc.) is created via
// UI.createEmbeddableManager, which auto-creates its own UI section, wires
// up its instance list (via UI.createInstanceListManager from
// instance-list.js), and resolves per-instance defaults.
// ============================================================================

(function(){
  const el = UI.el;

  // 3x3 grid layout order (row-major, matches how the buttons visually
  // read left-to-right/top-to-bottom) mapped to each cell's anchor value
  // and a title tooltip — same 9 anchors as Elements.ANCHOR_INSET, just
  // presented spatially instead of as text. The center cell doubles as
  // the tabletop's overall center reference.
  const ANCHOR_GRID_CELLS = [
    { anchor: 'topLeft',     title: 'Верхний левый угол' },
    { anchor: 'top',         title: 'Центр верхней стороны' },
    { anchor: 'topRight',    title: 'Верхний правый угол' },
    { anchor: 'left',        title: 'Центр левой стороны' },
    { anchor: 'center',      title: 'Центр столешницы' },
    { anchor: 'right',       title: 'Центр правой стороны' },
    { anchor: 'bottomLeft',  title: 'Нижний левый угол' },
    { anchor: 'bottom',      title: 'Центр нижней стороны' },
    { anchor: 'bottomRight', title: 'Нижний правый угол' },
  ];

  // Builds the anchor-grid markup for one instance row. Kept as a
  // function (not a static string like the old ANCHOR_OPTIONS_ALL) since
  // each button needs its own data-idx, and the active cell needs to be
  // marked up-front so it's correct even before renderList's restore step
  // runs (avoids a one-frame flash of no selection).
  function anchorGridHtml(idx, currentAnchor){
    const cells = ANCHOR_GRID_CELLS.map(({ anchor, title }) => `
      <button type="button" class="anchor-grid-btn${anchor === currentAnchor ? ' active' : ''}"
        data-field="anchor" data-idx="${idx}" data-value="${anchor}"
        title="${title}" aria-label="${title}"></button>
    `).join('');
    return `<div class="anchor-grid">${cells}</div>`;
  }

  // Builds the "Повернуть" (rotation, degrees, counter-clockwise) +
  // "Отразить" (mirror: none/horizontal/vertical) row shared by every
  // embeddable element — both fields sit side by side, matching the
  // anchor row's own two-column layout above, and both transforms are
  // applied around the element's own anchor/reference point (see each
  // element's own buildContours), not its visual center, so rotating or
  // mirroring never moves the point the person actually positioned.
  function transformFieldsHtml(idx, inst){
    return `
      <div class="row2">
        <div class="field">
          <label>Повернуть <span class="unit">°, CCW</span></label>
          <input type="number" data-field="rotation" data-idx="${idx}" value="${inst.rotation || 0}" step="1">
        </div>
        <div class="field">
          <label>Отразить</label>
          <select data-field="mirror" data-idx="${idx}">
            <option value="none">Нет</option>
            <option value="vertical">По вертикали</option>
            <option value="horizontal">По горизонтали</option>
          </select>
        </div>
      </div>`;
  }

  // Cable-channel TARGET picker, reused by the four element managers
  // that support a channel from a hardcoded node on that element (see
  // the cableChannels element): wireless charger, USB charger, USB-C hub
  // and embeddedUsb pult. Every source offers the SAME target vocabulary
  // ('none' / the T-slot / any small pocket by number / any big pocket
  // by number) — this markup only creates the <select> itself, with just
  // the always-available 'none' option; the actual T-slot/pocket options
  // are filled in (and the previously-chosen value restored) by
  // updateCableTargetOptions below on every render, since which pockets
  // exist can change at any time. `label` names the field itself in the
  // panel, e.g. "Кабель-канал".
  function cableTargetSelectHtml(idx, inst, label){
    return `
      <div class="field">
        <label>${label}</label>
        <select data-field="cableTarget" data-idx="${idx}" data-cable-target-select>
          <option value="none">Нет</option>
        </select>
      </div>`;
  }

  // Rebuilds every cable-target <select>'s own option list to match the
  // CURRENT project's T-slot/pocket instances, and restores whichever
  // value that instance already had selected (falling back to 'none' if
  // the previously-chosen target no longer exists — same "just stop
  // routing there" behavior as buildContours itself, see cableChannels).
  // Called on every render (like updatePlaceholders) since the set of
  // available targets can change on any keystroke (adding/removing a
  // pocket, or toggling the top-notch type).
  function updateCableTargetOptions(containerId, items, p){
    const containerEl = document.getElementById(containerId);
    if (!containerEl) return;
    const smallCount = (p.cablePockets || []).filter(i => i.type === 'small').length;
    const bigCount = (p.cablePockets || []).filter(i => i.type === 'big').length;
    // T-slots are indexed among topNotches entries of type 'tslot' only,
    // 0-based in list order — same "count only within this type" rule as
    // the pocket counts just above (see cable-channels.js's
    // resolveCableTargets for the matching lookup).
    const tSlotCount = (p.topNotches || []).filter(n => n.type === 'tslot' && n.width > 0).length;
    let optionsHtml = '<option value="none">Нет</option>';
    for (let i = 0; i < tSlotCount; i++) optionsHtml += `<option value="tslot:${i}">Т-вырез №${i + 1}</option>`;
    for (let i = 0; i < bigCount; i++) optionsHtml += `<option value="bigPocket:${i}">Большой карман №${i + 1}</option>`;
    for (let i = 0; i < smallCount; i++) optionsHtml += `<option value="smallPocket:${i}">Малый карман №${i + 1}</option>`;

    containerEl.querySelectorAll('select[data-cable-target-select]').forEach(sel => {
      const idx = parseInt(sel.dataset.idx, 10);
      const inst = items[idx];
      if (!inst) return;
      sel.innerHTML = optionsHtml;
      const wanted = inst.cableTarget || 'none';
      sel.value = [...sel.options].some(o => o.value === wanted) ? wanted : 'none';
      if (sel.value !== wanted) inst.cableTarget = 'none';
    });
  }

  // Builds the anchor-picker + insetX/insetY row shared by every anchor-
  // based embeddable element (charger, outlet block, phone stand, tray,
  // pull-out stand). Both fields are always shown with the same "Отступ
  // по X"/"Отступ по Y" labels regardless of anchor — the two fields
  // don't change meaning depending on what they're near, only their
  // allowed range does: for a directional axis (corner-to-corner, or the
  // "inward" axis of an edge-center anchor) a negative value doesn't mean
  // anything so the field enforces min="0"; for a non-directional axis
  // (the along-the-edge axis of an edge-center anchor, or either axis of
  // 'center') the same field is a signed left/right or up/down shift, so
  // negative values are allowed. This mirrors Elements.ANCHOR_INSET's own
  // directionalX/directionalY exactly, so the UI's constraint always
  // matches what resolveInset actually does with the number. Also
  // includes the shared rotate/mirror row (transformFieldsHtml) below the
  // anchor+inset row, since every element using this shares that too.
  function insetFieldsHtml(idx, inst) {
    const info = Elements.ANCHOR_INSET[inst.anchor] || Elements.ANCHOR_INSET.center;
    const minX = info.directionalX ? ' min="0"' : '';
    const minY = info.directionalY ? ' min="0"' : '';
    const xVal = inst.insetX != null ? inst.insetX : '';
    const yVal = inst.insetY != null ? inst.insetY : '';
    return `
      <div class="anchor-row">
        <div class="field">
          <label class="anchor-grid-label" title="Shift+клик — сменить точку отсчёта, не сдвигая элемент">Точка отсчёта</label>
          ${anchorGridHtml(idx, inst.anchor)}
        </div>
        <div class="field-col">
          <div class="field">
            <label>Отступ по X <span class="unit">мм</span></label>
            <input type="number" data-field="insetX" data-idx="${idx}" value="${xVal}"${minX} step="1">
          </div>
          <div class="field">
            <label>Отступ по Y <span class="unit">мм</span></label>
            <input type="number" data-field="insetY" data-idx="${idx}" value="${yVal}"${minY} step="1">
          </div>
        </div>
      </div>
      ${transformFieldsHtml(idx, inst)}`;
  }


  // ---------- Embeddable-element manager factory ----------
  // Shared machinery for every anchor-positioned, repeatable element
  // (charger, tray, cable pocket, etc.): auto-creates its UI section,
  // wires up the instance list, and resolves per-instance defaults —
  // removing the need to hand-roll onChange handling, default
  // transforms, or rowHtml separately for each element.

  // Ensures the given simple element has its own UI section (a fieldset
  // with a title, an empty list container, and an "+ Add" button) inside
  // the controls panel. Every element in this app gets its section this
  // way — none of them have any hand-written HTML for it — so a brand-new
  // element never needs its own HTML block either: passing `key` +
  // `label` to createEmbeddableManager is enough, and this function fills
  // in the container/button ids from `key` and builds the markup on the
  // fly. The existence check just guards against double-creating a
  // section if this is ever accidentally called twice for the same key.
  //
  // By default the new section is appended at the end of the panel (same
  // as every other list-based element, whose visible order otherwise
  // just follows call order in element-managers.js — see that file's own
  // comment). `insertBeforeId`, when given, places the section right
  // before that existing element instead — e.g. pinning the top-notch
  // section to the very top of the panel, above the static
  // size/underframe fieldsets, which a plain call-order position could
  // never reach since those aren't JS-created at all.
  function ensureElementSection(key, label, addLabel, insertBeforeId){
    const containerId = `${key}List`;
    const addBtnId = `add${key.charAt(0).toUpperCase()}${key.slice(1)}Btn`;
    if (!document.getElementById(containerId)) {
      const fieldset = document.createElement('fieldset');
      // Picks the section's tint from css/styles.css (fieldset[data-section=…]).
      fieldset.dataset.section = key;
      fieldset.innerHTML = `
        <legend>${label}</legend>
        <div id="${containerId}"></div>
        <button type="button" id="${addBtnId}" class="btn-add">+ ${addLabel}</button>
      `;
      const controls = document.getElementById('controls');
      const beforeEl = insertBeforeId ? document.getElementById(insertBeforeId) : null;
      if (beforeEl) controls.insertBefore(fieldset, beforeEl);
      else controls.appendChild(fieldset);
    }
    return { containerId, addBtnId };
  }

  function createEmbeddableManager(cfg) {
    const { key, label, cableTargetLabel = null, cableTargetWhen = null, addLabel, dimensionsDefault = true, typeDefaults = null } = cfg;
    // Type selector: an explicit cfg.typeSelector always wins (custom
    // labels, e.g. the tray's "Лоток 60 см"). Otherwise, if the element
    // registered under this `key` (registerSimpleEmbeddable's paramsKey)
    // has more than one variant, the selector is built automatically from
    // its VARIANTS as "sku — label" — adding a variant to the element
    // file is then enough for it to appear in the UI. A single-variant
    // element gets no selector.
    const element = Elements.all().find(e => e.paramsKey === key);
    // Instance parameters (the element's `params`, see Shapes.applyParams):
    // one number field each; empty = the parameter's default.
    const params = cfg.params || (element && element.params) || [];
    // cfg.paramDefaults: { key: (inst, p) => number } replaces a parameter's
    // fixed default with a live one, like a function-valued inset.
    // A parameter with `variants` belongs to those variants only (the
    // circular cutout's diameter, the rectangular one's width).
    const paramsFor = (inst) => params.filter(prm => !prm.variants || prm.variants.includes(inst.type || (element && element.defaultVariant)));
    const paramDefault = (prm, inst, p) => evalVal((cfg.paramDefaults || {})[prm.key] ?? prm.default, inst, p);
    // Instance data that doesn't change the geometry (the outlet block's
    // colour): one select each, [{ key, label, options: [{ value, text }] }].
    // Starts on '' ("not set").
    const choices = cfg.choices || [];
    let typeSelector = cfg.typeSelector || null;
    if (!typeSelector && element && element.VARIANTS && Object.keys(element.VARIANTS).length > 1) {
      typeSelector = {
        label: 'Тип',
        options: Object.keys(element.VARIANTS).map(k => {
          const v = element.VARIANTS[k];
          return { value: k, text: v.sku && v.label ? `${v.sku} — ${v.label}` : (v.label || v.sku || k), hidden: !!v.hidden };
        })
      };
    }
    // Every element's UI section is auto-created from `key`+`label` — see
    // ensureElementSection — so there's no hand-written HTML to keep in
    // sync when adding a new element, and the panel's own visible order
    // is simply the order createEmbeddableManager is called in.
    const { containerId, addBtnId } = ensureElementSection(key, label, addLabel || `Добавить: ${label}`);
    const container = containerId, btn = addBtnId;
    // Defaults are kept as-is (raw) here since a value may be a function
    // (evaluated lazily per-instance, per-render — see evalVal) rather
    // than a plain literal.
    // Parts the element lets each instance change on its own: a pocket
    // turned apart from the rest (`pocketLayers`, the wireless charger)
    // and the engraving on the face, which can be switched off.
    const hasPocketRotation = !!(element && element.pocketLayers && element.pocketLayers.length);
    const hasEngraving = !!(element && element.VARIANTS && Object.values(element.VARIANTS)
      .some(v => (v.parts || []).some(pt => pt.layer === 'ENGRAVING')));
    const rawDefaults = {
      rotation: 0, mirror: 'none',
      ...(hasPocketRotation ? { pocketRotation: 0 } : {}),
      ...(hasEngraving ? { engraving: true } : {}),
      ...Object.fromEntries(choices.map(c => [c.key, ''])), ...cfg.defaults,
    };
    // New instances start on the element's own defaultVariant, so the
    // select shows what the geometry actually draws.
    if (typeSelector && rawDefaults.type === undefined && element && element.defaultVariant) {
      rawDefaults.type = element.defaultVariant;
    }
    // Retired variants (`hidden: true` on the variant or on the option) are
    // left out of the select, so new instances can't pick them — but a row
    // whose instance already uses one (an old project) still lists it, so
    // the select shows what the geometry draws.
    const visibleOptions = (inst) => typeSelector.options.filter(o => !o.hidden || o.value === inst.type);
    const showTypeSelector = typeSelector && typeSelector.options.filter(o => !o.hidden).length > 1;

    // Resolves a default value that may be a plain literal or a function
    // of (inst, p) — insetX/insetY/anchor can all be given either way.
    const evalVal = (val, inst, p) => typeof val === 'function' ? val(inst, p) : val;

    // Resolves the defaults for one instance's own `type`: the shared
    // rawDefaults, with anything present in typeDefaults[type] layered
    // on top — e.g. cablePocket's two sizes each declare their own
    // anchor/insetX/insetY as one flat object per type, instead of a
    // single function per field with a type check baked inside (which
    // gets harder to read the moment a third type shows up). Elements
    // with no typeDefaults at all (most of them) just get rawDefaults
    // back unchanged.
    function defaultsForType(type){
      if (!typeDefaults || !typeDefaults[type]) return rawDefaults;
      return { ...rawDefaults, ...typeDefaults[type] };
    }

    const mgr = UI.createInstanceListManager({
      containerId: container,
      addBtnId: btn,
      itemLabel: label,
      dimensionsDefault,
      // insetX/insetY are always started at null (empty) for a new
      // instance. `anchor` CAN be given as a function (or, via typeDefaults, a
      // different literal per type) too — unlike insetX/insetY, which
      // stay null until the person actually sets them and are evaluated
      // live on every render (so they track a changing default, like the
      // underframe's own position), `anchor` has no "placeholder"
      // concept in the UI, so it's resolved ONCE here at creation time
      // instead, using whatever `type` default is already set.
      defaults: () => {
        const d = defaultsForType(rawDefaults.type);
        return { ...d, anchor: evalVal(d.anchor, d, {}), insetX: null, insetY: null };
      },
      onChange: () => UI.render(),
      onFieldChange: () => UI.debouncedRender(),
      // Shift+click on an anchor-grid cell: switch the anchor and rewrite
      // insetX/insetY so the element's position on the tabletop is
      // unchanged (a plain click keeps the insets, so the element moves).
      // Current position is resolved with the same defaults the geometry
      // code sees (empty inset = live default), so blank fields work too.
      onAnchorShiftClick: (inst, newAnchor) => {
        const p = UI.readParams();
        const d = defaultsForType(inst.type);
        const curX = inst.insetX != null ? inst.insetX : evalVal(d.insetX, inst, p);
        const curY = inst.insetY != null ? inst.insetY : evalVal(d.insetY, inst, p);
        const bounds = { minX: 0, minY: 0, maxX: p.W, maxY: p.H };
        const point = Elements.resolveInset(inst.anchor, curX, curY, bounds);
        Object.assign(inst, { anchor: newAnchor }, Elements.insetsForPoint(newAnchor, point, bounds));
      },
      // Called whenever an existing instance's own `type` select changes
      // (see createInstanceListManager's generic field handler) — resets
      // `anchor` to the new type's own default, same one-time resolution
      // as instance creation above, so switching type doesn't leave a
      // stale anchor from the previous type sitting there unexplained.
      // insetX/insetY are deliberately left alone: if the person already
      // has a specific position they care about, changing type shouldn't
      // silently move it — they stay null (still showing this type's own
      // live placeholder default) unless the person had already
      // overridden them, in which case that override is preserved.
      onTypeChange: typeDefaults ? (inst) => {
        const d = defaultsForType(inst.type);
        if (d.anchor !== undefined) inst.anchor = evalVal(d.anchor, d, {});
      } : null,
      rowHtml: (inst, idx) => {
        let html = '';
        if (showTypeSelector || (typeSelector && visibleOptions(inst).length > 1)) {
          html += `
            <div class="field">
              <label>${typeSelector.label}</label>
              <select data-field="type" data-idx="${idx}">
                ${visibleOptions(inst).map(o => `<option value="${o.value}">${o.text}</option>`).join('')}
              </select>
            </div>`;
        }
        html += choices.map(c => `
            <div class="field">
              <label>${c.label}</label>
              <select data-field="${c.key}" data-idx="${idx}">
                <option value="">не указан</option>
                ${c.options.map(o => `<option value="${o.value}">${o.text}</option>`).join('')}
              </select>
            </div>`).join('');
        html += insetFieldsHtml(idx, inst);
        const own = paramsFor(inst);
        if (own.length) {
          html += '<div class="field-col">' + own.map(prm => `
            <div class="field">
              <label>${prm.label} <span class="unit">мм</span></label>
              <input type="number" data-field="${prm.key}" data-idx="${idx}" value="${inst[prm.key] != null ? inst[prm.key] : ''}" placeholder="${prm.default}"${prm.min != null ? ` min="${prm.min}"` : ''} step="1">
            </div>`).join('') + '</div>';
        }
        if (hasPocketRotation) {
          html += `
            <div class="field">
              <label>Повернуть выемку <span class="unit">°, CCW</span></label>
              <input type="number" data-field="pocketRotation" data-idx="${idx}" value="${inst.pocketRotation || 0}" step="1">
            </div>`;
        }
        if (hasEngraving) {
          html += `
            <div class="toggle-row">
              <span>Гравировка</span>
              <label class="switch">
                <input type="checkbox" data-field="engraving" data-idx="${idx}">
                <span class="track"></span>
              </label>
            </div>`;
        }
        if (cableTargetLabel && (!cableTargetWhen || cableTargetWhen(inst))) {
          html += cableTargetSelectHtml(idx, inst, cableTargetLabel);
        }
        return html;
      }
    });

    // Refreshes every row's placeholder (the greyed-out number shown when
    // insetX/insetY is empty) to that instance's own type's current
    // default — called on every render, since the default itself can
    // depend on other params (e.g. the underframe's own position).
    mgr.updatePlaceholders = (p) => {
      const containerEl = document.getElementById(container);
      if (!containerEl) return;

      containerEl.querySelectorAll('.instance-row').forEach((row, idx) => {
        const inst = mgr.items[idx];
        if (!inst) return;

        const d = defaultsForType(inst.type);
        const defX = evalVal(d.insetX, inst, p);
        const defY = evalVal(d.insetY, inst, p);

        const inpX = row.querySelector('input[data-field="insetX"]');
        if (inpX && defX != null) inpX.placeholder = defX;

        const inpY = row.querySelector('input[data-field="insetY"]');
        if (inpY && defY != null) inpY.placeholder = defY;

        for (const prm of params) {
          const inp = row.querySelector(`input[data-field="${prm.key}"]`);
          if (inp) inp.placeholder = paramDefault(prm, inst, p);
        }
      });

      updateCableTargetOptions(container, mgr.items, p);
    };

    // Hands the geometry code a plain array with every instance's own
    // defaults already resolved (insetX/insetY filled in from
    // defaultsForType wherever the person left them empty) — the rest of
    // the app only ever deals in concrete numbers, never null-or-default.
    mgr.resolveItems = (p) => mgr.items.map(it => {
      const d = defaultsForType(it.type);
      const out = {
        ...it,
        insetX: it.insetX != null ? it.insetX : evalVal(d.insetX, it, p),
        insetY: it.insetY != null ? it.insetY : evalVal(d.insetY, it, p)
      };
      for (const prm of params) if (out[prm.key] == null) out[prm.key] = paramDefault(prm, it, p);
      return out;
    });

    return mgr;
  }

  Object.assign(UI, {
    anchorGridHtml, transformFieldsHtml, cableTargetSelectHtml, updateCableTargetOptions, insetFieldsHtml,
    ensureElementSection, createEmbeddableManager,
  });
})();
