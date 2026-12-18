// ============================================================================
// UI element managers — the panel's section of every repeatable element:
// its titles and what its rows offer. Where an element goes by default and
// what a new one starts with is not here but in
// js/elements/logic/placement.js, which also sets the lists' order.
//
// An element with a `ui` block in its data file (js/elements/*.js) needs no
// line here; SECTIONS is for the others: `cableTargetLabel` gives the rows a
// cable-channel select (`cableTargetWhen`: only some of them),
// `typeSelector` replaces the one built from the variants.
// ============================================================================

(function(){
  // Cutouts in the tabletop's own back edge (js/elements/logic/tabletop.js):
  // a plain list, no anchor, rotation or mirror.
  const topNotchMgr = (() => {
    const { containerId, addBtnId } = UI.ensureElementSection('topNotches', 'Вырезы для проводов', 'Добавить вырез');

    const rowHtml = (inst, idx) => `
      <div class="field">
        <label>Тип выреза</label>
        <select data-field="type" data-idx="${idx}">
          <option value="tslot">Т-образный</option>
          <option value="rect">Прямоугольный</option>
        </select>
      </div>
      <div class="row2">
        <div class="field">
          <label>Ширина выреза <span class="unit">мм</span></label>
          <input type="number" data-field="width" data-idx="${idx}" value="${inst.width}" min="0" step="1">
        </div>
        <div class="field">
          <label>Смещение <span class="unit">мм</span></label>
          <input type="number" data-field="offset" data-idx="${idx}" value="${inst.offset}" step="1">
        </div>
      </div>
      <div class="field">
        <label>Скругление углов <span class="unit">мм</span></label>
        <input type="number" data-field="r" data-idx="${idx}" value="${inst.r}" min="0" step="1">
      </div>`;

    const mgr = UI.createInstanceListManager({
      containerId, addBtnId, itemLabel: 'Вырез',
      dimensionsDefault: true,
      defaults: () => Placement.newItem('topNotches'),
      onChange: () => UI.render(),
      onFieldChange: () => UI.debouncedRender(),
      rowHtml,
    });

    mgr.updatePlaceholders = () => {};
    return mgr;
  })();

  const SECTIONS = {
    pults: {
      label: 'Пульты управления', addLabel: 'Добавить пульт',
      // Only the built-in pults have a pocket to route channels from (their
      // cableNode / cableNodes).
      cableTargetLabel: 'Кабель-канал',
      cableTargetWhen: (inst) => inst.type === 'embeddedUsb' || inst.type === 'jetDeskEmbedded',
    },
    chargers: { label: 'Беспроводные зарядки', addLabel: 'Добавить зарядку', cableTargetLabel: 'Кабель-канал' },
    trays: {
      label: 'Лотки для сетевого фильтра', addLabel: 'Добавить лоток',
      typeSelector: { label: 'Тип лотка', options: [{value:'HOOK', text:'Лоток 60 см (HOOK)'}, {value:'60', text:'Лоток 60 см (старый)', hidden: true}, {value:'80', text:'Лоток 80 см', hidden: true}] },
    },
    pullouts: { label: 'Выдвижные подставки', addLabel: 'Добавить подставку' },
    usbChargers: { label: 'Торцевые USB-зарядки', addLabel: 'Добавить USB-зарядку', cableTargetLabel: 'Кабель-канал' },
    usbHubs: { label: 'USB-C хабы', addLabel: 'Добавить USB-C хаб', cableTargetLabel: 'Кабель-канал' },
    pcHolders: { label: 'Подвесы для ПК', addLabel: 'Добавить подвес' },
    cablePockets: { label: 'Кабельные выемки', addLabel: 'Добавить выемку', typeLabel: 'Тип выемки' },
    lights: { label: 'Подсветка', addLabel: 'Добавить подсветку' },
    // no type select: it follows the light
    lightPsus: { label: 'Блоки питания подсветки', addLabel: 'Добавить блок питания', typeSelector: { label: 'Тип', options: [] } },
    lightButtons: { label: 'Кнопки подсветки', addLabel: 'Добавить кнопку' },
  };

  // One { key, mgr } per list of the project, in Placement's order: the
  // form, saving and loading all loop over it.
  UI.ELEMENT_MANAGERS = Placement.keys().map(key => {
    if (key === 'topNotches') return { key, mgr: topNotchMgr };
    const def = Elements.allDefs().find(d => d.paramsKey === key);
    return { key, mgr: UI.createEmbeddableManager({ key, ...(SECTIONS[key] || def.ui) }) };
  });

  // Panel order of the element sections: the order of the data files in
  // index.html (the elements:begin block), right after the top-notch
  // section, whether a section's manager is hand-written or automatic.
  let prev = document.getElementById('topNotchesList').closest('fieldset');
  for (const def of Elements.allDefs()) {
    const list = def.paramsKey && document.getElementById(`${def.paramsKey}List`);
    if (!list) continue;
    const section = list.closest('fieldset');
    prev.after(section);
    prev = section;
  }
})();
