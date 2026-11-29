// 変換結果（翻訳と音声）を1つのファイルに書き出す／読み込む。
// 別の端末（例: 自宅PC → スマホ）へ持っていくための機能です。鍵や利用料金の情報はファイルに入れません。
//
// ファイルの形（拡張子 .ytjp）:
//   [目印 "YTJP1\n" 6バイト][見出しの長さ 4バイト][見出し(JSON)][音声データを順に連結]
//   見出し: { format, videoId, title, voice, segments:[{start,end,text,audioDur?}], audio:[{i, size, type}], thumb? }
//   thumb: 一覧用のサムネイル画像（320×180、data: で始まる文字列）。無いファイル（古い形式）もそのまま読み込める
import * as db from './db.js';
import { addItem } from './store.js';
import { isValidThumb } from './thumb.js';

const MAGIC = 'YTJP1\n';
const MAX_HEADER = 20 * 1024 * 1024;
const ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function formatSize(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ファイル名に使えない記号 → 見た目の近い全角の文字
const UNSAFE = { '\\': '＼', '/': '／', ':': '：', '*': '＊', '?': '？', '"': '”', '<': '＜', '>': '＞', '|': '｜' };
const MAX_NAME_CHARS = 80;    // 長すぎるタイトルを切る長さ（文字数）
const MAX_NAME_BYTES = 200;   // 同（保存時の大きさ。多くの端末で、ファイル名は255バイトまで）
// Windows で特別な意味を持つ名前（そのままではファイル名にできない）
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// 書き出すファイルの名前を決める: 「動画タイトル.ytjp」。タイトルが無いときは「ytjp-<動画ID>.ytjp」
export function exportFilename(title, videoId) {
  const fallback = `ytjp-${videoId}.ytjp`;
  let name = String(title ?? '');
  if (name.trim() === `動画 ${videoId}`) return fallback;   // 名前を付けずに変換したときの仮の名前
  name = name
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')   // 改行などの制御文字・見えない文字は取り除く
    .replace(/[\\/:*?"<>|]/g, (ch) => UNSAFE[ch])
    .replace(/\s+/g, ' ');
  const trim = (t) => t.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');   // 前後の空白と、先頭・末尾のドット
  name = trim(name);
  // 長すぎるタイトルは切る（絵文字などを途中で割らないよう、1文字ずつ数える）
  const encoder = new TextEncoder();
  let out = '', bytes = 0, count = 0;
  for (const ch of name) {
    const size = encoder.encode(ch).length;
    if (count >= MAX_NAME_CHARS || bytes + size > MAX_NAME_BYTES) break;
    out += ch; bytes += size; count++;
  }
  name = trim(out);
  if (!name) return fallback;
  if (RESERVED.test(name)) name = `_${name}`;
  return `${name}.ytjp`;
}

// 戻り値: { blob, filename, audioCount }
export async function exportVideo(videoId) {
  const rec = await db.getTranscript(videoId);
  if (!rec) throw new Error('この動画には、書き出せる変換結果がありません。');
  const blobs = [];
  const audio = [];
  for (let i = 0; i < rec.segments.length; i++) {
    const blob = await db.getAudio(videoId, i);
    if (!blob) continue;
    audio.push({ i, size: blob.size, type: blob.type || 'audio/mpeg' });
    blobs.push(blob);
  }
  const header = new TextEncoder().encode(JSON.stringify({
    format: 1, videoId, title: rec.title, voice: rec.voice || null, segments: rec.segments, audio,
    ...(isValidThumb(rec.thumb) ? { thumb: rec.thumb } : {}),
  }));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, header.length, true);
  return {
    blob: new Blob([MAGIC, length, header, ...blobs], { type: 'application/octet-stream' }),
    filename: exportFilename(rec.title, videoId),
    audioCount: audio.length,
  };
}

// ブラウザの「ダウンロード」としてファイルを保存する
export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ファイルの見出しを読む（中身は外から来たものなので、形を確かめてから使う）
export async function readHeader(file) {
  const bad = () => new Error('このアプリで書き出したファイル（.ytjp）ではないようです。');
  if (file.size < MAGIC.length + 4) throw bad();
  const head = new Uint8Array(await file.slice(0, MAGIC.length + 4).arrayBuffer());
  if (new TextDecoder().decode(head.slice(0, MAGIC.length)) !== MAGIC) throw bad();
  const headerLen = new DataView(head.buffer).getUint32(MAGIC.length, true);
  const dataStart = MAGIC.length + 4 + headerLen;
  if (headerLen > MAX_HEADER || dataStart > file.size) throw bad();

  let h;
  try { h = JSON.parse(await file.slice(MAGIC.length + 4, dataStart).text()); } catch { throw bad(); }
  if (!h || h.format !== 1 || !ID_RE.test(h.videoId) || !Array.isArray(h.segments) || !Array.isArray(h.audio)) throw bad();

  const segments = h.segments.map((s) => {
    const seg = { start: Number(s.start), end: Number(s.end), text: String(s.text ?? '') };
    if (Number.isFinite(s.audioDur) && s.audioDur > 0) seg.audioDur = s.audioDur;
    return seg;
  });
  if (!segments.length || segments.some(s => !Number.isFinite(s.start) || !Number.isFinite(s.end) || !s.text)) throw bad();

  let offset = dataStart;
  const audio = [];
  for (const a of h.audio) {
    const ok = Number.isInteger(a.i) && a.i >= 0 && a.i < segments.length && Number.isInteger(a.size) && a.size > 0;
    if (!ok || offset + a.size > file.size) throw new Error('ファイルが途中で切れているか、壊れています。もう一度移し直してください。');
    audio.push({ i: a.i, offset, size: a.size, type: /^audio\/[\w.+-]+$/.test(a.type) ? a.type : 'audio/mpeg' });
    offset += a.size;
  }
  return {
    videoId: h.videoId,
    title: String(h.title || `動画 ${h.videoId}`).slice(0, 200),
    voice: typeof h.voice === 'string' ? h.voice : null,
    thumb: isValidThumb(h.thumb) ? h.thumb : '',
    segments, audio,
  };
}

// 読み込んでこのブラウザに保存する。onProgress(済んだ数, 全体の数)
export async function importVideo(file, header, onProgress = () => {}) {
  navigator.storage?.persist?.().catch(() => {});   // 保存したデータを、ブラウザに勝手に消されにくくする
  const { videoId, title, voice, segments, audio, thumb } = header;
  await db.deleteVideo(videoId);
  for (let n = 0; n < audio.length; n++) {
    const a = audio[n];
    // いったんメモリに読み込んでから保存する（元のファイルが消えても再生できるように）
    const bytes = await file.slice(a.offset, a.offset + a.size).arrayBuffer();
    await db.putAudio(videoId, a.i, new Blob([bytes], { type: a.type }));
    onProgress(n + 1, audio.length);
  }
  await db.putTranscript({ videoId, title, segments, source: 'import', voice, ...(thumb ? { thumb } : {}) });
  addItem({
    videoId, title, segmentCount: segments.length, status: 'done',
    voice: audio.length ? 'google' : 'browser',
  });
}
