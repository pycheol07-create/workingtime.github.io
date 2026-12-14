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
// ───────── 이름 줄 찾기(2026-12-14 — 첫 판 낱말 자리로 '보내는분' 줄을 다시 크게 읽으려고) ─────────
/**
 * 낱말 [{text, x0, y0, x1, y1}] → 줄 [{text, x0, x1, y0, y1, h}](위에서 아래, 줄 안은 왼쪽부터). 세로 가운데가 줄 높이의 반 안이면 같은 줄.
 *   psm 11 은 이름과 번호를 다른 줄 글자로 내놓기도 해서 글자 순서가 아니라 상자 자리로 묶는다. h = 줄 낱말 높이의 가운데값.
 */
export function wordLines(words) {
    const ws = (Array.isArray(words) ? words : []).filter(w => w && String(w.text || '').trim()
        && [w.x0, w.x1, w.y0, w.y1].every(Number.isFinite) && w.x1 > w.x0 && w.y1 > w.y0)
        .map(w => ({ text: String(w.text).trim(), x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1, cy: (w.y0 + w.y1) / 2, h: w.y1 - w.y0 }))
        .sort((a, b) => a.cy - b.cy);
    const lines = [];
    for (const w of ws) {
        const ln = lines.find(l => Math.abs(l.cy - w.cy) <= Math.min(l.h0, w.h) * 0.5);
        if (ln) ln.ws.push(w);
        else lines.push({ ws: [w], cy: w.cy, h0: w.h });
    }
    return lines.map(l => {
        const s = l.ws.sort((a, b) => a.x0 - b.x0);
        const hs = s.map(w => w.h).sort((a, b) => a - b);
        return { text: s.map(w => w.text).join(' '), x0: Math.min(...s.map(w => w.x0)), x1: Math.max(...s.map(w => w.x1)),
            y0: Math.min(...s.map(w => w.y0)), y1: Math.max(...s.map(w => w.y1)), h: hs[Math.floor(hs.length / 2)], ws: s };
    }).sort((a, b) => a.y0 - b.y0);
}
// 이름 줄 표지 — 휴대폰 번호 앞부분(끝까지 못 읽어도) · '보내는' 라벨(헷갈림 포함). '받는' 줄(받는분 = 우리 회사)은 뺀다
// 0 을 O 로 읽는 일이 잦다(12/14 계획 점검) — 앞 0 과 가운데 숫자는 O 도 받는다
const LINE_PHONE = /(?<![0-9])[0Oo]1[016789Oo][ .\-‐‑–—]?[0-9Oo]{2,4}/;
const LINE_MASK = /(?<![0-9])[0Oo]1[016789Oo][ .\-‐‑–—]?[0-9Oo]{2,4}[ .\-‐‑–—:]?[0-9Oo]{0,4}[*＊+xX※]/;
const LINE_SEND = /[보브부]\s*[내네]\s*[는늘능]/;
const LINE_SKIP = /받\s*는/;
export const LINE_PAD = 0.6;   // 줄 위아래로 줄 높이의 몇 배 더 자를지(기울기 오차·이름 글자가 조금 위아래로 어긋난 것)
/** 읽은 한 줄 글자 → 이름 줄 차례: 0 가린 휴대폰 번호 · 1 휴대폰 번호 · 2 '보내는' 라벨 · -1 아님('받는' 줄 포함) */
export function lineRank(text) {
    const t = String(text || '');
    return LINE_SKIP.test(t) ? -1 : LINE_MASK.test(t) ? 0 : LINE_PHONE.test(t) ? 1 : LINE_SEND.test(t) ? 2 : -1;
}
/**
 * 첫 판 낱말(그 판 canvas W×H 픽셀, angle 도만큼 바로 세운 그림) → 이름이 있을 줄의 영역(원본 사진 비율) 최대 max 개.
 *   차례: 가린 휴대폰 번호 줄 → 휴대폰 번호 줄 → '보내는' 라벨 줄. 가로는 라벨 영역 왼쪽(roi.x0, 없으면 0)부터 —
 *   번호 줄은 번호 끝 + 글자 2개까지(라벨 밖까지 길면 기울기 어긋남·잡음이 커진다, 12/14 계획 점검), '보내는' 줄은 이름이 상자에 없을 수 있어 글자 10개만큼 더(roi 오른쪽 끝까지만).
 *   바로 세운 그림의 자리를 원본 자리로 되돌린다(ocrView 가 가운데를 축으로 -angle 돌려 그림 → 반대로 +angle). 줄 네 귀퉁이를 되돌려 위아래 끝을 잡는다.
 *   → [{ x0, x1, y0, y1, lh, kind }] — lh = 줄 높이(원본 높이 비율), kind = 'mask' | 'phone' | 'label'
 */
export function senderLines(words, W, H, { angle = 0, roi = null, max = 2 } = {}) {
    if (!(W > 0) || !(H > 0)) return [];
    const a = (Number(angle) || 0) * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    const back = (x, y) => { const dx = x - W / 2, dy = y - H / 2; return [(dx * cos - dy * sin + W / 2) / W, (dx * sin + dy * cos + H / 2) / H]; };
    const rank = lineRank;
    const cl = (v) => Math.min(1, Math.max(0, v)), r = (v) => Math.round(v * 1000) / 1000;
    const kinds = ['mask', 'phone', 'label'];
    const cands = wordLines(words).map(l => ({ l, k: rank(l.text) })).filter(x => x.k >= 0).sort((p, q) => p.k - q.k || p.l.y0 - q.l.y0);
    // 줄은 사진 폭 전체에서 묶이므로(오른쪽 칸 글자도 같은 줄) 오른쪽 끝은 표지 낱말(번호·'보내는')에서 잰다 — 낱말 1~3개를 이어 맞춰 본다(12/14 리뷰)
    const anchor = (l, k) => {
        const re = [LINE_MASK, LINE_PHONE, LINE_SEND][k];
        for (let i = 0; i < l.ws.length; i++) for (let j = i; j < Math.min(l.ws.length, i + 3); j++) {
            if (re.test(l.ws.slice(i, j + 1).map(w => w.text).join(' '))) return l.ws[j];
        }
        return l.ws[l.ws.length - 1];
    };
    const xMax = roi ? cl(Number.isFinite(roi.wordsX1) ? roi.wordsX1 : roi.x1) : 1;   // labelRoi 의 x1 은 늘 1 — 낱말 오른쪽 끝(wordsX1)을 상한으로
    const out = [];
    for (const { l, k } of cands) {
        const pts = [back(l.x0, l.y0), back(l.x1, l.y0), back(l.x0, l.y1), back(l.x1, l.y1)];
        const ys = pts.map(p => p[1]);
        const lh = l.h / H;
        const aw = anchor(l, k);
        // 번호 줄은 번호 끝 + 글자 2개, '보내는' 줄은 이름이 상자에 없을 수 있어 글자 10개만큼 더(라벨 오른쪽 칸 글자가 섞이면 이름이 길어진다 — 12/14 진짜 인식 시험 C)
        const xEnd = Math.min(xMax, cl(Math.max(back(aw.x1, aw.y0)[0], back(aw.x1, aw.y1)[0]) + (l.h * (k === 2 ? 10 : 2)) / W));
        const y0 = cl(Math.min(...ys) - lh * LINE_PAD), y1 = cl(Math.max(...ys) + lh * LINE_PAD);
        if (out.some(o => Math.min(o.y1, y1) - Math.max(o.y0, y0) > (y1 - y0) * 0.5)) continue;   // 같은 줄을 두 번 읽지 않게
        out.push({ x0: r(roi ? cl(roi.x0) : 0), x1: r(xEnd), y0: r(y0), y1: r(y1), lh: r(lh), kind: kinds[k] });
        if (out.length >= max) break;
    }
    return out;
}
/** 낱말들의 줄 높이 가운데값(그 판 픽셀) — 없으면 0. 이름 자리 누르기의 자를 높이에 쓴다 */
export function medianLineH(words) {
    const hs = wordLines(words).map(l => l.h).sort((a, b) => a - b);
    return hs.length ? hs[Math.floor(hs.length / 2)] : 0;
}
/**
 * 줄 영역(원본 비율) → 인식에 넘길 긴 변(픽셀). 줄 글자 높이가 약 target 픽셀이 되게 — 원본보다 1~2.5배(그 위로는 흐려질 뿐), 긴 변 maxLong 까지.
 */
export function lineScaleLong(area, srcW, srcH, { target = 48, maxK = 2.5, maxLong = 2400 } = {}) {
    const w = (area.x1 - area.x0) * srcW, h = (area.y1 - area.y0) * srcH, lhPx = Math.max(1, (area.lh || 0.02) * srcH);
    const k = Math.min(maxK, Math.max(1, target / lhPx));
    return Math.max(1, Math.min(maxLong, Math.round(Math.max(w, h) * k)));
}
/**
 * 판 그림(W×H 픽셀 — 원본의 parentArea 를 잘라 angle 도만큼 바로 세운 그림, ocrView)의 상자 → 원본 비율 영역 { x0, x1, y0, y1, lh }.
 *   senderLines 의 되돌리기(가운데 축으로 +angle)와 subArea 를 합친 것(2026-12-14 — 누르기 판의 줄 상자를 PaddleOCR 한 줄로 다시 읽으려고).
 *   padY = 위아래로 상자 높이의 몇 배 더. lh = 상자 높이(원본 높이 비율, lineScaleLong 에 넘김). 상자가 이상하면 null.
 */
export function viewToArea(box, W, H, angle = 0, parentArea = null, { padY = 0 } = {}) {
    if (!box || !(W > 0) || !(H > 0) || ![box.x0, box.x1, box.y0, box.y1].every(Number.isFinite) || !(box.x1 > box.x0) || !(box.y1 > box.y0)) return null;
    const a = (Number(angle) || 0) * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    const back = (x, y) => { const dx = x - W / 2, dy = y - H / 2; return [(dx * cos - dy * sin + W / 2) / W, (dx * sin + dy * cos + H / 2) / H]; };
    const pts = [back(box.x0, box.y0), back(box.x1, box.y0), back(box.x0, box.y1), back(box.x1, box.y1)];
    const cl = (v) => Math.min(1, Math.max(0, v));
    const lh = (box.y1 - box.y0) / H, pad = lh * (Number(padY) || 0);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const part = { x0: cl(Math.min(...xs)), x1: cl(Math.max(...xs)), y0: cl(Math.min(...ys) - pad), y1: cl(Math.max(...ys) + pad) };
    const A = parentArea || { x0: 0, x1: 1, y0: 0, y1: 1 };
    return { ...subArea(A, part), lh: Math.round(lh * (A.y1 - A.y0) * 10000) / 10000 };
}
/** 영역(비율) 안의 일부(그 영역에 대한 비율) → 사진 전체에 대한 비율 */
export function subArea(a, part) {
    const A = a || { x0: 0, x1: 1, y0: 0, y1: 1 }, P = part || {};
    const w = A.x1 - A.x0, h = A.y1 - A.y0, r = (v) => Math.round(v * 1000) / 1000;
    return { x0: r(A.x0 + w * (P.x0 ?? 0)), x1: r(A.x0 + w * (P.x1 ?? 1)), y0: r(A.y0 + h * (P.y0 ?? 0)), y1: r(A.y0 + h * (P.y1 ?? 1)) };
}

// ───────── 글자 줄 자리 찾기(잉크, 2026-12-14 — 글자 내용에 기대지 않고) ─────────
// 첫 판 낱말이 이름 줄을 하나도 못 찾은 사진(실사 모양: 작은 글씨가 뭉개져 번호·'보내는' 이 안 읽힘)에서도 PaddleOCR 로 줄마다 읽어 보려고
//   바로 세운 흑백 그림(ocrView — 글자 ≈ 0, 종이 ≈ 255)에서 글자 줄 자리만 찾는다.
//   ① 폭·높이의 INK_RUN 넘게 이어진 어두운 줄(표 선·칸 테두리)을 지운다 ② 이어진 어두운 덩어리(8방향)를 찾고 너무 큰 것(그림·딱지)은 뺀다
//   ③ 세로로 겹치고 가까운(줄 높이 1.2배 안) 덩어리를 왼쪽부터 이어 '토막'으로 ④ 세로 가운데가 같은 토막을 한 줄로(이름과 번호 사이가 멀어도 —
//   기준선이 다른 옆 글자(밑에 깔린 옛 라벨 등)는 따로) ⑤ 줄 높이가 흔한 글자 높이(가운데값)의 0.55~1.8배인 줄만(큰 글씨·바코드·잡티 제외)
//   ⑥ 줄마다 첫 토막부터 줄 높이 INK_SPAN 배까지만 — PaddleOCR 계산은 폭에 비례한다(이름 + 가린 휴대폰 번호가 들어갈 만큼).
//   star = 가림 글자(*) 모양이 잇달아 몇 개 있나(starRun) — 부르는 쪽이 읽는 차례를 정할 때만 쓴다(거르지 않는다).
//   lh = 짐작한 글자 높이(그 그림 픽셀, 0 = 모름). 주면 세로 긴 선·너무 큰 덩어리 기준을 그림 높이 대신 글자 높이 INK_LH_K 배로 — 몇 줄짜리 좁은 그림
//   (① 이름 자리 누르기, 글자가 그림 높이의 ~0.2)에서 글자 세로 획이 '긴 선'으로 지워지거나 글자가 '큰 덩어리'로 빠지지 않게(12/14 리뷰).
//   → [{ x0, x1, y0, y1, h, star }](그 그림 픽셀, 위에서 아래). 글자는 읽지 않는다.
export const INK_DARK = 128;
export const INK_LH_K = 2.5;
export const INK_RUN = 0.06;
export const INK_SPAN = 30;   // 높이 48 로 맞추면 폭 약 1000 — 이름과 번호 사이가 넓은 라벨도 가린 번호 끝(****)까지
export function inkLines(px, w, h, { dark = INK_DARK, run = INK_RUN, span = INK_SPAN, lh: lhHint = 0 } = {}) {
    if (!px || !(w > 2) || !(h > 2) || px.length < w * h * 4) return [];
    const n = w * h, b = new Uint8Array(n);
    for (let i = 0; i < n; i++) b[i] = px[i * 4] < dark ? 1 : 0;
    // ① 긴 선 — 가로·세로를 먼저 다 찾고 나서 지운다(가로를 지워 세로가 끊기지 않게)
    const hint = Number(lhHint) > 0 ? Number(lhHint) : 0;
    const kill = new Uint8Array(n), rh = Math.max(24, Math.round(w * run)), rv = Math.max(24, Math.round(hint ? hint * INK_LH_K : h * run));
    const maxCh = hint ? hint * INK_LH_K : h * 0.15;
    for (let y = 0; y < h; y++) {
        let k = 0;
        for (let x = 0; x <= w; x++) {
            if (x < w && b[y * w + x]) { k++; continue; }
            if (k >= rh) for (let j = x - k; j < x; j++) kill[y * w + j] = 1;
            k = 0;
        }
    }
    for (let x = 0; x < w; x++) {
        let k = 0;
        for (let y = 0; y <= h; y++) {
            if (y < h && b[y * w + x]) { k++; continue; }
            if (k >= rv) for (let j = y - k; j < y; j++) kill[j * w + x] = 1;
            k = 0;
        }
    }
    for (let i = 0; i < n; i++) if (kill[i]) b[i] = 0;
    // ② 덩어리(8방향) — 본 칸은 2 로
    const comps = [], stack = new Int32Array(n);
    for (let i = 0; i < n; i++) {
        if (b[i] !== 1) continue;
        let sp = 0, x0 = w, x1 = -1, y0 = h, y1 = -1, cnt = 0;
        b[i] = 2; stack[sp++] = i;
        while (sp) {
            const p = stack[--sp], x = p % w, y = (p - x) / w;
            cnt++;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            for (let dy = -1; dy <= 1; dy++) {
                const yy = y + dy;
                if (yy < 0 || yy >= h) continue;
                for (let dx = -1; dx <= 1; dx++) {
                    const xx = x + dx;
                    if (xx < 0 || xx >= w) continue;
                    const q = yy * w + xx;
                    if (b[q] === 1) { b[q] = 2; stack[sp++] = q; }
                }
            }
        }
        const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
        if (cnt >= 2 && ch <= maxCh && cw <= w * 0.25) comps.push({ x0, x1: x1 + 1, y0, y1: y1 + 1, h: ch, w: cw, cnt });
    }
    // ③ 토막 — 왼쪽부터, 세로로 반 넘게 겹치고(작은 쪽 기준) 가로로 가까운 덩어리를 잇는다. 훨씬 큰 덩어리는 잇지 않는다(옆 큰 글씨·막대)
    comps.sort((p, q) => p.x0 - q.x0);
    const segs = [];
    let open = [];
    for (const c of comps) {
        open = open.filter(s => c.x0 - s.x1 <= s.ref * 1.2 + 2);
        let best = null, bo = 0;
        for (const s of open) {
            const ov = Math.min(s.y1, c.y1) - Math.max(s.y0, c.y0);
            if (ov > 0 && ov >= Math.min(c.h, s.y1 - s.y0) * 0.5 && c.h <= s.ref * 1.8 + 2 && ov > bo) { best = s; bo = ov; }
        }
        if (best) {
            best.x1 = Math.max(best.x1, c.x1); best.y0 = Math.min(best.y0, c.y0); best.y1 = Math.max(best.y1, c.y1);
            best.ref = Math.max(best.ref, c.h); best.cnt += c.cnt; best.k++; best.cs.push(c);
        } else {
            const s = { x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1, ref: c.h, cnt: c.cnt, k: 1, cs: [c] };
            segs.push(s); open.push(s);
        }
    }
    const ss = segs.filter(s => s.ref >= 4 && s.cnt >= 8).map(s => ({ ...s, sh: s.y1 - s.y0, cy: (s.y0 + s.y1) / 2 }));
    const hs = ss.filter(s => s.k >= 2).map(s => s.sh).sort((p, q) => p - q);
    if (!hs.length) return [];
    const med = hs[Math.floor(hs.length / 2)];
    // ④ 줄 — 세로 가운데 차이가 줄 높이의 0.35 안이고 높이가 비슷한(1.6배 안) 토막
    const rows = [];
    for (const s of ss.sort((p, q) => p.cy - q.cy)) {
        const r = rows.find(x => Math.abs(x.cy - s.cy) <= Math.max(x.h, s.sh) * 0.35 && Math.max(x.h, s.sh) <= Math.min(x.h, s.sh) * 1.6);
        if (r) { r.segs.push(s); r.cy = (r.cy * (r.segs.length - 1) + s.cy) / r.segs.length; }
        else rows.push({ cy: s.cy, h: s.sh, segs: [s] });
    }
    const out = [];
    for (const r of rows) {
        const sg = r.segs.sort((p, q) => p.x0 - q.x0);
        const sh = sg.map(s => s.sh).sort((p, q) => p - q), lh = sh[Math.floor(sh.length / 2)];
        if (lh < med * 0.55 || lh > med * 1.8) continue;
        // ⑥ 첫 토막부터 줄 높이 span 배까지
        const x0 = sg[0].x0, lim = x0 + lh * span;
        const use = sg.filter(s => s.x0 < lim);
        const x1 = Math.min(lim, Math.max(...use.map(s => s.x1)));
        if (x1 - x0 < lh * 2) continue;   // 글자 한두 개짜리 — 이름 + 번호 줄이 아니다
        const y0 = Math.min(...use.map(s => s.y0)), y1 = Math.max(...use.map(s => s.y1));
        out.push({ x0, x1: Math.round(x1), y0, y1, h: lh, star: starRun(use.flatMap(s => s.cs).filter(c => c.x0 < x1), y0, lh) });
    }
    return out.sort((p, q) => p.y0 - q.y0);
}

/**
 * 가림 글자(*) 모양이 잇달아 몇 개인지(가장 긴 것) — 가린 휴대폰 번호(****)·가린 이름(홍**)이 있는 줄을 먼저 읽으려고(2026-12-14).
 *   * = 줄 높이의 0.2~0.6 인 작은 덩어리, 가로·세로 비슷(0.6~1.7배), 줄 위쪽(가운데가 줄 위 55% 안), 너무 꽉 차거나 비지 않음(0.2~0.8).
 *   왼쪽부터 그런 덩어리가 다른 덩어리 없이 줄 높이 0.8 안 간격으로 이어진 수. 한글 받침 위 자모도 작고 위쪽이지만 사이에 다른 자모가 끼어 길게 잇닿지 않는다.
 */
function starRun(cs, y0, lh) {
    let best = 0, run = 0, prev = null;
    for (const c of cs.slice().sort((p, q) => p.x0 - q.x0)) {
        const cy = (c.y0 + c.y1) / 2, fill = c.cnt / Math.max(1, c.w * c.h);
        const star = c.h >= lh * 0.2 && c.h <= lh * 0.6 && c.w >= c.h * 0.6 && c.w <= c.h * 1.7 && cy <= y0 + lh * 0.55 && fill >= 0.2 && fill <= 0.8;
        if (star && prev && run && c.x0 - prev.x1 <= lh * 0.8) run++;
        else run = star ? 1 : 0;
        if (run > best) best = run;
        prev = c;
    }
    return best;
}
