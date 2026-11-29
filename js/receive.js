// ブックマークレットから文字起こしを受け取る。
// 受け渡し方は2通り（ブックマークレット側が大きさで選ぶ）:
//   1. アドレスの # 以降に載せる:  #/receive?d=<文字起こし>    … ふつうの長さ
//   2. postMessage（タブ同士の通信）: #/receive?n=<合言葉>      … とても長いとき
// どちらも「YouTubeのページで押したブックマークレット」からのものだけを受け取ります。
import { isValidThumb } from './thumb.js';

const YOUTUBE_ORIGINS = ['https://www.youtube.com', 'https://m.youtube.com', 'https://music.youtube.com'];
const MAX_CHARS = 5_000_000;
const NONCE_RE = /^[0-9a-f]{32}$/;

// 開かれたときのアドレスに受け渡しの指定があれば取り出す（アドレスからはすぐ消す）。
// 戻り値: null | { kind: 'data', text, thumb } | { kind: 'message', nonce } | { kind: 'rejected' }
//   thumb: サムネイル画像（無ければ ''）
export function takeIncoming() {
  const m = location.hash.match(/^#\/receive\?(.*)$/s);
  if (!m) return null;
  const params = new URLSearchParams(m[1]);
  history.replaceState(null, '', location.pathname + location.search + '#/');

  const nonce = params.get('n');
  if (nonce) return NONCE_RE.test(nonce) && window.opener ? { kind: 'message', nonce } : { kind: 'rejected' };

  const text = params.get('d');
  if (!text) return { kind: 'rejected' };
  // YouTubeのページから開かれたときだけ受け取る（ほかのサイトのリンクなどで勝手に入力されないように）
  let from = '';
  try { from = new URL(document.referrer).origin; } catch { /* 開いた元が分からない */ }
  if (!YOUTUBE_ORIGINS.includes(from) || text.length > MAX_CHARS) return { kind: 'rejected' };
  const thumb = params.get('t');
  return { kind: 'data', text, thumb: isValidThumb(thumb) ? thumb : '' };
}

// postMessage で文字起こしが届くのを待つ。届かなければエラーにする。戻り値: { text, thumb }
export function waitForTranscript(nonce, { timeoutMs = 10_000 } = {}) {
  return new Promise((resolve, reject) => {
    const opener = window.opener;
    const finish = (fn, value) => {
      clearInterval(hello);
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      fn(value);
    };
    function onMessage(e) {
      // このタブを開いたページ（＝ブックマークレットを押したYouTubeのページ）からの、合言葉が合うものだけ
      if (e.source !== opener || !YOUTUBE_ORIGINS.includes(e.origin)) return;
      const d = e.data;
      if (!d || d.type !== 'ytjp-transcript' || d.nonce !== nonce) return;
      if (typeof d.text !== 'string' || d.text.length > MAX_CHARS) return finish(reject, new Error('too large'));
      finish(resolve, { text: d.text, thumb: isValidThumb(d.thumb) ? d.thumb : '' });
    }
    window.addEventListener('message', onMessage);
    // 「受け取る準備ができた」と知らせる（相手が聞き始める前に送ってしまっても届くよう、何度か送る）
    const sayReady = () => {
      for (const origin of YOUTUBE_ORIGINS) {
        try { opener.postMessage({ type: 'ytjp-ready', nonce }, origin); } catch { /* 相手がいない */ }
      }
    };
    sayReady();
    const hello = setInterval(sayReady, 400);
    const timer = setTimeout(() => finish(reject, new Error('timeout')), timeoutMs);
  });
}
