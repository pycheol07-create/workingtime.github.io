// === js/lib/return-defect-stats.js — 데이터 관리 '교환반품 이력'(js/ui-history-returns.js, 2026-12-11) 순수 함수 ===
// ReturnDefects 줄(js/lib/return-defect.js rowOf)을 기간 단위로 묶어 센다. 수량 0 줄(되돌린 것)은 모든 곳에서 뺀다.
//   묶기: 일자별 · 상품별(코드) · 사유별(reasonId — 이름은 가장 최근 날짜 줄) · 박스별(날짜+박스 — 박스번호는 날마다 다시 쓰임) · 분류별.
//   엑셀 '기록' 시트 = 날짜 + 하루치 엑셀과 같은 8열(exportAoa) — 지금 쓰는 불량파일에 붙여 넣을 수 있게.
// 기록한 사람(email·by)은 화면·엑셀 어디에도 내지 않는다. 거래처는 supOf 가 준 공급처 코드(AA9999 모양)만.
import { visibleRows, sortRows, clsLabel, detailText, optionCell, EXPORT_HEAD, SUP_CODE_RE, CLS } from './return-defect.js?v=f0b73f5e0f63-c5340479';

const str = (v) => (v == null ? '' : String(v));

export const RANGES = Object.freeze([7, 30, 90, 180]);
export const DEFAULT_RANGE = 30;
export const BYS = Object.freeze([['day', '일자별'], ['product', '상품별'], ['reason', '사유별'], ['box', '박스별'], ['cls', '분류별']]);
export const PERIOD_LIMIT = 3000;   // 한 번에 읽는 최대 줄 수(넘으면 안내)

/** 보일 줄 — 수량 0 뺌, 날짜 내림차순, 같은 날 안은 하루치 엑셀 순서(sortRows) */
export function periodRows(rows) {
    const byDate = new Map();
    for (const r of visibleRows(rows)) {
        if (!byDate.has(r.date)) byDate.set(r.date, []);
        byDate.get(r.date).push(r);
    }
    return [...byDate.keys()].sort((a, b) => b.localeCompare(a)).flatMap(d => sortRows(byDate.get(d)));
}

/** 요약 — 총 수량·분류별 수량·줄 수·상품 수·기록한 날 수 */
export function totalsOf(rows) {
    const v = visibleRows(rows);
    const t = { qty: 0, ddm: 0, make: 0, lines: v.length, codes: new Set(v.map(r => r.code)).size, days: new Set(v.map(r => r.date)).size };
    for (const r of v) { t.qty += r.qty; if (r.cls === 'ddm') t.ddm += r.qty; else if (r.cls === 'make') t.make += r.qty; }
    return t;
}

const keyOf = (r, by) => by === 'day' ? r.date : by === 'product' ? r.code : by === 'reason' ? r.reasonId
    : by === 'box' ? `${r.date}|${r.box}` : by === 'cls' ? r.cls : '';

/** 묶기 → [{key, label, sub, lines, qty, ddm, make, codes}] (일자·박스는 최근 날짜 먼저, 나머지는 수량 많은 순) */
export function groupRows(rows, by) {
    const m = new Map();
    for (const r of visibleRows(rows)) {
        const k = keyOf(r, by);
        let g = m.get(k);
        if (!g) { g = { key: k, label: '', sub: '', lines: 0, qty: 0, ddm: 0, make: 0, _codes: new Set(), _at: '' }; m.set(k, g); }
        g.lines += 1; g.qty += r.qty;
        if (r.cls === 'ddm') g.ddm += r.qty; else if (r.cls === 'make') g.make += r.qty;
        g._codes.add(r.code);
        // 이름은 가장 최근 날짜 줄 것(사유 이름을 관리자가 바꿨을 수 있음)
        if (r.date >= g._at) {
            g._at = r.date;
            if (by === 'day') g.label = r.date;
            else if (by === 'product') { g.label = r.name || r.code; g.sub = [r.option, r.code].filter(Boolean).join(' · '); }
            else if (by === 'reason') g.label = r.reasonLabel || r.reasonId;
            else if (by === 'box') { g.label = r.box; g.sub = r.date; }
            else if (by === 'cls') g.label = clsLabel(r.cls) || r.cls;
        }
    }
    const out = [...m.values()].map(({ _codes, _at, ...g }) => ({ ...g, codes: _codes.size }));
    if (by === 'day') return out.sort((a, b) => b.key.localeCompare(a.key));
    if (by === 'box') return out.sort((a, b) => b.sub.localeCompare(a.sub) || a.label.localeCompare(b.label, 'ko', { numeric: true }));
    if (by === 'cls') { const ci = (id) => { const i = CLS.findIndex(c => c.id === id); return i < 0 ? 9 : i; }; return out.sort((a, b) => ci(a.key) - ci(b.key)); }
    return out.sort((a, b) => b.qty - a.qty || a.label.localeCompare(b.label, 'ko'));
}

/** 검색 — 상품코드·상품명·옵션·박스·사유·메모(대소문자·공백 무시). 빈 검색어는 전부 */
export function matchSearch(r, q) {
    const t = str(q).toLowerCase().replace(/\s+/g, '');
    if (!t) return true;
    return [r.code, r.name, r.option, r.box, r.reasonLabel, r.memo].some(v => str(v).toLowerCase().replace(/\s+/g, '').includes(t));
}

/** 엑셀 '기록' 시트 — ['날짜', ...EXPORT_HEAD]. supOf(code) → 공급처 코드(아니면 null — 거래처 빈칸). AA9999 모양만 넣는다 */
export function periodAoa(rows, supOf = null) {
    const out = [['날짜', ...EXPORT_HEAD]];
    for (const r of periodRows(rows)) {
        let sup = '';
        if (typeof supOf === 'function') { const s = str(supOf(r.code)).trim(); if (SUP_CODE_RE.test(s)) sup = s; }
        out.push([r.date, clsLabel(r.cls), sup, r.name, optionCell(r.option), r.code, r.qty, r.box, detailText(r)]);
    }
    return out;
}

/** 묶음 시트 표 */
export function groupAoa(groups, by) {
    const name = (BYS.find(b => b[0] === by) || [, '구분'])[1].replace('별', '');
    const head = by === 'box' ? ['날짜', '박스번호'] : by === 'product' ? ['상품명', '옵션·상품코드'] : [name];
    const out = [[...head, '줄 수', '수량', '동대문', '제작(폐기)', '상품 수']];
    for (const g of groups) {
        const lead = by === 'box' ? [g.sub, g.label] : by === 'product' ? [g.label, g.sub] : [g.label];
        out.push([...lead, g.lines, g.qty, g.ddm, g.make, g.codes]);
    }
    return out;
}

export const periodFileName = (from, to) => `교환반품이력_${str(from)}_${str(to)}.xlsx`;

/** 기간 날짜 — 끝(YYYY-MM-DD)에서 days 일 전까지(끝 포함) */
export function fromOfRange(to, days) {
    const [y, m, d] = str(to).split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    t.setUTCDate(t.getUTCDate() - (Number(days) - 1));
    return t.toISOString().slice(0, 10);
}
