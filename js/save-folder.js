// 書き出しの保存先フォルダを覚えておく（パソコンのChrome・Edge向け。File System Access API）。
// 一度選んだフォルダの「取っ手」（FileSystemDirectoryHandle）を、このブラウザの中（IndexedDB）に保存します。
// 対応していないブラウザ（スマホなど）では使えず、今までどおりのダウンロードになります。
//
// 変換結果を入れているデータベース（ytjp）とは別のデータベースにしています。
// （既存のデータベースの作りを変えると、古い版のタブが開いている間は開けなくなることがあるため）
const DB_NAME = 'ytjp-folder';
const STORE = 'handles';
const KEY = 'export';

export const folderSupported = typeof window.showDirectoryPicker === 'function';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// 覚えているフォルダ（無ければ null）
export async function getFolder() {
  if (!folderSupported) return null;
  return (await run('readonly', s => s.get(KEY)).catch(() => null)) || null;
}

// フォルダを選ぶ画面を出して覚える。利用者がやめたときは null
export async function chooseFolder() {
  let handle;
  try {
    handle = await window.showDirectoryPicker({ id: 'ytjp-export', mode: 'readwrite' });
  } catch (err) {
    if (err.name === 'AbortError') return null;
    throw err;
  }
  await run('readwrite', s => s.put(handle, KEY));
  return handle;
}

export const forgetFolder = () => run('readwrite', s => s.delete(KEY));

// 書き込みの許可を確かめ、切れていれば求める（利用者がボタンを押した直後に呼ぶこと）。
// 戻り値: 許可があれば true
export async function ensureWritable(handle) {
  const opts = { mode: 'readwrite' };
  try {
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    return (await handle.requestPermission(opts)) === 'granted';
  } catch {
    return false;
  }
}

// 同じ名前のファイルがあれば「名前 (2).ytjp」のように番号を付けた、空いている名前を返す
async function freeName(handle, filename) {
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : '';
  for (let n = 1; n < 1000; n++) {
    const name = n === 1 ? filename : `${base} (${n})${ext}`;
    try {
      await handle.getFileHandle(name);     // あれば次の番号へ
    } catch (err) {
      if (err.name === 'NotFoundError') return name;
      throw err;
    }
  }
  throw new Error('同じ名前のファイルが多すぎます。');
}

// フォルダに保存する（上書きはしない）。戻り値: 実際に付けたファイル名
export async function saveToFolder(handle, blob, filename) {
  const name = await freeName(handle, filename);
  const file = await handle.getFileHandle(name, { create: true });
  const writable = await file.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (err) {
    await writable.abort?.().catch(() => {});
    await handle.removeEntry(name).catch(() => {});   // 書きかけの空ファイルを残さない
    throw err;
  }
  return name;
}
