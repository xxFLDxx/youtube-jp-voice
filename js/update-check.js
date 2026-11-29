// アプリが新しくなっているのに、ブラウザが古いファイルを使い続けていないかを確かめる。
// （タブを開いたままにしていたり、ブラウザが保存しておいた古いファイルで開いたりすると、
//   更新が反映されないことがあるため）
// 新しい版が見つかったら、画面の上に「最新版に更新」ボタンを出す。自動では再読み込みしない
// （変換の途中などで勝手に画面が切り替わらないように）。
const CHECK_INTERVAL_MS = 10 * 60 * 1000;
const FILE_RE = /\.(js|css|json)$/;

// このページが読み込んだ、アプリ自身のファイル（プログラム・見た目・ページ本体）
function appFiles() {
  const base = new URL('.', location.href).href;
  const urls = new Set([location.origin + location.pathname]);
  for (const entry of performance.getEntriesByType('resource')) {
    const url = entry.name.split(/[?#]/)[0];
    if (url.startsWith(base) && FILE_RE.test(url) && !url.includes('/data/')) urls.add(url);
  }
  return [...urls];
}

async function fingerprint(url, cache) {
  const res = await fetch(url, { cache });
  if (!res.ok) throw new Error(String(res.status));
  const bytes = await res.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function startUpdateCheck({ onUpdate }) {
  let loaded = null;       // このページが実際に使っているファイルの中身（開いた時点のもの）
  let lastCheck = 0;
  let found = false;

  async function check() {
    if (found || !navigator.onLine) return;
    lastCheck = Date.now();
    try {
      if (!loaded) {
        // 開いた時点でブラウザが使ったファイル（保存してあったもの）を記録する
        loaded = new Map();
        for (const url of appFiles()) loaded.set(url, await fingerprint(url, 'force-cache'));
      }
      // サーバーにある最新のファイルと比べる（同時に、ブラウザが保存している古いファイルも新しくなる）
      for (const [url, was] of loaded) {
        if (await fingerprint(url, 'no-cache') !== was) {
          found = true;
          onUpdate();
          return;
        }
      }
    } catch { /* 通信できないときなどは、次の機会にもう一度確かめる */ }
  }

  // 開いた直後に1回、その後はタブに戻ってきたとき（前回から10分以上たっていれば）に確かめる
  setTimeout(check, 3000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > CHECK_INTERVAL_MS) check();
  });
  return { check };
}
