// === js/ensure-css.js ===
// 스타일 파일을 처음 필요할 때 한 번만 붙인다(2026-12-02 — 채우기표·변경추천표를 대시보드 밖 화면에서 바로 열 때).
//   path 는 앱 폴더 기준(예: 'css/refill-modal.css'). 이미 같은 파일을 부른 <link>(?v= 붙은 것 포함)가 있으면 그대로 둔다.
//   돌려주는 Promise 는 파일을 받았거나(또는 실패) 이미 있을 때 끝난다 — 모양 없이 창이 잠깐 보이지 않게 기다릴 때 쓴다.
const BASE = new URL('../', import.meta.url).href;

export function ensureCss(path) {
    const want = new URL(path, BASE).pathname;
    const has = [...document.querySelectorAll('link[rel="stylesheet"][href]')].some(l => {
        try { return new URL(l.href, location.href).pathname === want; } catch (e) { return false; }
    });
    if (has) return Promise.resolve();
    return new Promise(res => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = new URL(path, BASE).href;
        link.onload = () => res();
        link.onerror = () => { console.warn('[ensure-css] 스타일을 받지 못했습니다:', path); res(); };
        document.head.appendChild(link);
        setTimeout(res, 5000);   // 오래 걸려도 창은 연다
    });
}
