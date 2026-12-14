// === js/lib/paddle-rec.js — PaddleOCR 한국어 글자 줄 인식(korean_PP-OCRv5_mobile_rec) 앞뒤 처리(순수 함수, 2026-12-14 교환반품 이름 줄) ===
// 화면 쪽(모델 받기·세션·canvas)은 js/paddle-engine.js. 여기는 계산만 — node 시험(tests/paddle-rec.test.js)으로 고정한다.
//   모델: 입력 x float32 [N,3,48,W](흑백이라 세 칸 같은 값, (p/255-0.5)/0.5) → 출력 [N, W/8, 11947](칸마다 글자 확률, softmax 적용됨).
//   글자 번호: 0 = blank · 1~11945 = 사전(inference.yml character_dict 의 차례) · 11946 = 공백(use_space_char).
//   CTC 풀기: 칸마다 가장 큰 번호 → 연달아 같은 번호는 하나로 → blank 버림. 확률은 글자가 처음 나온 칸 값(PaddleOCR CTCLabelDecode 와 같음).
// 파일 무결성: REC_FILES 의 sha256·크기가 vendor 폴더 SHA256SUMS.txt 와 같아야 한다(시험이 대조). 다르면 화면은 이 모델을 끄고 tesseract 로.

export const REC_DIR = 'vendor/paddleocr/korean_PP-OCRv5_mobile_rec/';
export const ORT_DIR = 'vendor/onnxruntime/';
/** 받아서 sha256 을 맞춰 보는 파일(앱 뿌리 기준 경로). .mjs 두 개는 import() 로 받으므로 여기 없다(ORT_MJS) */
export const REC_FILES = Object.freeze({
    model: Object.freeze({ path: REC_DIR + 'inference.onnx', sha256: '92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08', size: 13418787 }),
    dict: Object.freeze({ path: REC_DIR + 'inference.yml', sha256: 'f757fa1c40e99edcf27e9cce879b93eb2a51fa46f5ef39095689b8c37dd75998', size: 96039 }),
    wasm: Object.freeze({ path: ORT_DIR + 'ort-wasm-simd-threaded.wasm', sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d', size: 14848852 }),
});
export const ORT_MJS = Object.freeze({ main: ORT_DIR + 'ort.wasm.min.mjs', glue: ORT_DIR + 'ort-wasm-simd-threaded.mjs' });
export const REC_DICT_N = 11945;
export const REC_CLASSES = REC_DICT_N + 2;   // blank + 사전 + 공백
export const REC_H = 48;
export const REC_MIN_W = 320;
export const REC_MAX_W = 3200;
export const REC_MIN = 0.5;                  // 이름 글자 확률 기준(첫 값) — 이보다 낮으면 tesseract 한 줄 판을 먼저 본다
/** 받는 크기 합(안내 문구 'MB' 용) */
export const recTotalBytes = () => Object.values(REC_FILES).reduce((a, f) => a + f.size, 0);

/**
 * inference.yml 글 → 사전 배열(11945개, 모두 한 글자). 모양이 다르면 던진다(→ 부르는 쪽이 이 모델을 끈다).
 *   'character_dict:' 줄 다음의 '  - 글자' 줄만 읽는다(다음 칸 이름이 나오면 끝). '…' 안 '' 는 ' 하나. \r 은 버린다.
 */
export function parseRecDict(text) {
    const lines = String(text == null ? '' : text).replace(/\r/g, '').split('\n');
    const i0 = lines.findIndex(l => /^\s*character_dict:\s*$/.test(l));
    if (i0 < 0) throw new Error('사전 없음');
    const out = [];
    for (let i = i0 + 1; i < lines.length; i++) {
        const l = lines[i];
        if (!l.trim()) continue;
        const m = /^\s*- (.*)$/.exec(l);
        if (!m) break;
        let v = m[1];
        if (v.length >= 2 && v[0] === "'" && v[v.length - 1] === "'") v = v.slice(1, -1).replace(/''/g, "'");
        else if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') { try { v = JSON.parse(v); } catch (e) { throw new Error('사전 글자 모양'); } }
        if (Array.from(v).length !== 1) throw new Error('사전 글자 모양');
        out.push(v);
    }
    if (out.length !== REC_DICT_N) throw new Error(`사전 개수 ${out.length}`);
    return out;
}

/** 글자 줄 그림 폭·높이 → { drawW: 높이 48 로 줄인 폭(최대 3200), W: 모델에 넣을 폭(최소 320, 8 의 배수) } */
export function recInputWidth(w, h) {
    const k = REC_H / Math.max(1, Number(h) || 1);
    const drawW = Math.max(1, Math.min(REC_MAX_W, Math.ceil(Math.max(0, Number(w) || 0) * k)));
    const W = Math.ceil(Math.max(REC_MIN_W, drawW) / 8) * 8;
    return { drawW, W };
}

/**
 * 높이 48 흑백 RGBA(R 칸만 봄, 폭 w) → 모델 입력 Float32Array(3×48×W, 칸 순서 CHW). 값 (p/255−0.5)/0.5, w 오른쪽 빈 곳은 0.
 */
export function toRecTensor(px, w, h, W) {
    if (h !== REC_H) throw new Error('높이 48 아님');
    if (!(W >= w) || !px || px.length < w * h * 4) throw new Error('입력 크기');
    const plane = REC_H * W, out = new Float32Array(3 * plane);
    for (let y = 0; y < REC_H; y++) {
        for (let x = 0; x < w; x++) {
            const v = (px[(y * w + x) * 4] / 255 - 0.5) / 0.5;
            const j = y * W + x;
            out[j] = v; out[plane + j] = v; out[plane * 2 + j] = v;
        }
    }
    return out;
}

/**
 * 모델 출력(T 칸 × C 글자 확률, 한 줄) → { text, conf, chars:[{c, p}] }. C 가 사전+2 가 아니면 던진다.
 *   conf = 남은 글자 확률의 평균(글자가 없으면 0). text 는 NFC(자모가 나오면 음절로 합침). chars 는 합치기 전 글자.
 */
export function ctcDecode(data, T, C, dict) {
    if (!Array.isArray(dict) || C !== dict.length + 2) throw new Error('출력 글자 수가 사전과 다름');
    if (!data || data.length < T * C) throw new Error('출력 크기');
    const chars = [];
    let prev = -1;
    for (let t = 0; t < T; t++) {
        const o = t * C;
        let k = 0, best = data[o];
        for (let i = 1; i < C; i++) { const v = data[o + i]; if (v > best) { best = v; k = i; } }
        if (k !== prev && k !== 0) chars.push({ c: k === C - 1 ? ' ' : dict[k - 1], p: best });
        prev = k;
    }
    const text = chars.map(x => x.c).join('').normalize('NFC');
    const conf = chars.length ? chars.reduce((a, x) => a + x.p, 0) / chars.length : 0;
    return { text, conf, chars };
}

/**
 * 흑백 RGBA(R 칸) → 글자가 있는 가로 띠 { y0, y1 }(픽셀, y1 은 끝 다음 줄). 못 찾으면 null(부르는 쪽이 전체를 쓴다).
 *   줄마다 어두운 점 수를 세어 글자 줄(점이 폭의 0.4% 이상)을 띠로 묶는다(2픽셀 안 끊김은 같은 띠). 폭 60% 넘게 어두운 줄은 표 선으로 보고 뺀다.
 *   띠가 여럿이면(위아래 줄 글자가 조금 걸침) 가장 높은 띠의 1/3 보다 낮은 띠는 버리고, 가운데에 가장 가까운 띠를 고른다. 위아래로 띠 높이의 pad(20%)만큼 더.
 */
export function inkBand(px, w, h, { dark = 128, pad = 0.2, minFrac = 0.004, lineFrac = 0.6, gap = 2 } = {}) {
    if (!px || !(w > 0) || !(h > 0) || px.length < w * h * 4) return null;
    const minDots = Math.max(2, Math.round(w * minFrac)), lineDots = Math.round(w * lineFrac);
    const ink = new Uint8Array(h);
    for (let y = 0; y < h; y++) {
        let n = 0;
        for (let x = 0; x < w; x++) if (px[(y * w + x) * 4] < dark) n++;
        ink[y] = n >= minDots && n <= lineDots ? 1 : 0;
    }
    const bands = [];
    let s = -1, last = -1;
    for (let y = 0; y < h; y++) {
        if (!ink[y]) continue;
        if (s >= 0 && y - last - 1 <= gap) { last = y; continue; }
        if (s >= 0) bands.push([s, last + 1]);
        s = y; last = y;
    }
    if (s >= 0) bands.push([s, last + 1]);
    if (!bands.length) return null;
    const tall = Math.max(...bands.map(b => b[1] - b[0]));
    const mid = h / 2;
    const dist = (b) => (mid >= b[0] && mid < b[1] ? 0 : Math.min(Math.abs(b[0] - mid), Math.abs(b[1] - mid)));
    const pick = bands.filter(b => (b[1] - b[0]) * 3 >= tall).sort((a, b) => dist(a) - dist(b) || (b[1] - b[0]) - (a[1] - a[0]))[0];
    const bh = pick[1] - pick[0], p = Math.max(1, Math.round(bh * pad));
    return { y0: Math.max(0, pick[0] - p), y1: Math.min(h, pick[1] + p) };
}

/**
 * 고른 이름의 글자 확률 평균 — 줄 글자(chars, 차례대로)에서 이름 글자를 앞에서부터 찾아 맞춘다(공백 빼고).
 *   이름 글자 하나라도 못 찾으면 0(자모로 읽혀 합쳐진 글자 등 — 낮은 확률로 본다). 이름이 비면 0.
 */
export function nameConf(chars, name) {
    const want = Array.from(String(name || '').normalize('NFC')).filter(c => !/\s/.test(c));
    if (!want.length || !Array.isArray(chars)) return 0;
    const same = (a, b) => a === b || (b === '*' && (a === '＊' || a === '*'));
    let i = 0, sum = 0;
    for (const ch of want) {
        while (i < chars.length && !same(String(chars[i].c).normalize('NFC'), ch)) i++;
        if (i >= chars.length) return 0;
        sum += Number(chars[i].p) || 0;
        i++;
    }
    return sum / want.length;
}

/** 고른 이름의 글자 확률 가운데 가장 낮은 값 — 맞추는 방법은 nameConf 와 같음(못 찾은 글자가 있으면 0) */
export function nameMinConf(chars, name) {
    const want = Array.from(String(name || '').normalize('NFC')).filter(c => !/\s/.test(c));
    if (!want.length || !Array.isArray(chars)) return 0;
    const same = (a, b) => a === b || (b === '*' && (a === '＊' || a === '*'));
    let i = 0, lo = 1;
    for (const ch of want) {
        while (i < chars.length && !same(String(chars[i].c).normalize('NFC'), ch)) i++;
        if (i >= chars.length) return 0;
        lo = Math.min(lo, Number(chars[i].p) || 0);
        i++;
    }
    return lo;
}

// 1판에서 이미 읽은 이름을 PaddleOCR 결과로 바꾸는 기준(12/14 리뷰 — 맞는 이름을 틀린 이름으로 바꾸지 않게 빈 칸 채우기보다 엄격하게).
//   글자마다 확률이 모두 REC_SWAP_MIN 이상이고, 1판 이름과 모양이 같을 때만(글자 수·* 자리가 같고 다른 글자가 꼭 1개 — 비슷한 글자를 잘못 읽은 것만 고침)
export const REC_SWAP_MIN = 0.85;
/** 1판 이름(old) → PaddleOCR 이름(p = { name, min: 글자 확률 최솟값 })으로 바꿀까 */
export function shouldSwapName(old, p, min = REC_SWAP_MIN) {
    const norm = (s) => Array.from(String(s || '').normalize('NFC').replace(/＊/g, '*').replace(/\s+/g, ''));
    const a = norm(old), b = norm(p && p.name);
    if (!a.length || a.length !== b.length || !(Number(p.min) >= min)) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        if ((a[i] === '*') !== (b[i] === '*')) return false;
        if (a[i] !== b[i]) diff++;
    }
    return diff === 1;
}

/** 줄 하나의 paddle 결과가 믿을 만한가(이름이 있고 이름 글자 확률 ≥ min) — 아니면 그 줄을 tesseract 로도 읽는다 */
export const recGood = (p, min = REC_MIN) => !!(p && p.name && Number(p.conf) >= min);

/**
 * 줄마다 결과 → 고른 이름. rs = [{ p: {name, conf} | null(paddle 안 돎·실패), t: tesseract 이름 | ''·undefined(안 돎) }] (읽은 차례).
 *   차례대로 줄마다: paddle 이 믿을 만하면 paddle → 아니면 tesseract 이름. 어느 줄에서도 못 고르면 확률 낮은 paddle 이름 중 가장 높은 것.
 *   → { name, src: 'paddle' | 'tesseract' | 'paddle-low' | '' }
 */
export function pickLineName(rs, min = REC_MIN) {
    const list = Array.isArray(rs) ? rs : [];
    for (const r of list) {
        if (!r) continue;
        if (recGood(r.p, min)) return { name: r.p.name, src: 'paddle' };
        if (r.t) return { name: r.t, src: 'tesseract' };
    }
    const low = list.filter(r => r && r.p && r.p.name).sort((a, b) => (Number(b.p.conf) || 0) - (Number(a.p.conf) || 0))[0];
    return low ? { name: low.p.name, src: 'paddle-low' } : { name: '', src: '' };
}
