// === js/lib/sale-check.js ===
// 직원출고 가능 판단(2026-12-28 사용자 기준) — ① 재고가 접수보다 적으면 안 됨(남는 재고 = 정상재고 − 접수 가 사려는 수량 이상) ② 판매시작일부터 2주 이상 지남.
//   자료 = 로케이션관리 [오늘 재고 올리기] 파일. 올릴 때 js/location.js 가 Locations/SALE_CHECK 한 문서로 쓰고 직원출고 스캔(js/staff-sale.js)이 읽는다.
//     { v:1, at(ms), n, hasOrd, hasStart, badStart, codesJson: '{"S100001":[정상재고|null, 접수|null, 판매시작일 YYYYMMDD|0, 자리 id?]}' }
//     자리 = 파일의 로케이션 첫 자리(있을 때만) — 상품 DB 에 아직 없는 상품의 이름을 그 자리(ZONE 문서)에서 찾는다(2026-12-28i)
//     hasOrd·hasStart = 파일에 그 열이 있나(엑셀 읽는 함수가 빈칸의 키를 빼므로 값이 하나라도 있으면 있는 것) · badStart = 적혀 있는데 날짜로 못 읽은 상품 수
//   파일에 판매시작일 열이 없으면(hasStart false) ② 는 보지 않고 화면이 그렇다고 알린다. 순수 모듈(DOM·Firebase 없음).
import { normDay } from './last-out.js?v=36085d31f68f-09edcbbe';

export const CHECK_DOC = 'SALE_CHECK';
export const WAIT_DAYS = 14;
const JSON_MAX = 900000;             // Firestore 문서 한도(1MiB) 아래
const CODE_RE = /^[A-Za-z0-9-]{2,30}$/;
const ORD_RE = /^접수(수|수량)?$/;
const START_RE = /^판매(시작|개시)(일|일자|날짜)$/;

const str = (v) => String(v ?? '').trim();
const keyOf = (h) => str(h).replace(/[\s\u200b\ufeff]/g, '');
function numOf(v) {
    const t = str(v).replace(/,/g, '');
    return /^-?\d+(\.0+)?$/.test(t) ? Number(t) : null;
}
/** 날짜 칸 → 'YYYY-MM-DD' | ''. 엑셀 날짜 번호도 받는다 */
export function startDay(v) {
    const n = Number(str(v));
    if (n > 40000 && n < 60000) return new Date(Math.round((Math.floor(n) - 25569) * 86400000)).toISOString().slice(0, 10);
    const s = str(v), m = /^(\d{2}|\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})(?!\d)/.exec(s);      // 26-12-01 · 2026년 12월 1일
    return normDay(s) || (m ? normDay(`${m[1].length === 2 ? '20' : ''}${m[1]}-${m[2]}-${m[3]}`) : '');
}
/** '2F-…' 줄은 2층 수량이라 뺀다. 코드 고르는 법은 올리기(updateDatabaseA)와 같다 — 로케이션 괄호 안 S코드, 없으면 상품코드 */
function codeOfRow(row) {
    const loc = str(row['로케이션']);
    if (/^2F-/i.test(loc)) return '';
    const p = loc.indexOf('('), s = p < 0 ? -1 : loc.indexOf('S', p);
    return (s < 0 ? '' : loc.slice(s).trim()) || str(row['상품코드']);
}
/** 올린 파일 줄 → 저장할 문서(at 은 부르는 쪽) | null(담을 것이 없거나 너무 큼) */
export function buildCheck(rows) {
    const codes = {}, bad = new Set();
    const list = (rows || []).map((row) => {
        const o = { row, ord: '', start: '' };
        for (const k of Object.keys(row)) { const h = keyOf(k); if (ORD_RE.test(h)) o.ord = str(row[k]); else if (START_RE.test(h)) o.start = str(row[k]); }
        return o;
    });
    const hasOrd = list.some(o => o.ord !== ''), hasStart = list.some(o => o.start !== '');
    for (const { row, ord, start } of list) {
        const c = codeOfRow(row);
        if (!CODE_RE.test(c)) continue;
        const day = startDay(start), stock = str(row['정상재고']);
        if (start && !day && !/^[0\s:.-]+$/.test(start)) bad.add(c);
        // 열이 있는데 빈칸이면 0 — 열이 아예 없으면 모름
        const now = [stock === '' ? 0 : numOf(stock), ord !== '' ? numOf(ord) : hasOrd ? 0 : null, day ? Number(day.replace(/-/g, '')) : 0];
        const old = codes[c];
        // 같은 상품이 여러 줄이면 안전한 쪽 — 재고는 적은 값, 접수는 많은 값, 판매시작일은 늦은 값. 모르는 값이 섞이면 모름
        codes[c] = old ? [least(old[0], now[0], Math.min), least(old[1], now[1], Math.max), Math.max(old[2], now[2])] : now;
        const spot = (old && old[3]) || str(row['로케이션']).split('(')[0].trim();          // 'A-1-082(S1001' 모양도 있다 — location.js 업로드와 같은 규칙
        if (spot && spot.length <= 24) codes[c][3] = spot;
    }
    const n = Object.keys(codes).length, codesJson = JSON.stringify(codes);
    return n && codesJson.length <= JSON_MAX ? { v: 1, n, hasOrd, hasStart, badStart: bad.size, codesJson } : null;
}
/** 올린 사람에게 알릴 것 — 완료 알림에 붙인다 */
export function checkNote(chk) {
    if (!chk) return '';
    return [!chk.hasOrd && '파일에 접수 열이 없어 직원출고 가능 여부를 제대로 판단하지 못합니다', chk.badStart > 0 && `판매시작일을 날짜로 읽지 못한 상품 ${chk.badStart}개`].filter(Boolean).join(' · ');
}
const least = (a, b, f) => (a === null || b === null ? null : f(a, b));

/** 문서 → { at, hasStart, codes } | null */
export function parseCheck(d) {
    if (!d || d.v !== 1 || typeof d.codesJson !== 'string') return null;
    try {
        const codes = JSON.parse(d.codesJson);
        return codes && typeof codes === 'object' && !Array.isArray(codes) ? { at: Number(d.at) || 0, hasStart: d.hasStart === true, codes } : null;
    } catch { return null; }
}
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** 올해가 아니면 연도까지 */
const md = (day, today) => (day.slice(0, 4) === today.slice(0, 4) ? '' : `${Number(day.slice(0, 4))}년 `) + `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일`;
/** 판단 자료가 마지막으로 올린 파일의 것이 아님 — 예전 화면을 켜 둔 채 올리면 시각만 새것이 된다(2026-12-28). 자료는 업로드 시각보다 조금 먼저 쓰인다 */
export const isStale = (chk, uploadedAt) => !!chk && uploadedAt - chk.at > 10 * 60000;
/** 마지막 파일의 자리(없으면 '') */
export const spotOf = (chk, c) => (chk && Object.prototype.hasOwnProperty.call(chk.codes, c) && Array.isArray(chk.codes[c]) && chk.codes[c][3]) || '';
/** 자리 문서(ZONE_*)에서 그 상품의 이름·옵션 — 상품 DB 에 아직 없는 새 상품용. 없으면 null */
export function itemInZone(zone, spot, c) {
    const slot = zone && zone[spot];
    if (!slot || typeof slot !== 'object') return null;
    const it = [slot, ...(Array.isArray(slot.more) ? slot.more : [])].find(x => x && str(x.code).toUpperCase() === c);
    const n = it ? str(it.name).slice(0, 100) : '';
    return n ? { n, o: str(it.option).slice(0, 100) } : null;
}
/**
 * 이 상품을 q 개 더 내보내도 되나 → { k: 'ok'|'no'|'unknown', why }. chk = parseCheck 결과, day = 나간 날짜
 * used = 파일을 올린 뒤 저장된 직원출고 수량(파일 재고에 아직 안 빠진 것) · past = 지난 날짜로 넣는 기록(이미 나갔고 그날 재고는 모른다 — 막지 않고 확인만)
 */
export function judge(chk, c, q, day, { used = 0, past = false, failed = false } = {}) {
    const r = chk && Object.prototype.hasOwnProperty.call(chk.codes, c) ? chk.codes[c] : null;
    if (!Array.isArray(r)) return { k: 'unknown', why: chk ? '로케이션 파일에 없는 상품' : failed ? '판단 자료를 읽지 못함' : '판단 자료가 없음' };
    const [stock, ord, s] = r, no = [], dim = [];
    const left = stock === null ? null : stock - (ord || 0) - used;
    if (stock !== null && ord !== null && stock < ord) no.push(`재고 ${stock}개가 접수 ${ord}개보다 적음`);
    else if (left !== null && left < q) no.push(`${Math.max(0, left)}개까지 가능(재고 ${stock}${ord ? ` · 접수 ${ord}` : ''}${used ? ` · 파일 올린 뒤 직원출고 ${used}` : ''})`);
    if (stock === null || ord === null) dim.push(stock === null ? '재고를 모름' : '접수 수량을 모름');
    if (chk.hasStart) {
        const start = s ? normDay(s) : '';
        if (!start) dim.push('판매시작일이 없음');
        else if (addDays(start, WAIT_DAYS) > day) no.push(`판매 시작 ${md(start, day)}, ${md(addDays(start, WAIT_DAYS), day)}부터 가능`);
    }
    if (!no.length && !dim.length) return { k: 'ok', why: '' };
    return { k: no.length && !past ? 'no' : 'unknown', why: [...no, ...dim].join(' · ') };
}
