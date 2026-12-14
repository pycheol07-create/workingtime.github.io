// === js/ocr-engine.js — 폰·브라우저 안 글자 인식(Tesseract.js 5.1.1) 공용 불러오기 (2026-12-11, 교환반품 입고 스캔) ===
// js/scan-boxcheck.js 의 불러오기(우리 배포본 경로·SRI·시간 한도·worker 정리·시험용 가짜 엔진)와 사진 → canvas 를 옮겨 적고
// 한글(kor) 자료를 더했다. scan-boxcheck.js 는 자기 것을 그대로 쓴다(이 파일을 부르지 않는다).
//   · 사진은 어디에도 보내지 않는다 — 인식은 브라우저 worker 안에서 돈다. 스크립트·worker·엔진(wasm)·글자 자료(eng·kor)는
//     모두 우리 배포본 vendor/tesseract/ 에서 받는다(외부 요청 0, sha256 은 vendor/tesseract/SHA256SUMS.txt).
//   · 글자 자료 묶음(lang)마다 worker 하나('kor+eng', 'eng'). 처음 부를 때 만들고 이 화면 동안 다시 쓴다. stopOcr() 로 모두 끝낸다.
//   · recognize(canvas, { lang, whitelist, psm }) — 부를 때마다 쓸 글자(whitelist, '' = 제한 없음)·쪽 나누기(psm)를 다시 정한다.
import { ocrScale, enhanceGray } from './lib/box-check.js?v=9ea481795e93-c7b970d6';
import { darkPoints, skewAngle } from './lib/ocr-layout.js?v=aa22a9a73b49-5323aa2d';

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
 *       · tag = 몇째 판인지 이름(시험용 가짜 엔진에만 넘긴다 — Tesseract 는 안 씀)
 */
export async function recognize(canvas, { lang = 'kor+eng', whitelist = '', psm = '3', onProg = null, tag = '', words = false } = {}) {
    if (override) {   // 시험 엔진은 글자만(또는 {text, words}) 돌려줄 수 있다
        const r = await override(canvas, { lang, whitelist, psm, tag, words });
        if (!words) return String((r && typeof r === 'object' ? r.text : r) || '');
        return r && typeof r === 'object' ? { text: String(r.text || ''), words: Array.isArray(r.words) ? r.words : [] } : { text: String(r || ''), words: [] };
    }   // tag = 몇째 판인지(시험 엔진만 본다)
    progress = onProg;
    try {
        const w = await withTimeout(getWorker(lang), LOAD_MS, '글자 인식 준비');
        progress = null;
        // 부를 때마다 쓸 글자 제한·쪽 나누기를 새로 정한다 → 되돌리기 없음(되돌리기를 기다리면 시간초과 뒤 worker 정리가 인식 끝날 때까지 막힘 — 12/11 리뷰)
        await w.setParameters({ tessedit_char_whitelist: String(whitelist || ''), tessedit_pageseg_mode: String(psm || '3') });
        const r = await withTimeout(w.recognize(canvas), READ_MS, '글자 읽기');
        const text = String((r && r.data && r.data.text) || '');
        if (!words) return text;
        // 낱말 자리(라벨 자리 찾기용) — 글자·확신도·상자만 남긴다
        const ws = ((r && r.data && r.data.words) || []).map(x => ({ text: String(x.text || ''), conf: Number(x.confidence) || 0,
            x0: x.bbox.x0, y0: x.bbox.y0, x1: x.bbox.x1, y1: x.bbox.y1 }));
        return { text, words: ws };
    } catch (e) {
        if (e && /시간 초과/.test(e.message || '')) stopOcr();   // 멈춘 worker 를 남기지 않는다
        throw e;
    } finally { progress = null; }
}

// 사진 펼치기(2026-12-11 실사 뒤 바꿈) — 예전엔 폭 1200 으로 줄여 펼쳐 라벨의 작은 글씨(원운송장번호·보내는분)가 뭉개졌다.
//   photoSource: 긴 변 SRC_MAX 까지만 펼친 원본 canvas(흑백 처리 전). 그보다 크게는 펼치지 않는다(저사양 폰 메모리 — 3200x2400 ≈ 31MB).
//     2026-12-14 2400 → 3200: 라벨이 사진의 1/3 쯤인 세로 사진에서 확대 판의 이름·원운송장번호 글씨가 2400 으로는 뭉갰다(키워 그리는 것은 도움이 안 됨 — 원본 화소가 있어야).
//   ocrView: 그 원본에서 영역(비율 0~1)을 잘라 긴 변 1000~1600(lib/box-check.js ocrScale, minLong·maxLong 로 바꿀 수 있음)으로 맞춘 흑백 canvas — 인식에 넘기는 것.
//     영역을 작게 자르면 같은 1600 안에서 글씨가 거의 원본 크기로 남는다(= 확대). angle = 기울기 바로 세우기, maxGray = 색 칸 밝게.
//   둘 다 다 쓰면 바로 releaseCanvas 로 비운다.
export const SRC_MAX = 3200;
/** 사진 크기만 먼저(<img> — 픽셀은 그릴 때 펼치므로 여기서는 머리만 읽는다). 못 읽으면 null */
async function photoSize(blob) {
    let url = '';
    try {
        url = URL.createObjectURL(blob);
        const im = await new Promise((res, rej) => { const x = new Image(); x.onload = () => res(x); x.onerror = () => rej(new Error('크기 못 읽음')); x.src = url; });
        const w = im.naturalWidth, h = im.naturalHeight;
        im.src = '';
        return w > 0 && h > 0 ? { w, h } : null;
    } catch (e) { return null; }
    finally { if (url) URL.revokeObjectURL(url); }
}
async function decodeBitmap(blob) {
    // 1) 크기를 먼저 보고 긴 변 쪽(가로면 폭, 세로면 높이)만 SRC_MAX 로 줄여 한 번에 펼치기(2026-12-11 리뷰 — 세로 사진을 두 번 펼치던 것)
    //    작은 사진은 키우지 않는다. 회전(EXIF) 때문에 가로·세로가 바뀌어 보여도 photoSource 가 canvas 에서 한 번 더 줄인다.
    // 2) 크기를 못 읽으면 폭 기준 → 3) 줄이기 옵션이 안 되면 원래 크기 → 4) <img>
    const sz = await photoSize(blob);
    let opt = { resizeWidth: SRC_MAX };
    if (sz) {
        if (Math.max(sz.w, sz.h) <= SRC_MAX) opt = {};
        else opt = sz.h > sz.w ? { resizeHeight: SRC_MAX } : { resizeWidth: SRC_MAX };
    }
    try { return { src: await createImageBitmap(blob, { imageOrientation: 'from-image', resizeQuality: 'high', ...opt }), url: '' }; }
    catch (e0) { /* 아래로 */ }
    try { return { src: await createImageBitmap(blob, { imageOrientation: 'from-image' }), url: '' }; }
    catch (e) {
        const url = URL.createObjectURL(blob);
        const im = await new Promise((res, rej) => { const x = new Image(); x.onload = () => res(x); x.onerror = () => rej(new Error('사진을 열지 못함')); x.src = url; });
        return { src: im, url };
    }
}
export async function photoSource(blob) {
    let d = null;
    try {
        d = await decodeBitmap(blob);
        const w0 = d.src.width || d.src.naturalWidth, h0 = d.src.height || d.src.naturalHeight;
        const k = Math.min(1, SRC_MAX / Math.max(w0, h0, 1));   // 줄이기 옵션이 안 된 기기 — 여기서 줄인다(키우지는 않음)
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w0 * k)); cv.height = Math.max(1, Math.round(h0 * k));
        cv.getContext('2d').drawImage(d.src, 0, 0, cv.width, cv.height);
        return cv;
    } finally {
        if (d && d.src && d.src.close) { try { d.src.close(); } catch (e) { /* 무시 */ } }
        if (d && d.url) URL.revokeObjectURL(d.url);
    }
}
/**
 * 원본 canvas → 영역을 잘라 긴 변 1000~1600 으로 맞춘 흑백·대비 올린 canvas(인식용). 다 쓰면 releaseCanvas.
 * area = { x0, x1, y0, y1 } 비율(0~1, 기본 전체). 이상한 값은 0~1 로 자르고, 너무 좁으면(5% 미만) 전체.
 */
export function ocrView(src, area = null, { lines = false, minLong = 0, maxLong = 0, angle = 0, maxGray = false, minSpan = 0.05 } = {}) {
    const { x0 = 0, x1 = 1, y0 = 0, y1 = 1 } = area || {};   // null·빈칸 = 전체
    const W = src.width, H = src.height;
    const c = (v, d) => (Number.isFinite(Number(v)) ? Math.min(1, Math.max(0, Number(v))) : d);
    let a = c(x0, 0), b = c(x1, 1), p = c(y0, 0), q = c(y1, 1);
    // 너무 좁으면 전체 — minSpan 은 한 줄 다시 읽기(이름 줄·누른 자리, 2026-12-14)만 낮춘다(라벨 한 줄은 사진 높이의 2~3%)
    if (b - a < minSpan) { a = 0; b = 1; }
    if (q - p < minSpan) { p = 0; q = 1; }
    const sx = Math.round(W * a), sy = Math.round(H * p);
    const sw = Math.max(1, Math.round(W * b) - sx), sh = Math.max(1, Math.round(H * q) - sy);
    const long = Math.max(sw, sh);
    const k = (minLong || maxLong) ? Math.min(Math.max(long, minLong || 1000), maxLong || 1600) / long : ocrScale(sw, sh);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(sw * k)); cv.height = Math.max(1, Math.round(sh * k));
    const g = cv.getContext('2d', { willReadFrequently: true });
    if (angle) {   // 기울기 바로 세우기(measureSkew 가 잰 각도의 반대로) — 모서리 빈 곳은 흰색
        g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
        g.save(); g.translate(cv.width / 2, cv.height / 2); g.rotate(-angle * Math.PI / 180);
        g.drawImage(src, sx, sy, sw, sh, -cv.width / 2, -cv.height / 2, cv.width, cv.height);
        g.restore();
    } else g.drawImage(src, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    const im = g.getImageData(0, 0, cv.width, cv.height);
    if (maxGray) maxChannel(im.data);
    enhanceGray(im.data);
    if (lines) eraseLines(im.data, cv.width, cv.height);
    g.putImageData(im, 0, 0);
    return cv;
}
/**
 * 색 칸을 밝게(RGBA 제자리) — 세 색 중 가장 밝은 값으로 회색을 만든다. 라벨의 파란 반전 칸(흰 글씨 '받는분'·'보내는분')·노란 딱지·빨간 안내 글이
 * 밝아져 옆 검은 글씨(이름·번호)를 가리지 않는다. 검은 글씨는 세 값이 다 낮아 그대로 검다.
 */
export function maxChannel(px) {
    for (let i = 0; i + 3 < px.length; i += 4) { const m = Math.max(px[i], px[i + 1], px[i + 2]); px[i] = px[i + 1] = px[i + 2] = m; }
}
/** 원본 canvas 의 영역 → 글자 줄 기울기(도, lib/ocr-layout.js skewAngle). 작게(긴 변 800) 줄여 잰다. 못 재면 0 */
export function measureSkew(src, area = null) {
    let v = null;
    try {
        v = ocrView(src, area, { minLong: 800, maxLong: 800 });
        const g = v.getContext('2d', { willReadFrequently: true });
        const px = g.getImageData(0, 0, v.width, v.height).data;
        return skewAngle(darkPoints(px, v.width, v.height, { paper: true }), v.width, v.height);
    } catch (e) { return 0; }
    finally { releaseCanvas(v); }
}
/**
 * 표 칸 선 지우기(반품서 — 2026-12-11 합성 반품서에서 선 옆 한 자리 수량이 통째로 빠졌다). 회색(enhanceGray 뒤) RGBA 를 그 자리에서 고친다.
 *   가로로 폭 12%(최소 40px) 넘게 · 세로로 높이 6%(최소 40px) 넘게 이어진 어두운 줄을 흰색으로. 글자 획은 그보다 짧다(글자 높이 ≈ 1.5~3%).
 *   먼저 둘 다 찾고 나서 지운다(가로를 지워 세로가 끊기지 않게). → 지운 픽셀 수
 */
export function eraseLines(px, w, h, dark = 110) {
    const n = w * h;
    if (!px || px.length < n * 4 || w < 2 || h < 2) return 0;
    const kill = new Uint8Array(n);
    const minH = Math.max(40, Math.round(w * 0.12)), minV = Math.max(40, Math.round(h * 0.06));
    for (let y = 0; y < h; y++) {
        let run = 0;
        for (let x = 0; x <= w; x++) {
            if (x < w && px[(y * w + x) * 4] < dark) { run++; continue; }
            if (run >= minH) for (let k = x - run; k < x; k++) kill[y * w + k] = 1;
            run = 0;
        }
    }
    for (let x = 0; x < w; x++) {
        let run = 0;
        for (let y = 0; y <= h; y++) {
            if (y < h && px[(y * w + x) * 4] < dark) { run++; continue; }
            if (run >= minV) for (let k = y - run; k < y; k++) kill[k * w + x] = 1;
            run = 0;
        }
    }
    let m = 0;
    for (let i = 0; i < n; i++) if (kill[i]) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 255; m++; }
    return m;
}
/** (옛 이름) 사진(Blob) → 전체 영역 인식용 canvas. 원본은 바로 비운다 */
export async function photoCanvas(blob) {
    const src = await photoSource(blob);
    try { return ocrView(src); } finally { releaseCanvas(src); }
}
/** canvas 비우기 — 사진 픽셀을 메모리에 남기지 않는다 */
export function releaseCanvas(cv) {
    if (!cv) return;
    try { const g = cv.getContext('2d'); if (g) g.clearRect(0, 0, cv.width, cv.height); } catch (e) { /* 무시 */ }
    try { cv.width = 0; cv.height = 0; } catch (e) { /* 무시 */ }
}
