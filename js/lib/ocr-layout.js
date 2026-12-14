// === js/lib/ocr-layout.js — 사진 속 라벨 자리·글자 줄 기울기 재기(순수 함수, 2026-12-14 교환반품 라벨 실사) ===
// labelRoi: 세로로 찍은 사진에서 라벨은 가운데 1/3 쯤 — 첫 판(전체)에서 읽힌 낱말 자리로 라벨 영역을 잡아, 그 안만 잘라 확대한다
//   (전체를 줄여 읽으면 원운송장번호·보내는분 같은 작은 글씨가 뭉갠다).
// 폰으로 찍은 라벨은 1~3도쯤 기울어 있다. 글자 인식(Tesseract, psm 11·6)은 1도만 기울어도 작은 글씨 줄(원운송장번호·보내는분)을
// 통째로 놓쳤다(실사 모양 가짜 라벨: 0도 = 읽음, 1.2도 = 못 읽음). 그래서 인식 전에 기울기를 재서 바로 세운다(js/ocr-engine.js ocrView angle).
// 방법: 어두운 점들의 좌표를 각도마다 '줄 방향'으로 투영해 줄별 개수 막대를 만들고, 막대가 가장 뾰족한(제곱합이 큰) 각도를 고른다
//   — 글자 줄·표 선이 그 각도에서 한 줄로 모인다. 거친 걸음(0.5도) → 고운 걸음(0.1도).

export const SKEW_MAX = 6;        // 이 각도(도)까지만 찾는다 — 그보다 크게 기운 사진은 다시 찍는 게 낫다
export const SKEW_MIN_POINTS = 200;

/**
 * 회색 픽셀(RGBA, R 칸만 봄) → 어두운 점 좌표 [x0,y0,x1,y1,…](Float32Array). step 칸마다 하나씩, 많으면 limit 개까지.
 * paper = true: '흰 종이 위 작은 글씨' 점만 — 위·아래로 높이 PAPER_D 만큼 떨어진 곳이 둘 다 종이처럼 밝아야(밝기 상위 10% 값의 PAPER_K 이상) 센다.
 *   봉투 인쇄의 큰 글씨(둘레가 봉투색)·바코드 막대(위아래도 막대)는 빠지고 라벨 글자·표 선이 남는다(2026-12-14 — 라벨만 기울고 봉투 글씨는
 *   반듯한 사진에서 봉투 글씨가 기울기를 0 으로 끌고 갔다).
 */
export const PAPER_D = 0.015;
export const PAPER_K = 0.85;
export function darkPoints(px, w, h, { dark = 110, step = 1, limit = 40000, paper = false } = {}) {
    const out = [];
    if (!px || w < 2 || h < 2) return new Float32Array(0);
    let seen = 0, d = 0, bright = 0;
    if (paper) {
        const hist = new Array(256).fill(0);
        for (let i = 0; i < w * h; i += 7) hist[px[i * 4]]++;
        let tot = 0; for (const c of hist) tot += c;
        let acc = 0, p90 = 255;
        for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= tot * 0.9) { p90 = v; break; } }
        bright = p90 * PAPER_K;
        d = Math.max(2, Math.round(h * PAPER_D));
    }
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
        if (px[(y * w + x) * 4] >= dark) continue;
        if (paper && (y - d < 0 || y + d >= h || px[((y - d) * w + x) * 4] < bright || px[((y + d) * w + x) * 4] < bright)) continue;
        out.push(x, y); seen++;
    }
    if (seen <= limit) return Float32Array.from(out);
    const k = seen / limit, pick = new Float32Array(limit * 2);   // 고르게 솎기
    for (let i = 0; i < limit; i++) { const j = Math.floor(i * k) * 2; pick[i * 2] = out[j]; pick[i * 2 + 1] = out[j + 1]; }
    return pick;
}

function score(pts, h, w, deg) {
    const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    const off = Math.ceil(w * Math.abs(s)) + 2, n = Math.ceil(h * c + off * 2) + 2;
    const bins = new Float64Array(n);
    for (let i = 0; i < pts.length; i += 2) {
        const p = Math.round(pts[i + 1] * c - pts[i] * s) + off;
        if (p >= 0 && p < n) bins[p]++;
    }
    let sq = 0;
    for (let i = 0; i < n; i++) sq += bins[i] * bins[i];
    return sq;
}

/**
 * 점 좌표 → 글자 줄 기울기(도). 양수 = 오른쪽으로 갈수록 줄이 내려감(화면 기준 시계 방향).
 * 바로 세우려면 그 각도만큼 반대로(canvas rotate(-각도)) 돌린다. 점이 너무 적거나 뚜렷한 각도가 없으면 0.
 */
export function skewAngle(pts, w, h, { max = SKEW_MAX } = {}) {
    if (!pts || pts.length / 2 < SKEW_MIN_POINTS || !(w > 1) || !(h > 1)) return 0;
    let best = 0, bestS = -1;
    for (let d = -max; d <= max + 1e-9; d += 0.5) {
        const sc = score(pts, h, w, d);
        if (sc > bestS) { bestS = sc; best = d; }
    }
    const coarse = best;
    for (let d = Math.max(-max, coarse - 0.4); d <= Math.min(max, coarse + 0.4) + 1e-9; d += 0.1) {
        const sc = score(pts, h, w, d);
        if (sc > bestS) { bestS = sc; best = d; }
    }
    // 0도와 거의 같으면(1% 안) 돌리지 않는다 — 괜히 돌려 흐려지지 않게
    const zero = score(pts, h, w, 0);
    if (bestS <= zero * 1.01) return 0;
    return Math.round(best * 10) / 10;
}


// ───────── 라벨 자리 찾기(첫 판 낱말 자리로) ─────────
// 라벨에는 숫자(번호·전화·주소 번지)와 라벨 낱말(운송장·받는분·주소·수량…)이 몰려 있다. 봉투 인쇄 글씨에는 거의 없다.
//   그런 낱말(확신도 ROI_CONF 이상, 너무 큰 글씨 제외)의 세로 가운데를 줄 세워, 사진 높이 ROI_GAP 넘게 벌어진 곳에서 무리를 나누고
//   낱말이 하나뿐인 무리(봉투 인쇄의 '99.9%' 같은 것)는 버리고 나머지 무리를 모두 합쳐 라벨로 본다 — 라벨을 가까이 찍으면 라벨 안 줄 사이도
//   ROI_GAP 보다 벌어져 무리가 여럿이 된다(12/14 시험: 가장 큰 무리만 쓰자 가로 사진 라벨의 위 1/3 만 잡았다).
//   그 상자에 위아래 ROI_PAD_Y·좌우 ROI_PAD_X 를 붙인다(라벨 가장자리의 작은 글씨까지).
//   낱말이 ROI_MIN 개보다 적으면 null(못 찾음 — 부르는 쪽이 대신 영역을 정한다).
export const ROI_CONF = 40;
export const ROI_MIN = 3;
export const ROI_GAP = 0.12;
export const ROI_PAD_Y = 0.10;      // 위
export const ROI_PAD_Y_BOTTOM = 0.18;   // 아래는 더 — 원운송장번호·바코드 옆 사본은 라벨 아래쪽에 있다(12/14 리뷰)
export const ROI_MIN_WORDS = 5;     // 무리를 합친 낱말이 이보다 적으면 영역을 믿지 않는다(봉투 숫자 몇 개로 잘못 잡지 않게)
export const ROI_PAD_X = 0.15;
export const ROI_WORD = /[0-9]|운\s*송|송\s*장|접\s*수|받\s*는|보\s*내|주\s*소|전\s*화|수\s*량|운\s*임|분\s*류|반\s*품|성\s*명/;
/**
 * 첫 판 낱말들 [{text, conf, x0, y0, x1, y1}](그 판 canvas 의 픽셀) + 그 canvas 폭·높이 → 라벨 영역 비율 { x0, x1, y0, y1 } 또는 null.
 * 무리가 사진 거의 전체에 퍼져 있으면(라벨을 가까이 찍음) 전체에 가까운 영역이 나온다.
 */
export function labelRoi(words, W, H) {
    if (!Array.isArray(words) || !(W > 0) || !(H > 0)) return null;
    const ws = words.filter(w => w && Number(w.conf) >= ROI_CONF && ROI_WORD.test(String(w.text || ''))
        && Number.isFinite(w.y0) && Number.isFinite(w.y1) && w.y1 > w.y0 && (w.y1 - w.y0) < H * 0.12)
        .map(w => ({ x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1, c: (w.y0 + w.y1) / 2 }))
        .sort((a, b) => a.c - b.c);
    if (ws.length < ROI_MIN) return null;
    const groups = [[ws[0]]];
    for (let i = 1; i < ws.length; i++) {
        if (ws[i].c - ws[i - 1].c > H * ROI_GAP) groups.push([]);
        groups[groups.length - 1].push(ws[i]);
    }
    const g = groups.filter(x => x.length >= 2).flat();
    if (g.length < Math.max(ROI_MIN, ROI_MIN_WORDS)) return null;
    const cl = (v) => Math.min(1, Math.max(0, v)), r = (v) => Math.round(v * 1000) / 1000;
    const y0 = Math.min(...g.map(w => w.y0)) / H, y1 = Math.max(...g.map(w => w.y1)) / H;
    const x0 = Math.min(...g.map(w => w.x0)) / W, x1 = Math.max(...g.map(w => w.x1)) / W;
    // 오른쪽 끝은 사진 끝까지 — 첫 판은 라벨 왼쪽 글자만 읽힐 때가 많고(오른쪽은 작은 글씨·큰 칸), 원운송장번호는 라벨 오른쪽 끝에 있다
    //   (12/14 시험: 낱말 상자로 오른쪽을 자르자 오른쪽 판이 라벨 가운데를 읽어 원운송장번호를 놓쳤다). x1 은 참고로만 같이 돌려준다
    return { x0: r(cl(x0 - ROI_PAD_X)), x1: 1, y0: r(cl(y0 - ROI_PAD_Y)), y1: r(cl(y1 + ROI_PAD_Y_BOTTOM)), wordsX1: r(cl(x1 + ROI_PAD_X)) };
}
/** 영역(비율) 안의 일부(그 영역에 대한 비율) → 사진 전체에 대한 비율 */
export function subArea(a, part) {
    const A = a || { x0: 0, x1: 1, y0: 0, y1: 1 }, P = part || {};
    const w = A.x1 - A.x0, h = A.y1 - A.y0, r = (v) => Math.round(v * 1000) / 1000;
    return { x0: r(A.x0 + w * (P.x0 ?? 0)), x1: r(A.x0 + w * (P.x1 ?? 1)), y0: r(A.y0 + h * (P.y0 ?? 0)), y1: r(A.y0 + h * (P.y1 ?? 1)) };
}
