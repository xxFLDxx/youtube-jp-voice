// 拡大モード: 再生画面を全画面にして（できる端末では横向きに固定し）、映像を指で拡大・移動できるようにする。
// YouTubeの埋め込みは指の操作を自分で受け取ってしまうため、拡大モード中だけ透明な層（layer）を
// 映像の上に置いて操作を受け、再生などはアプリ側のボタン（bar）で行う。
const MAX_SCALE = 5;
const BAR_VISIBLE_MS = 4000;

export function createZoomMode({ root, viewport, frame, layer, bar, onChange = () => {} }) {
  let active = false;
  let pseudo = false;          // 全画面APIが無い環境（iPhoneなど）で、画面いっぱいに広げるだけの代替表示
  let scale = 1, tx = 0, ty = 0;
  const pointers = new Map();  // 触れている指: id → {x, y}
  let base = null;             // 指の本数が変わった時点の基準
  let tap = null;
  let barTimer = null;
  let interacting = false;     // 下のボタン（シークバーなど）を操作中か

  const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;

  function apply() {
    // 拡大した映像が元の枠より内側に入り込まない範囲に収める
    const w = frame.offsetWidth, h = frame.offsetHeight;
    scale = Math.min(Math.max(scale, 1), MAX_SCALE);
    tx = Math.min(0, Math.max(tx, w * (1 - scale)));
    ty = Math.min(0, Math.max(ty, h * (1 - scale)));
    frame.style.transform = scale === 1 ? '' : `translate(${tx}px, ${ty}px) scale(${scale})`;
  }
  function reset() { scale = 1; tx = 0; ty = 0; apply(); }

  // 画面上の位置 → 映像の枠（拡大前）の左上を原点とした位置
  function local(x, y) {
    const r = viewport.getBoundingClientRect();
    return { x: x - r.left - frame.offsetLeft, y: y - r.top - frame.offsetTop };
  }
  function rebase() {
    const pts = [...pointers.values()].map(p => local(p.x, p.y));
    if (pts.length === 1) base = { kind: 'pan', p: pts[0], tx, ty };
    else if (pts.length >= 2) {
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      // 2本の指の中点が指している「映像の中の点」を覚えておき、拡大後も同じ点が指の下に来るようにする
      base = { kind: 'pinch', dist, scale, content: { x: (mid.x - tx) / scale, y: (mid.y - ty) / scale } };
    } else base = null;
  }

  function showBar() {
    bar.classList.remove('zoom-bar-hidden');
    clearTimeout(barTimer);
    barTimer = setTimeout(() => { if (active && !interacting) bar.classList.add('zoom-bar-hidden'); }, BAR_VISIBLE_MS);
  }

  function onDown(e) {
    if (interacting) return;   // シークバーを操作中の別の指は、拡大・移動として扱わない
    layer.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    tap = pointers.size === 1 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
    rebase();
  }
  function onMove(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10) tap = null;
    const pts = [...pointers.values()].map(p => local(p.x, p.y));
    if (base?.kind === 'pan' && pts.length === 1) {
      tx = base.tx + (pts[0].x - base.p.x);
      ty = base.ty + (pts[0].y - base.p.y);
    } else if (base?.kind === 'pinch' && pts.length >= 2) {
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      scale = Math.min(Math.max(base.scale * dist / base.dist, 1), MAX_SCALE);
      tx = mid.x - base.content.x * scale;
      ty = mid.y - base.content.y * scale;
    }
    apply();
  }
  function onUp(e) {
    if (!pointers.delete(e.pointerId)) return;
    // 軽く触れただけなら、操作ボタンの表示を切り替える
    if (tap && pointers.size === 0 && performance.now() - tap.t < 300) {
      if (bar.classList.contains('zoom-bar-hidden')) showBar();
      else { clearTimeout(barTimer); bar.classList.add('zoom-bar-hidden'); }
    }
    tap = null;
    rebase();
  }
  // パソコン向け: マウスのホイールでも拡大できる
  function onWheel(e) {
    e.preventDefault();
    const p = local(e.clientX, e.clientY);
    const content = { x: (p.x - tx) / scale, y: (p.y - ty) / scale };
    scale = Math.min(Math.max(scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 1), MAX_SCALE);
    tx = p.x - content.x * scale;
    ty = p.y - content.y * scale;
    apply();
  }
  // 下のボタンに触れたら、隠れるまでの時間を数え直す
  bar.addEventListener('pointerdown', () => { if (active) showBar(); });

  // シークバーのドラッグ中など: 下のボタンを隠さず、映像側の指操作（拡大・移動）も止める
  function setInteracting(on) {
    interacting = on;
    if (on) {
      clearTimeout(barTimer);
      bar.classList.remove('zoom-bar-hidden');
      pointers.clear();
      base = null;
      tap = null;
    } else if (active) showBar();
  }

  layer.addEventListener('pointerdown', onDown);
  layer.addEventListener('pointermove', onMove);
  layer.addEventListener('pointerup', onUp);
  layer.addEventListener('pointercancel', onUp);
  layer.addEventListener('wheel', onWheel, { passive: false });

  // 後片付け（全画面を抜けたとき・ボタンで終了したとき共通）
  function leave() {
    if (!active) return;
    active = false;
    pseudo = false;
    clearTimeout(barTimer);
    interacting = false;
    pointers.clear();
    base = null;
    reset();
    root.classList.remove('zoom-on', 'zoom-pseudo');
    try { screen.orientation?.unlock?.(); } catch { /* 固定できない環境 */ }
    onChange(false);
  }

  function onFullscreenChange() {
    if (active && !pseudo && fullscreenElement() !== root) leave();   // 戻るボタンや Esc で全画面を抜けた
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);

  async function enter() {
    if (active) return;
    active = true;
    root.classList.add('zoom-on');
    onChange(true);
    showBar();
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    let entered = false;
    if (request) {
      try { await request.call(root); entered = true; } catch { entered = false; }
    }
    if (!active) return;
    if (!entered) {
      // 全画面にできない環境（iPhoneなど）: 画面いっぱいに広げるだけにする
      pseudo = true;
      root.classList.add('zoom-pseudo');
      return;
    }
    // 横向きに固定（AndroidのChromeなど対応している環境だけ。できなくてもそのまま続ける）
    try { await screen.orientation?.lock?.('landscape'); } catch { /* 固定できない環境では全画面だけ */ }
  }

  function exit() {
    if (!active) return;
    if (!pseudo && fullscreenElement() === root) {
      const out = document.exitFullscreen || document.webkitExitFullscreen;
      try { out?.call(document)?.catch?.(() => {}); } catch { /* すでに抜けている */ }
    }
    leave();
  }

  return {
    enter, exit, reset, setInteracting,
    get active() { return active; },
    dispose() {
      exit();
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
    },
  };
}
