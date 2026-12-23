// === js/lib/product-label.js ===
// 상품 바코드 라벨(2026-12-23) — 이지어드민 라벨 양식(가로 748 × 세로 598 칸)의 좌표를 그대로 옮겨 라벨 한 장을 SVG 글자로 만든다.
//   칸: 출력일(mmddyy)·상품코드·상품명·옵션·바코드(Code 128 B, 상품코드)·로케이션('D-3-386(4)/ S610509')·안내 두 줄. 빨간 GOGOSING 띠는 용지에 이미 찍혀 있다(여기서 그리지 않는다).
//   바코드는 사용자가 준 실물 사진(S610509)의 막대와 맞춰 확인했다(tests/product-label.test.js 에 같은 막대가 있다).
// 순수 모듈(DOM/Firebase 없음). 화면은 js/product-label-print.js.

const str = (v) => (v == null ? '' : String(v));
const esc = (s) => str(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 제어문자는 SVG 에 못 쓴다 — 빈칸으로
const clean = (s) => str(s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

// ───────── Code 128 B ─────────
const PAT = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 '
    + '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 '
    + '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 '
    + '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 '
    + '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 '
    + '114131 311141 411131 211412 211214 211232 2331112').split(' ');
const START_B = 104, STOP = 106;

/** 글자 → 막대·틈 폭 목록(막대부터 번갈아). 영문·숫자·기호(ASCII 32~126)가 아니거나 비면 null */
export function code128B(text) {
    const t = str(text);
    if (!/^[\x20-\x7e]{1,40}$/.test(t)) return null;
    const v = [...t].map(c => c.charCodeAt(0) - 32);
    const check = v.reduce((s, x, i) => s + x * (i + 1), START_B) % 103;
    return [START_B, ...v, check, STOP].flatMap(x => [...PAT[x]].map(Number));
}

// ───────── 양식 ─────────
export const FORM = Object.freeze({ w: 748, h: 598 });
/** 글자 크기 1pt = 양식 몇 칸 — 실물 사진의 글자 폭으로 맞춤 */
export const PT = 2.65;
export const FONT = "'HY견고딕','HYGothic-Extra','맑은 고딕','Malgun Gothic',sans-serif";
// [칸, x, y, 가로, 세로, 글자 pt] — 이지어드민 양식 화면의 값 그대로(전부 가운데 정렬, 보통 굵기)
export const FIELDS = Object.freeze([
    ['date', 1, 0, 154, 48, 12],
    ['code', 566, 12, 136, 40, 12],
    ['name', 17, 64, 718, 54, 15],
    ['option', 17, 159, 719, 37, 11],
    ['loc', 82, 330, 575, 35, 11],
    ['site', 75, 376, 601, 50, 11],
    ['notice', 77, 425, 600, 39, 11],
]);
export const BARCODE = Object.freeze({ x: 60, y: 209, w: 596, h: 108 });
export const FIXED = Object.freeze({ site: '고고싱♥ www.ggsing.com', notice: '★반품시 이 스티커를 동봉해주세요★' });

/** 'YYYY-MM-DD' → 'mmddyy' */
export function printDate(day) {
    const m = /^\d{2}(\d{2})-(\d{2})-(\d{2})$/.exec(str(day));
    return m ? m[2] + m[3] + m[1] : '';
}
/** 로케이션 칸 — 'D-3-386(4)/ S610509'. 자리가 없으면 상품코드만, 칸 수(angleSize)를 모르면 괄호 없이 */
export function locText(id, angle, code) {
    const a = clean(angle);
    return clean(id) ? `${clean(id)}${/^\d+$/.test(a) ? `(${a})` : ''}/ ${clean(code)}` : clean(code);
}

/** 글자 너비 어림(em) — 한글·기호 1, 대문자·숫자 0.66, 그 밖 0.58. 칸보다 길 때 줄이는 데만 쓴다 */
export const emWidth = (s) => [...str(s)].reduce((t, c) => t + (/[^\x00-\x7f]/.test(c) ? 1 : /[A-Z0-9@%&]/.test(c) ? 0.66 : /[ .,'()[\]\-/:;|]/.test(c) ? 0.4 : 0.58), 0);

/** 라벨 한 장 — {code, name, option, loc, date} → '<svg …>' (바코드로 못 만드는 코드면 null) */
export function labelSvg(item) {
    const code = clean(item && item.code), bars = code128B(code);
    if (!bars) return null;
    const v = { ...FIXED, date: clean(item.date), code, name: clean(item.name), option: clean(item.option), loc: clean(item.loc) };
    const texts = FIELDS.map(([k, x, y, w, h, pt]) => {
        if (!v[k]) return '';
        const size = Math.min(pt * PT, w / Math.max(emWidth(v[k]), 0.1));
        return `<text x="${x + w / 2}" y="${(y + h / 2 + size * 0.36).toFixed(1)}" font-size="${size.toFixed(1)}">${esc(v[k])}</text>`;
    }).join('');
    const unit = BARCODE.w / bars.reduce((a, b) => a + b, 0);
    let at = 0;
    const d = bars.map((b, i) => {
        const x = BARCODE.x + at * unit;
        at += b;
        return i % 2 ? '' : `M${x.toFixed(2)} ${BARCODE.y}h${(b * unit).toFixed(2)}v${BARCODE.h}h-${(b * unit).toFixed(2)}z`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${FORM.w} ${FORM.h}" font-family="${FONT}" text-anchor="middle" fill="#000">${texts}<path d="${d}" shape-rendering="crispEdges"/></svg>`;
}

// ───────── 장수 ─────────
export const COPIES_MAX = 200;       // 한 상품
export const TOTAL_MAX = 500;        // 한 번에
/** 장수 칸의 글자 → 0~COPIES_MAX 정수(잘못된 글자는 0) */
export const copiesOf = (v) => (/^\d{1,4}$/.test(str(v).trim()) ? Math.min(COPIES_MAX, Number(v)) : 0);
/** 입고 줄(lineRows) → 상품코드마다 한 줄 {code, name, option, qty}. 처음 나온 순서, 이름·옵션은 먼저 채워진 값 */
export function groupByCode(lines) {
    const m = new Map();
    for (const x of lines || []) {
        const code = clean(x && x.code);
        if (!code128B(code)) continue;
        const g = m.get(code) || { code, name: '', option: '', qty: 0 };
        g.name = g.name || clean(x.name);
        g.option = g.option || clean(x.option);
        g.qty += Number(x.qty) > 0 ? Math.floor(Number(x.qty)) : 0;
        m.set(code, g);
    }
    return [...m.values()];
}

// ───────── 용지 ─────────
export const PAPER_DEFAULT = Object.freeze({ w: 75, h: 60 });   // 실물 사진의 막대 간격(203dpi 477점)·양식 칸(10칸 = 1mm)으로 맞춤
/** 저장해 둔 용지 크기(mm) → {w, h}. 20~120mm 밖이거나 깨졌으면 기본 */
export function paperOf(raw) {
    const ok = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 20 && x <= 120;
    return raw && ok(raw.w) && ok(raw.h) ? { w: raw.w, h: raw.h } : { ...PAPER_DEFAULT };
}
/** 인쇄 문서 — svgs 를 한 장에 하나씩. 마지막 장 뒤에는 쪽을 넘기지 않는다(빈 라벨이 안 나오게) */
export function printHtml(svgs, paper) {
    const { w, h } = paperOf(paper);
    return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>상품 바코드</title><style>
@page { size: ${w}mm ${h}mm; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
.l { width: ${w}mm; height: ${(h - 0.2).toFixed(1)}mm; overflow: hidden; break-after: page; }
.l:last-child { break-after: auto; }
.l svg { display: block; width: 100%; height: 100%; }
</style></head><body>${(svgs || []).map(s => `<div class="l">${s}</div>`).join('')}</body></html>`;
}
