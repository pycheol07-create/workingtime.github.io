// === js/ocr-engine.js — 폰·브라우저 안 글자 인식(Tesseract.js 5.1.1) 공용 불러오기 (2026-12-11, 교환반품 입고 스캔) ===
// js/scan-boxcheck.js 의 불러오기(우리 배포본 경로·SRI·시간 한도·worker 정리·시험용 가짜 엔진)와 사진 → canvas 를 옮겨 적고
// 한글(kor) 자료를 더했다. scan-boxcheck.js 는 자기 것을 그대로 쓴다(이 파일을 부르지 않는다).
//   · 사진은 어디에도 보내지 않는다 — 인식은 브라우저 worker 안에서 돈다. 스크립트·worker·엔진(wasm)·글자 자료(eng·kor)는
//     모두 우리 배포본 vendor/tesseract/ 에서 받는다(외부 요청 0, sha256 은 vendor/tesseract/SHA256SUMS.txt).
//   · 글자 자료 묶음(lang)마다 worker 하나('kor+eng', 'eng'). 처음 부를 때 만들고 이 화면 동안 다시 쓴다. stopOcr() 로 모두 끝낸다.
//   · recognize(canvas, { lang, whitelist, psm }) — 부를 때마다 쓸 글자(whitelist, '' = 제한 없음)·쪽 나누기(psm)를 다시 정한다.
import { ocrScale, enhanceGray } from './lib/box-check.js?v=9ea481795e93-c7b970d6';

const TESS_BASE = new URL('../vendor/tesseract/', import.meta.url).href;
const TESS_SRC = TESS_BASE + 'tesseract.min.js';
const TESS_SRI = 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F';   // js/scan-boxcheck.js 와 같은 값
const TESS_OPTS = {
    workerPath: TESS_BASE + 'worker.min.js',
    workerBlobURL: false,                     // blob 으로 감싸지 않고 이 파일을 바로 worker 로
    corePath: TESS_BASE + 'core',             // SIMD 되는 기기는 tesseract-core-simd-lstm.wasm.js, 아니면 tesseract-core-lstm.wasm.js
    langPath: TESS_BASE + 'lang',             // eng·kor .traineddata.gz(LSTM 정수화본)
};
export const LANGS = Object.freeze(['kor+eng', 'eng']);
const LOAD_MS = 120000;   // 처음 불러오기(스크립트·엔진·글자 자료 수 MB) 한도 — 한글 자료가 더해져 박스 확인(90초)보다 길게
const READ_MS = 40000;    // 사진 한 장 읽기 한도

const workers = new Map();    // lang → Promise<worker>
const ready = new Set();      // 다 만든 lang
let progress = null;          // 불러오는 동안 진행률을 받을 함수(logger 는 만들 때 한 번만 정해지므로)
let override = null;          // 시험 전용 — (canvas, opts) => Promise<글자>

/** 시험에서만 — 글자 인식을 가짜로 바꾼다(null 이면 원래 Tesseract). 화면 코드는 부르지 않는다 */
export function setOcrEngineForTest(fn) { override = typeof fn === 'function' ? fn : null; }
/** 가짜 엔진이 끼워져 있나(시험) */
export const usingTestEngine = () => !!override;
/** 그 글자 자료 worker 가 준비됐나 */
export const ocrReady = (lang = 'kor+eng') => !!override || ready.has(lang);

export const withTimeout = (p, ms, what) => {
    let t = null;
    return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what} 시간 초과`)), ms); })])
        .finally(() => clearTimeout(t));
};

function loadScript() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = TESS_SRC; s.integrity = TESS_SRI; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
        s.onload = () => (window.Tesseract ? res(window.Tesseract) : rej(new Error('Tesseract 없음')));
        s.onerror = () => { s.remove(); rej(new Error('글자 인식 스크립트를 받지 못함')); };
        document.head.appendChild(s);
    });
}
function getWorker(lang) {
    if (!LANGS.includes(lang)) return Promise.reject(new Error('모르는 글자 자료: ' + lang));
    if (!workers.has(lang)) {
        const p = (async () => {
            const T = await loadScript();
            const w = await T.createWorker(lang, 1, { ...TESS_OPTS, logger: (m) => { try { if (progress) progress(m); } catch (e) { /* 무시 */ } } });
            ready.add(lang);
            return w;
        })();
        workers.set(lang, p);
        p.catch(() => { if (workers.get(lang) === p) { workers.delete(lang); ready.delete(lang); } });
    }
    return workers.get(lang);
}
/** 미리 불러 두기(화면을 열 때) — 실패해도 조용히(누를 때 다시) */
export function preloadOcr(lang = 'kor+eng') {
    if (override) return;
    getWorker(lang).catch(() => { /* 누를 때 다시 */ });
}
/** worker 를 모두 끝낸다(화면을 떠날 때·시간 초과 때) — 다음에 부르면 새로 만든다(글자 자료는 브라우저 저장분에서) */
export function stopOcr() {
    const list = [...workers.values()];
    workers.clear(); ready.clear(); progress = null;
    list.forEach(p => p.then(w => { try { w.terminate(); } catch (e) { /* 무시 */ } }, () => {}));
}

/**
 * canvas → 읽은 글자.
 * opts: lang('kor+eng' 기본 | 'eng') · whitelist(쓸 글자, 기본 '' = 제한 없음) · psm(쪽 나누기, 기본 '3' 자동 · '7' 한 줄 · '11' 흩어진 글자)
 *       · onProg({status, progress}) = 처음 불러오는 동안 진행률
 */
export async function recognize(canvas, { lang = 'kor+eng', whitelist = '', psm = '3', onProg = null } = {}) {
    if (override) return String(await override(canvas, { lang, whitelist, psm }) || '');
    progress = onProg;
    try {
        const w = await withTimeout(getWorker(lang), LOAD_MS, '글자 인식 준비');
        progress = null;
        // 부를 때마다 쓸 글자 제한·쪽 나누기를 새로 정한다 → 되돌리기 없음(되돌리기를 기다리면 시간초과 뒤 worker 정리가 인식 끝날 때까지 막힘 — 12/11 리뷰)
        await w.setParameters({ tessedit_char_whitelist: String(whitelist || ''), tessedit_pageseg_mode: String(psm || '3') });
        const r = await withTimeout(w.recognize(canvas), READ_MS, '글자 읽기');
        return String((r && r.data && r.data.text) || '');
    } catch (e) {
        if (e && /시간 초과/.test(e.message || '')) stopOcr();   // 멈춘 worker 를 남기지 않는다
        throw e;
    } finally { progress = null; }
}

// 사진을 펼칠 때 폭 상한 — 폰 원본(4000px 넘음)을 그대로 펼치지 않고 브라우저가 줄여서 펼치게(높이는 비율대로).
//   세로 사진이면 긴 변이 1600 을 조금 넘을 수 있는데, 아래 canvas 에서 다시 1000~1600 으로 맞춘다.
const DECODE_W = 1200;
/** 사진(Blob) → 축소·흑백·대비 올린 canvas(긴 변 1000~1600). 폰 안에서만. 다 쓰면 releaseCanvas 로 비운다 */
export async function photoCanvas(blob) {
    let src = null, url = '';
    try {
        // 1) 줄여서 펼치기(resizeWidth) → 2) 안 되면 원래 크기로 → 3) 그것도 안 되면 <img>
        try { src = await createImageBitmap(blob, { imageOrientation: 'from-image', resizeWidth: DECODE_W, resizeQuality: 'high' }); }
        catch (e0) { src = null; }
        if (!src) try { src = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
        catch (e) {
            url = URL.createObjectURL(blob);
            src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('사진을 열지 못함')); im.src = url; });
        }
        const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
        const k = ocrScale(w0, h0);
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w0 * k)); cv.height = Math.max(1, Math.round(h0 * k));
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.drawImage(src, 0, 0, cv.width, cv.height);
        const im = g.getImageData(0, 0, cv.width, cv.height);
        enhanceGray(im.data);
        g.putImageData(im, 0, 0);
        return cv;
    } finally {
        if (src && src.close) { try { src.close(); } catch (e) { /* 무시 */ } }
        if (url) URL.revokeObjectURL(url);
    }
}
/** canvas 비우기 — 사진 픽셀을 메모리에 남기지 않는다 */
export function releaseCanvas(cv) {
    if (!cv) return;
    try { const g = cv.getContext('2d'); if (g) g.clearRect(0, 0, cv.width, cv.height); } catch (e) { /* 무시 */ }
    try { cv.width = 0; cv.height = 0; } catch (e) { /* 무시 */ }
}
