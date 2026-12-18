// ============================================================================
// UI app: the layout checks' badge — a small "⚠ N" in the preview's
// bottom-left corner when js/core/validate.js finds something, nothing at
// all otherwise. It never blocks anything: a click opens the list, a click
// on a line goes to the settings of the element it is about. Runs a moment after the
// preview settles (the checks are a few times slower than drawing).
// UI.validate() returns the same list, for tools and the console.
// ============================================================================

(function(){
  const el = UI.el;
  const badge = el('issuesBadge');
  const list = el('issuesList');
  const DELAY_MS = 400;

  let timer = null;
  let issues = [];

  function validate(opts = {}){
    const p = UI.readParams();
    return Validate.run(p, { frameArticle: el('frameArticle').value, changes: UI.drawingChanges(), ...opts });
  }
  // A project whose drawing is not what it was when saved: its list opens by
  // itself, once, with the first checks after loading.
  let openOnce = false;

  function escapeHtml(s){
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function show(){
    const errors = issues.filter(i => i.level === 'error').length;
    badge.hidden = !issues.length;
    badge.classList.toggle('has-errors', errors > 0);
    badge.textContent = `⚠ ${issues.length}`;
    badge.title = issues.map(i => '• ' + i.message).join('\n');
    if (!issues.length) list.hidden = true;
    else if (openOnce) list.hidden = false;
    openOnce = false;
    list.innerHTML = issues.map((i, n) =>
      `<div class="issue issue-${i.level}" data-n="${n}">${escapeHtml(i.message)}</div>`).join('');
  }

  function check(){
    try { issues = validate(); }
    catch (err) { console.error(err); issues = []; }
    show();
  }

  badge.addEventListener('click', () => { list.hidden = !list.hidden; });
  list.addEventListener('click', (e) => {
    const line = e.target.closest('.issue');
    const issue = line && issues[+line.dataset.n];
    const source = issue && issue.sources.find(s => s.key !== 'tabletop');
    if (source && UI.goToElement) UI.goToElement(source);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') list.hidden = true; });

  UI.onRender(() => {
    clearTimeout(timer);
    timer = setTimeout(check, DELAY_MS);
  });

  UI.validate = validate;
  UI.refreshChecks = check;
  UI.openIssuesOnce = () => { openOnce = true; };
})();
