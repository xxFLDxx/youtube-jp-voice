// 画面の切り替え（#/ = URL入力、#/list = 変換一覧、#/watch/動画ID = 再生、
// #/settings = 設定、#/resume/動画ID = 変換の続き）
import { renderInput } from './views/input.js';
import { renderList } from './views/list.js';
import { renderWatch } from './views/watch.js';
import { renderSettings } from './views/settings.js';
import { takeIncoming } from './receive.js';
import { startUpdateCheck } from './update-check.js';
import { h } from './dom.js';

const root = document.getElementById('view');
let cleanup = null;

function route() {
  cleanup?.();
  cleanup = null;
  root.replaceChildren();

  // ブックマークレットから開かれた場合は、受け渡しの指定を取り出してURL入力画面へ
  const incoming = takeIncoming();
  if (incoming) {
    cleanup = renderInput(root, { incoming });
    document.querySelectorAll('[data-nav]').forEach(a => a.toggleAttribute('aria-current', a.dataset.nav === 'input'));
    return;
  }

  const hash = location.hash.replace(/^#\/?/, '');
  const [name, arg] = hash.split('/');
  let nav = 'input';
  if (name === 'list') { nav = 'list'; renderList(root); }
  else if (name === 'watch' && arg) { nav = 'list'; cleanup = renderWatch(root, decodeURIComponent(arg)); }
  else if (name === 'settings') { nav = 'settings'; renderSettings(root); }
  else if (name === 'resume' && arg) cleanup = renderInput(root, { resumeId: decodeURIComponent(arg) });
  else cleanup = renderInput(root);

  document.querySelectorAll('[data-nav]').forEach(a =>
    a.toggleAttribute('aria-current', a.dataset.nav === nav));
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
route();

// アプリの新しい版が出ていたら、画面の上に知らせる
const updater = startUpdateCheck({
  onUpdate() {
    if (document.getElementById('update-banner')) return;
    document.querySelector('.app-header').after(
      h('div', { id: 'update-banner', class: 'update-banner', role: 'status' },
        h('span', {}, 'アプリの新しい版があります。変換中でなければ、更新してください。'),
        h('button', { type: 'button', class: 'primary', onclick: () => location.reload() }, '最新版に更新'),
      ));
  },
});
window.__ytjpCheckForUpdate = updater.check;   // 動作確認用

