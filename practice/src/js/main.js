// Entry point: load the content bundle, migrate saved state, then start the UI.
import { st } from './state.js';
import { load, saver } from './store.js';
import { resolveCollection } from './model.js';
import { initEvents, evOnce, sessionStart } from './events.js';
import { initTheme, initChrome, applyZoom } from './chrome.js';
import { render, initTopicControls, goHome, browseExams } from './practice.js';
import { initTimed } from './timed.js';
import { initSelector, select, fromURL } from './selector.js';
import { $ } from './util.js';
import { initSort } from './sort.js';
import { initSaveNotice } from './save-notice.js';
import { initFeedback } from './feedback.js';
import { prefetchRuntimes } from './runtimes.js';
import { initNav, navReady } from './nav.js';
import { initPlayground } from './playground.js';
import { recordVisit } from './version-notice.js';
import { initOffline } from './offline.js';

const TAG = document.currentScript || document.querySelector('script[data-content]'), CONTENT = TAG.dataset.content;
st.gleam = { worker: TAG.dataset.gleamWorker, base: TAG.dataset.gleamBase };
st.py = { worker: TAG.dataset.pyWorker, base: TAG.dataset.pyBase };
st.runtimes = JSON.parse(document.getElementById('runtimes').textContent);
const saveNotice = initSaveNotice(() => st.save());
const reportSaving = status => { saveNotice(status); if (!status.ok) evOnce('save:' + status.reason, 'save_blocked', { v: status.reason, src: status.operation }); };
initFeedback();
initOffline(); // the service worker, before anything else is fetched

async function boot() {
  const bank = await fetch(CONTENT).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  const ids = bank.collections.map(c => c.id);
  const updated = await recordVisit(TAG.dataset.version);
  st.bank = bank;
  st.S = load({ legacyOrder: bank.legacyOrder, defaultCollection: bank.defaultCollection, collections: ids }, undefined, reportSaving);
  st.save = saver(st.S, undefined, reportSaving);
  for (const id of ids) st.views[id] = resolveCollection(bank, id);
  initEvents(); initTheme();
  // A URL that names a collection wins; otherwise the last one used (Midterm 3 for people with schema-2 data).
  select(fromURL() || st.S._c, { initial: true });
  sessionStart();
  initNav(); // the exam or view the URL names, if any
  initSelector(); initChrome(); initSort(); initTopicControls();
  $('#home').onclick = e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); goHome(); };
  $('#exb').onclick = browseExams;
  prefetchRuntimes(); // before the first render, which may ask to start a runtime once it's downloaded
  render(); applyZoom(true);
  initTimed();
  await initPlayground(); // opens it for a playground link or a share link
  navReady();
  if (updated) {
    const notice = $('#version-notice');
    notice.hidden = false;
    notice.querySelector('[role=status]').textContent = 'The practice site has been updated.';
    notice.querySelector('button').onclick = () => { notice.hidden = true; };
  }
}
boot().catch(err => {
  console.error(err);
  $('#m').innerHTML = `<div class="note"><b>Couldn’t load the questions.</b> Check your connection and reload the page. <span class="mut">(${String(err.message || err).replace(/[<>&]/g, '')})</span></div>`;
});
