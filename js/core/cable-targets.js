// ============================================================================
// CableTargets — what a cable channel can be sent to, and how it is named in
// a project: 'tslot:<n>', 'smallPocket:<n>', 'bigPocket:<n>', n counted from 0
// among the list's items of that kind ('none': no channel). Everything that
// numbers targets goes through here: the target selects, the channels
// themselves (js/elements/logic/cable-channels.js) and the remapping below.
//
// A number is only good while the lists stay as they are. follow() keeps
// every channel on the very cutout or pocket it was sent to when one is
// removed or changes its type; a channel whose target is gone gets 'none',
// never a neighbour. Pure functions of the lists ({ key: [items] }).
// ============================================================================
const CableTargets = (() => {
  const KINDS = [
    { kind: 'tslot', list: 'topNotches', label: 'Т-вырез', is: (i) => i.type === 'tslot' && i.width > 0 },
    { kind: 'bigPocket', list: 'cablePockets', label: 'Большой карман', is: (i) => i.type === 'big' },
    { kind: 'smallPocket', list: 'cablePockets', label: 'Малый карман', is: (i) => i.type === 'small' },
  ];

  // Every target there is: [{ value, label, kind, item }].
  /** @param {Record<string, Instance[]> | Params} lists */
  function all(lists){
    return KINDS.flatMap(({ kind, list, label, is }) => (lists[list] || []).filter(is)
      .map((item, n) => ({ value: `${kind}:${n}`, label: `${label} №${n + 1}`, kind, item })));
  }
  // The one a cableTarget names, or null.
  /** @param {Record<string, Instance[]> | Params} lists @param {string} value */
  function find(lists, value){
    return all(lists).find(t => t.value === value) || null;
  }

  // Runs change(), which edits the lists in place, and renumbers the
  // channels' targets after it. `getLists` is called before and after.
  /** @param {() => Record<string, Instance[]>} getLists @param {() => void} change */
  function follow(getLists, change){
    const before = getLists(), targets = all(before), sent = [];
    for (const items of Object.values(before)) for (const item of items || []) {
      const t = item.cableTarget && targets.find(x => x.value === item.cableTarget);
      if (t) sent.push([item, t.item]);
    }
    change();
    const after = all(getLists());
    for (const [item, target] of sent) {
      const t = after.find(x => x.item === target);
      item.cableTarget = t ? t.value : 'none';
    }
  }

  return { all, find, follow };
})();
