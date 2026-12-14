// === js/paddle-engine.js — PaddleOCR 한국어 글자 줄 인식(폰 안, ONNX Runtime Web wasm) 불러오기·한 줄 읽기 (2026-12-14, 교환반품 보내는분 이름 줄) ===
// return-scan.html [입고]의 ② 이름 줄 다시 읽기·① 이름 자리 누르기에서 tesseract 한 줄 판보다 먼저 쓴다(js/return-intake.js). 안 되면 부르는 쪽이 tesseract 로.
//   · 사진·글자는 어디에도 보내지 않는다 — 인식은 이 탭 안 wasm 에서 돈다. 파일은 모두 우리 배포본 vendor/(외부 요청 0).
//   · 받기: 모델(.onnx)·사전(.yml)·엔진(.wasm) 세 파일을 받아 sha256 을 맞춰 본 뒤에만 쓰고, 맞으면 브라우저 저장소(Cache 'ocr-models-v1')에 둔다
//     (열쇠 = 주소?sha=앞16자 — 파일이 바뀌면 열쇠도 바뀐다. 목록에 없는 옛 열쇠는 지운다). 저장분은 크기만 본다.
//     세 파일은 차례로 받고 끝난 파일부터 저장한다(느린 망에서 한도에 걸려도 다음에 받은 만큼 이어서 — 12/14 리뷰).
//     sw.js 는 이 파일들에 관여하지 않는다(work-app-v2 에 사본이 생기지 않게).
//   · 처음 [라벨 찍기] 때 tesseract 와 같이 받기 시작(preloadRec — 기다리지 않음). 아직 받는 중이면 ② 이름 줄 단계는 REC_LINE_WAIT_MS(짧게 — 송장 칸이
//     늦어지지 않게)만, ① 이름 자리 누르기는 REC_WAIT_MS 까지 기다리고(받기는 계속) tesseract 로. 기다리는 동안 [새 건]·[수정]이 눌리면 바로 그만(waitRec cancel).
//   · 끄기: 네트워크 오류 = 다음 [라벨 찍기] 때 다시. 받기 한도(REC_LOAD_MS) 초과 = 이 화면에서는 다시 받지 않음(화면을 다시 열면 저장분부터 이어서).
//     sha 다름·세션 실패·사전 모양·SIMD 없음 = 이 화면을 닫을 때까지 끔.
//     스위치 return-scan.html?rec=0(끔)/?rec=1(켬) → 이 기기에 기억(localStorage 'returnScan.rec').
//     세션을 만들기 직전 'returnScan.recBoot' 에 시각을 적고 성공하면 지운다(만드는 사이 화면을 정상으로 떠나면 stopRec 이 지움). 다음에 열었을 때 2분 넘은
//     표시가 남아 있으면(메모리로 탭이 죽음) 세션 실패로 센다 — 실패가 REC_FAIL_MAX 번(localStorage 'returnScan.recFail')이면 이 기기에서 자동 끔(?rec=1 로 다시 켬).
//     저장분으로 세션을 못 만들면 저장분 sha256 을 다시 맞춰 보고 다를 때만 지운다(맞으면 기기 문제 — 매번 28MB 를 다시 받지 않게).
//   · 시험: setRecEngineForTest(fn) — 모델 실행만 가짜로(앞 처리 canvas 는 그대로 만들어 넘긴다). 가짜 tesseract 만 있으면 이 엔진은 끈다(흐름 시험 판 순서 유지).
import {
    REC_FILES, ORT_MJS, REC_CLASSES, REC_DICT_N, REC_H, parseRecDict, recInputWidth, toRecTensor, ctcDecode, inkBand, recTotalBytes
} from './lib/paddle-rec.js?v=9b31d928e173-2b8f7efd';
import { lineScaleLong } from './lib/ocr-layout.js?v=a92ed1a111bd-f3aecb3a';
import { ocrView, releaseCanvas, withTimeout, usingTestEngine } from './ocr-engine.js?v=2b0a6caba7e6-83a247db';

export const REC_WAIT_MS = 30000;      // ① 이름 자리 누르기에서 받기가 안 끝났을 때 기다리는 한도(사람이 누른 뒤 — 송장은 이미 칸에 있음)
export const REC_LINE_WAIT_MS = 3000;  // ② 이름 줄 다시 읽기에서 — 송장 칸이 이름 때문에 늦어지지 않게 짧게(저장분으로 세션만 남은 정도)
export const REC_LOAD_MS = 120000;     // 받기 + 세션 만들기 한도 — 넘으면 이 화면에서는 다시 받지 않음
// 한 줄 읽기 한도 — proxy=false(화면 스레드에서 계산)라 계산이 느린 것은 이 한도로 끊지 못한다(계산이 끝나야 타이머가 돈다).
//   끝나지 않는 실행(멈춘 약속)만 잡는다. 한 줄 계산은 PC 0.3초 안팎, 폰 0.3~1초 예상(그동안 화면이 멈춤)
export const REC_RUN_MS = 10000;
const BOOT_STALE_MS = 30 * 1000;   // 세션 만들기는 폰에서도 몇 초 — 탭이 죽고 10초 뒤 다시 열어도 실패로 세게(12/14 재리뷰, 2분이면 계속 죽음)
const REC_FAIL_MAX = 2;
const CACHE_NAME = 'ocr-models-v1';
const SWITCH_KEY = 'returnScan.rec';
const BOOT_KEY = 'returnScan.recBoot';
const FAIL_KEY = 'returnScan.recFail';
const BASE = new URL('../', import.meta.url);
const urlOf = (p) => new URL(p, BASE).href;
const keyOf = (f) => `${urlOf(f.path)}?sha=${f.sha256.slice(0, 16)}`;
/** 받는 크기(안내 문구용, MB 반올림) */
export const recMB = () => Math.round(recTotalBytes() / 1e6);

const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* 저장 막힘 — 이 화면 동안만 */ } };
const lsDel = (k) => { try { localStorage.removeItem(k); } catch (_) { /* 무시 */ } };
let switchMem = '';   // localStorage 가 막힌 기기 — 이 화면 동안만
/** 세션 만들기 실패 한 번 세기 — REC_FAIL_MAX 번이면 이 기기에서 자동 끔(auto0) */
function noteFail() {
    const n = (Number(lsGet(FAIL_KEY)) || 0) + 1;
    if (n >= REC_FAIL_MAX) { lsSet(SWITCH_KEY, 'auto0'); lsDel(FAIL_KEY); }
    else lsSet(FAIL_KEY, String(n));
}
(() => {
    try {
        const v = new URLSearchParams(location.search).get('rec');
        if (v === '1') { switchMem = '1'; lsSet(SWITCH_KEY, '1'); lsDel(BOOT_KEY); lsDel(FAIL_KEY); }
        else if (v === '0') { switchMem = '0'; lsSet(SWITCH_KEY, '0'); }
    } catch (_) { /* 주소 못 읽음 — 기억값대로 */ }
    // 지난번 세션 만들기 도중 탭이 죽었으면(표시가 2분 넘게 남음) 실패로 센다 — 두 번이면 이 기기에서 끈다(?rec=1 로 다시 켬)
    const b = Number(lsGet(BOOT_KEY));
    if (b && Date.now() - b > BOOT_STALE_MS && switchMem !== '1') { lsDel(BOOT_KEY); noteFail(); }
})();
const switchVal = () => switchMem || lsGet(SWITCH_KEY);

// 상태: idle(아직·다시 받을 수 있음) · loading · ready · off(이 화면 동안 끔)
let state = 'idle';
let offWhy = '';        // simd · sha · session · dict · crypto · slow(받기 한도 초과)
let retryWhy = '';      // 지난 받기 실패(다음에 다시) — net
let creating = false;   // 세션 만드는 중(죽음 표시가 걸려 있음)
let loadP = null;
let bundle = null;      // { ort, session, dict, inName, outName }
let got = 0;            // 받은 바이트(진행률)
let fromCache = null;   // 세 파일 모두 저장분이었나
let readyMs = 0;
let shaNote = '';       // 'ok' | 'bad' | ''
let override = null;    // 시험 전용 — (canvas, { tag }) => { text, conf } | 글자

/** 시험에서만 — 모델 실행을 가짜로(null 이면 원래). 화면 코드는 부르지 않는다 */
export function setRecEngineForTest(fn) { override = typeof fn === 'function' ? fn : null; }

/** SIMD 되는 기기인가(작은 wasm 을 검사만 — 받기 전에) */
function simdOk() {
    try {
        return typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    } catch (_) { return false; }
}
/** 지금 이 엔진을 쓸 수 있나(스위치·시험·이 화면에서 끈 이유) */
export function recEnabled() {
    const sw = switchVal();
    if (sw === '0' || sw === 'auto0') return false;
    if (usingTestEngine() && !override) return false;   // 가짜 tesseract 만 끼운 흐름 시험 — 판 순서 그대로
    if (override) return true;
    return state !== 'off';
}
export const recReady = () => recEnabled() && (!!override || state === 'ready');
/** 진단 머리 줄용 상태(값 없음) */
export function recState() {
    const sw = switchVal();
    const why = sw === '0' ? 'switch' : sw === 'auto0' ? 'auto' : (usingTestEngine() && !override) ? 'test' : offWhy;
    return { state: override ? 'ready' : (why && state !== 'ready' ? 'off' : state), why, retryWhy, pct: Math.min(100, Math.round(got * 100 / recTotalBytes())), fromCache, readyMs, sha: shaNote };
}
const OFF_TEXT = { switch: '스위치로 끔(?rec=1 로 켬)', auto: '지난번 준비 중 멈춰 이 기기에서 자동 끔(?rec=1 로 켬)', test: '시험 엔진', simd: '이 기기 미지원(SIMD 없음)',
    sha: '파일 확인 실패(sha256 다름)', session: '엔진 준비 실패', dict: '사전 모양 다름', crypto: '파일 확인 도구 없음',
    slow: '받기가 한도를 넘어 이 화면에서는 끔(다시 열면 받은 만큼 이어서)' };
/** 진단 글 한 줄(값 없음) */
export function recDiag() {
    const s = recState();
    let t = s.state === 'off' ? `꺼짐 — ${OFF_TEXT[s.why] || s.why}` : s.state === 'ready' ? `준비됨(${override ? '시험 엔진' : (s.fromCache ? '저장분 사용' : '새로 받음')}${s.readyMs ? `, 준비 ${s.readyMs}ms` : ''})`
        : s.state === 'loading' ? `받는 중 ${s.pct}%` : `안 받음${s.retryWhy ? '(지난번 받기 실패 — 다음에 다시)' : ''}`;
    if (s.sha) t += ` · sha ${s.sha === 'ok' ? '맞음' : '다름'}`;
    return `이름 인식(paddle): ${t}`;
}

class OffError extends Error { constructor(why, msg) { super(msg || why); this.off = why; } }
const toHex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

/** 저장분이 다 있나(안내 문구 — 없을 때만 '처음 한 번 받습니다') */
export async function recStored() {
    try {
        if (typeof caches === 'undefined') return false;
        const c = await caches.open(CACHE_NAME);
        for (const f of Object.values(REC_FILES)) { if (!(await c.match(keyOf(f)))) return false; }
        return true;
    } catch (_) { return false; }
}

/** 파일 하나 → ArrayBuffer(sha256 확인). 저장분이 있으면 크기만 보고 쓴다 */
async function getVerified(f, cache, signal) {
    const key = keyOf(f);
    if (cache) {
        try {
            const hit = await cache.match(key);
            if (hit) {
                const buf = await hit.arrayBuffer();
                if (buf.byteLength === f.size) { got += f.size; return { buf, cached: true }; }
                await cache.delete(key);
            }
        } catch (_) { /* 저장소 못 씀 — 새로 받는다 */ }
    }
    if (!(globalThis.crypto && crypto.subtle)) throw new OffError('crypto');
    let res;
    try { res = await fetch(urlOf(f.path), { cache: 'no-store', signal }); }
    catch (e) { const x = new Error('받기 실패'); x.retry = signal && signal.aborted ? 'timeout' : 'net'; throw x; }
    if (!res.ok) { const x = new Error(`받기 ${res.status}`); x.retry = 'net'; throw x; }
    const out = new Uint8Array(f.size);
    let n = 0;
    try {
        if (res.body && res.body.getReader) {
            const rd = res.body.getReader();
            for (;;) {
                const { done, value } = await rd.read();
                if (done) break;
                if (n + value.length > f.size) throw new OffError('sha', '크기 다름');
                out.set(value, n); n += value.length; got += value.length;
            }
        } else {
            const b = new Uint8Array(await res.arrayBuffer());
            if (b.length > f.size) throw new OffError('sha', '크기 다름');
            out.set(b); n = b.length; got += n;
        }
    } catch (e) {
        if (e instanceof OffError) throw e;
        const x = new Error('받기 끊김'); x.retry = signal && signal.aborted ? 'timeout' : 'net'; throw x;
    }
    if (n !== f.size) throw new OffError('sha', '크기 다름');
    const h = toHex(await crypto.subtle.digest('SHA-256', out));
    if (h !== f.sha256) { shaNote = 'bad'; throw new OffError('sha'); }
    if (cache) { try { await cache.put(key, new Response(out, { headers: { 'content-type': 'application/octet-stream' } })); } catch (_) { /* 저장공간 부족 — 이번엔 그대로 쓴다 */ } }
    return { buf: out.buffer, cached: false };
}

async function load() {
    const t0 = performance.now();
    if (!simdOk()) throw new OffError('simd');
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = null;
    const deadline = new Promise((_, rej) => { timer = setTimeout(() => { if (ac) ac.abort(); const x = new Error('이름 인식 준비 시간 초과'); x.retry = 'timeout'; rej(x); }, REC_LOAD_MS); });
    let cache = null;
    try { if (typeof caches !== 'undefined') cache = await caches.open(CACHE_NAME); } catch (_) { cache = null; }
    got = 0;
    const work = (async () => {
        // 차례로(작은 사전 → 모델 → 엔진) — 한도에 걸려도 끝난 파일은 이미 저장돼 다음에 이어서 받는다
        const d = await getVerified(REC_FILES.dict, cache, ac && ac.signal);
        const m = await getVerified(REC_FILES.model, cache, ac && ac.signal);
        const w = await getVerified(REC_FILES.wasm, cache, ac && ac.signal);
        shaNote = (m.cached && d.cached && w.cached) ? '' : 'ok';
        fromCache = m.cached && d.cached && w.cached;
        let dict;
        try { dict = parseRecDict(new TextDecoder('utf-8').decode(d.buf)); } catch (e) { throw new OffError('dict'); }
        let ort, session;
        // 엔진 모듈 받기 실패는 망 문제 — 세션 실패(기기 문제)로 세지 않고 다음에 다시(12/14 재리뷰)
        try { ort = await import(urlOf(ORT_MJS.main)); } catch (e) { const x = new Error('엔진 모듈 받기 실패'); x.retry = 'net'; throw x; }
        try {
            ort.env.wasm.numThreads = 1;
            ort.env.wasm.proxy = false;
            ort.env.wasm.wasmPaths = { mjs: urlOf(ORT_MJS.glue) };
            ort.env.wasm.wasmBinary = w.buf;
            ort.env.logLevel = 'error';
            lsSet(BOOT_KEY, String(Date.now()));
            creating = true;
            try { session = await ort.InferenceSession.create(new Uint8Array(m.buf), { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 }); }
            finally { creating = false; }
            lsDel(BOOT_KEY);
            lsDel(FAIL_KEY);
            ort.env.wasm.wasmBinary = undefined;
            const om = session.outputMetadata && session.outputMetadata[0];
            const last = om && Array.isArray(om.shape) ? om.shape[om.shape.length - 1] : REC_CLASSES;
            if (last !== REC_CLASSES || dict.length !== REC_DICT_N) { try { await session.release(); } catch (_) { /* 무시 */ } throw new Error('출력 모양'); }
        } catch (e) {
            lsDel(BOOT_KEY);
            if (ort) ort.env.wasm.wasmBinary = undefined;
            noteFail();
            // 저장분은 sha256 을 다시 맞춰 보고 다를 때만 지운다(맞으면 파일은 정상 — 기기 쪽 문제라 다시 받아도 같다)
            if (cache) {
                for (const [f, x] of [[REC_FILES.model, m], [REC_FILES.dict, d], [REC_FILES.wasm, w]]) {
                    if (!x.cached || x.buf.byteLength !== f.size) continue;   // 새로 받은 것은 이미 맞춰 봄 · 엔진이 넘겨받아 빈 버퍼면 판단 못 함(남김)
                    try { if (toHex(await crypto.subtle.digest('SHA-256', x.buf)) !== f.sha256) await cache.delete(keyOf(f)); } catch (_) { /* 무시 */ }
                }
            }
            throw new OffError('session', e && e.message);
        }
        // 목록에 없는 옛 열쇠(예전 판 모델) 지우기
        if (cache) {
            try {
                const want = new Set(Object.values(REC_FILES).map(keyOf));
                for (const k of await cache.keys()) if (!want.has(k.url)) await cache.delete(k);
            } catch (_) { /* 무시 */ }
        }
        return { ort, session, dict, inName: session.inputNames[0], outName: session.outputNames[0] };
    })();
    try {
        const b = await Promise.race([work, deadline]);
        readyMs = Math.round(performance.now() - t0);
        return b;
    } catch (e) {
        work.then((b) => { try { b.session.release(); } catch (_) { /* 무시 */ } }, () => {});   // 한도가 먼저 끝나도 늦게 만든 세션은 놓는다
        throw e;
    } finally { clearTimeout(timer); }
}

/** 받기 시작(기다리지 않음). 이미 받는 중·준비됨이면 그대로. 꺼져 있으면 아무것도 안 함 */
export function preloadRec() {
    if (!recEnabled() || override) return null;
    if (state === 'ready' || loadP) return loadP;
    state = 'loading';
    retryWhy = '';
    const p = load().then((b) => {
        if (loadP !== p) { try { b.session.release(); } catch (_) { /* 무시 */ } return null; }   // 그 사이 stopRec
        bundle = b; state = 'ready';
        return b;
    }, (e) => {
        if (loadP !== p) return null;
        loadP = null;
        if (e && e.off) { state = 'off'; offWhy = e.off; }
        else if (e && e.retry === 'timeout') { state = 'off'; offWhy = 'slow'; }   // 느린 망 — 이 화면에서는 다시 받지 않음(매 건 다시 받지 않게)
        else { state = 'idle'; retryWhy = (e && e.retry) || 'net'; }
        console.warn('[이름 인식] 준비 실패:', e && (e.off || e.retry || e.message));
        return null;
    });
    loadP = p;
    return p;
}

/**
 * 준비될 때까지 최대 ms 기다림(받기는 계속). → 준비됐으면 true. onProg(pct) = 받는 동안 진행률.
 *   cancel() 이 참이 되면(읽는 사이 [새 건]·[수정]) 바로 그만. 받기를 시작하지 않은 상태(idle)면 기다리지 않는다(다음 [라벨 찍기] 때 다시 받는다).
 */
export async function waitRec(ms = REC_WAIT_MS, onProg = null, cancel = null) {
    if (!recEnabled()) return false;
    if (override || state === 'ready') return true;
    if (state !== 'loading' || !loadP) return false;
    let tick = null, done = null;
    const stop = new Promise(r => { done = r; });
    tick = setInterval(() => {
        try { if (cancel && cancel()) done(); else if (onProg) onProg(recState().pct); } catch (_) { /* 표시만 */ }
    }, 200);
    try { if (onProg) onProg(recState().pct); } catch (_) { /* 표시만 */ }
    let timer = null;
    try {
        await Promise.race([loadP, stop, new Promise(r => { timer = setTimeout(r, Math.max(0, ms)); })]);
    } finally { clearInterval(tick); clearTimeout(timer); }
    return !(cancel && cancel()) && recReady();
}

/** 세션 끝내기(화면을 떠날 때) — 다음에 부르면 저장분에서 다시 만든다 */
export function stopRec() {
    const b = bundle;
    bundle = null; loadP = null;
    if (creating) lsDel(BOOT_KEY);   // 세션을 만드는 사이 화면을 정상으로 떠남 — 죽음 표시가 아니다
    if (state !== 'off') state = 'idle';
    if (b && b.session) { try { b.session.release(); } catch (_) { /* 무시 */ } }
}

/**
 * 원본 canvas 의 줄 영역(비율, area.lh = 줄 높이 비율) → { text, conf(0~1), chars:[{c,p}], w, h }(w×h = 모델에 넣은 그림 크기). maxW = 그림 폭 상한(왼쪽부터 자름).
 *   ocrView(바로 세움·색 칸 밝게·줄 글자 약 48px) → 글자 띠만(inkBand) → 높이 48 그림 → 모델 → CTC. 그림은 다 쓰면 비운다.
 *   준비가 안 됐으면 던진다(부르는 쪽이 recReady/waitRec 으로 먼저 본다).
 */
export async function readRecLine(src, area, { angle = 0, maxGray = true, tag = '', maxW = 0 } = {}) {
    if (!recEnabled()) throw new Error('이름 인식 꺼짐');
    if (!override && (state !== 'ready' || !bundle)) throw new Error('이름 인식 준비 안 됨');
    const b = bundle;
    let view = null, cv = null;
    try {
        const L = lineScaleLong(area, src.width, src.height);
        view = ocrView(src, area, { angle, maxGray, minSpan: 0.005, minLong: L, maxLong: L });
        const g0 = view.getContext('2d', { willReadFrequently: true });
        const band = inkBand(g0.getImageData(0, 0, view.width, view.height).data, view.width, view.height) || { y0: 0, y1: view.height };
        const bh = Math.max(1, band.y1 - band.y0);
        // maxW = 모델 그림 폭 상한(0 = REC_MAX_W 까지 줄여 넣음) — 넘으면 줄이지 않고 왼쪽부터 그만큼만(계산은 폭에 비례 — 잉크 줄 찾기, 이름은 줄 앞쪽)
        const full = Math.ceil(view.width * REC_H / bh);
        const sw = maxW > 0 && full > maxW ? Math.max(1, Math.floor(view.width * maxW / full)) : view.width;
        const { drawW, W } = recInputWidth(sw, bh);
        cv = document.createElement('canvas');
        cv.width = drawW; cv.height = REC_H;
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.fillStyle = '#fff'; g.fillRect(0, 0, drawW, REC_H);
        g.drawImage(view, 0, band.y0, sw, bh, 0, 0, drawW, REC_H);
        releaseCanvas(view); view = null;
        if (override) {   // 시험 엔진 — 앞 처리 그림만 넘기고 글자·확률을 받는다
            const r = await override(cv, { tag });
            const text = String((r && typeof r === 'object' ? r.text : r) || '').normalize('NFC');
            const conf = r && typeof r === 'object' && Number.isFinite(Number(r.conf)) ? Number(r.conf) : 0;
            return { text, conf, chars: Array.from(text).map(c => ({ c, p: conf })), w: cv.width, h: cv.height };
        }
        const x = toRecTensor(g.getImageData(0, 0, drawW, REC_H).data, drawW, REC_H, W);
        const out = await withTimeout(b.session.run({ [b.inName]: new b.ort.Tensor('float32', x, [1, 3, REC_H, W]) }), REC_RUN_MS, '이름 읽기');
        const o = out[b.outName];
        const [, T, C] = o.dims;
        const r = ctcDecode(o.data, T, C, b.dict);
        try { o.dispose && o.dispose(); } catch (_) { /* 무시 */ }
        return { ...r, w: cv.width, h: cv.height };
    } finally { releaseCanvas(view); releaseCanvas(cv); }
}
