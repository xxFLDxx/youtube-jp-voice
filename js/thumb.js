// 変換一覧のサムネイル。
// 1. 変換データに保存してある画像（ブックマークレットがYouTubeのページから渡したもの、
//    または書き出しファイルに入っていたもの）があれば、それを表示する。ネットには取りに行かない。
// 2. 無ければ、YouTubeの画像を大きいサイズから順に試す。
//    灰色の「…」の代わりの画像（幅120px）が返ってきたら、次のサイズを試す。
// 3. どれもだめなら、動画の名前を入れた簡単な代わりの表示にする。
import { h } from './dom.js';
import * as db from './db.js';

export const THUMB_W = 320;
export const THUMB_H = 180;
const MAX_THUMB_CHARS = 200_000;                       // 保存する画像の上限（約150KB）
const SIZES = ['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault'];
const PLACEHOLDER_WIDTH = 120;                         // YouTubeの灰色の代わりの画像の幅

// 保存してよい形の画像か（外から来たデータなので確かめる）
export function isValidThumb(value) {
  return typeof value === 'string' && value.length <= MAX_THUMB_CHARS
    && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value);
}

function load(url, cors) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';   // 中身を読み取れる形で受け取る（相手が許している場合だけ成功する）
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('load failed'));
    img.src = url;
  });
}

// 画像を一覧用の大きさ（320×180）に縮めて、保存できる形（文字列）にする
function shrink(img) {
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  // 縦長（4:3）の画像は上下の黒帯を切り落として 16:9 にする
  const want = THUMB_W / THUMB_H;
  let sw = img.naturalWidth, sh = img.naturalHeight, sx = 0, sy = 0;
  if (sw / sh < want) { const nh = sw / want; sy = (sh - nh) / 2; sh = nh; }
  else { const nw = sh * want; sx = (sw - nw) / 2; sw = nw; }
  canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, THUMB_W, THUMB_H);
  return canvas.toDataURL('image/jpeg', 0.8);
}

// YouTubeの画像を大きいサイズから順に試す。戻り値: { url, dataUrl（読み取れたときだけ） } | null
async function findOnline(videoId) {
  for (const size of SIZES) {
    const url = `https://i.ytimg.com/vi/${videoId}/${size}.jpg`;
    for (const cors of [true, false]) {
      try {
        const img = await load(url, cors);
        if (img.naturalWidth <= PLACEHOLDER_WIDTH) break;          // 灰色の代わりの画像 → 次のサイズへ
        let dataUrl = null;
        if (cors) { try { dataUrl = shrink(img); } catch { dataUrl = null; } }
        return { url, dataUrl };
      } catch { /* 読み取れる形で受け取れなければ、表示だけの形でもう一度。それもだめなら次のサイズへ */ }
    }
  }
  return null;
}

function fallback(title) {
  return h('span', { class: 'thumb thumb-fallback', 'aria-hidden': 'true' },
    h('span', { class: 'thumb-fallback-mark' }, '▶'),
    h('span', { class: 'thumb-fallback-title' }, title || ''));
}

// 一覧に置くサムネイルの要素を返す（中身はあとから入る）
export function thumbnail({ videoId, title }) {
  const box = h('span', { class: 'thumb-box' });
  const show = (src) => box.replaceChildren(h('img', { class: 'thumb', src, alt: '', width: THUMB_W, height: THUMB_H }));

  (async () => {
    const rec = await db.getTranscript(videoId).catch(() => null);
    if (rec && isValidThumb(rec.thumb)) return show(rec.thumb);          // 保存済みの画像（ネット不要）
    const found = navigator.onLine === false ? null : await findOnline(videoId);
    if (!found) return box.replaceChildren(fallback(title));
    show(found.dataUrl || found.url);
    // 読み取れた画像は変換データに保存しておく（次からネット不要になり、書き出しファイルにも入る）
    if (rec && found.dataUrl && isValidThumb(found.dataUrl)) {
      const latest = await db.getTranscript(videoId).catch(() => null);
      if (latest && !latest.thumb) db.putTranscript({ ...latest, thumb: found.dataUrl }).catch(() => {});
    }
  })();
  return box;
}
