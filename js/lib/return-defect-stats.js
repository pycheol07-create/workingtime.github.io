// === js/lib/return-defect-stats.js — 데이터 관리 '교환반품 이력'(js/ui-history-returns.js, 2026-12-11) 순수 함수 ===
// ReturnDefects 줄(js/lib/return-defect.js rowOf)을 기간 단위로 묶어 센다. 수량 0 줄(되돌린 것)은 모든 곳에서 뺀다.
//   묶기: 일자별 · 상품별(코드) · 사유별(reasonId — 이름은 가장 최근 날짜 줄) · 박스별(날짜+박스 — 박스번호는 날마다 다시 쓰임) · 분류별
//         · 수선별(2026-12-11 — 수선가능·수선불가, 옛 줄은 '미기록').
//   엑셀 '기록' 시트 = 날짜 + 하루치 엑셀과 같은 9열(exportAoa — 앞 8열은 지금 불량파일, 끝 '수선') — 지금 쓰는 불량파일에 붙여 넣을 수 있게.
// 기록한 사람(email·by)은 화면·엑셀 어디에도 내지 않는다. 거래처는 supOf 가 준 공급처 코드(AA9999 모양)만.
// 송장번호·보내는분(2026-12-21 입고·불량 합치기): 입고 건 연결 줄(p)이면 화면이 건 문서에서 읽어 줄에 wb·sender 를 붙인다
//   (옛 줄 = 빈칸, 건 문서가 없음(90일 만료·삭제) = '-'). 계산은 여기, 읽기는 js/ui-history-returns.js.
import { visibleRows, sortRows, clsLabel, detailText, optionCell, EXPORT_HEAD, SUP_CODE_RE, CLS, REPAIR, repairLabel, FIX, fixLabelOf } from './return-defect.js?v=ff3355ae6eed-bbbeca0d';
import { fmtWaybill } from './return-intake.js?v=13ab2c496783-c61b094a';

const str = (v) => (v == null ? '' : String(v));
/** 줄의 송장번호 칸 — 숫자 12자리면 '0000-0000-0000', '-'(건 문서 없음)·빈칸은 그대로 */
export const wbCell = (r) => { const w = str(r && r.wb); return w && w !== '-' ? fmtWaybill(w) : w; };

export const RANGES = Object.freeze([7, 30, 90, 180]);
export const DEFAULT_RANGE = 30;
export const BYS = Object.freeze([['day', '일자별'], ['product', '상품별'], ['reason', '사유별'], ['box', '박스별'], ['cls', '분류별'], ['repair', '수선별']]);
export const REPAIR_NONE = '미기록';   // 수선 여부가 없는 옛 줄(2단계 전 기록)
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

// 수선 진행(2026-12-14) — 수선가능 줄만 '수선 전'·'수선중'·'수선완료', 그 밖은 빈칸
export const fixLabel = (r) => (r && r.repair === 'ok' ? fixLabelOf(r.fix || 'todo') : '');
const FIX_SUM = { todo: 'ftodo', doing: 'fdoing', done: 'fdone' };

// 줄 하나를 묶음 합계에 더한다 — 분류별(ddm·make) · 수선별(rok·rno) · 수선 진행(ftodo·fdoing·fdone, 수선가능 줄만) 수량
function addQty(t, r) {
    t.qty += r.qty;
    if (r.cls === 'ddm') t.ddm += r.qty; else if (r.cls === 'make') t.make += r.qty;
    if (r.repair === 'ok') { t.rok += r.qty; t[FIX_SUM[r.fix] || 'ftodo'] += r.qty; } else if (r.repair === 'no') t.rno += r.qty;
}

/** 요약 — 총 수량·분류별 수량·수선가능/불가 수량·줄 수·상품 수·기록한 날 수 */
export function totalsOf(rows) {
    const v = visibleRows(rows);
    const t = { qty: 0, ddm: 0, make: 0, rok: 0, rno: 0, ftodo: 0, fdoing: 0, fdone: 0, lines: v.length, codes: new Set(v.map(r => r.code)).size, days: new Set(v.map(r => r.date)).size };
    for (const r of v) addQty(t, r);
    return t;
}

const keyOf = (r, by) => by === 'day' ? r.date : by === 'product' ? r.code : by === 'reason' ? r.reasonId
    : by === 'box' ? `${r.date}|${r.box}` : by === 'cls' ? r.cls : by === 'repair' ? (r.repair || '') : '';

/** 묶기 → [{key, label, sub, lines, qty, ddm, make, rok, rno, codes}] (일자·박스는 최근 날짜 먼저, 분류·수선은 정한 순서, 나머지는 수량 많은 순) */
export function groupRows(rows, by) {
    const m = new Map();
    for (const r of visibleRows(rows)) {
        const k = keyOf(r, by);
        let g = m.get(k);
        if (!g) { g = { key: k, label: '', sub: '', lines: 0, qty: 0, ddm: 0, make: 0, rok: 0, rno: 0, ftodo: 0, fdoing: 0, fdone: 0, _codes: new Set(), _at: '' }; m.set(k, g); }
        g.lines += 1;
        addQty(g, r);
        g._codes.add(r.code);
        // 이름은 가장 최근 날짜 줄 것(사유 이름을 관리자가 바꿨을 수 있음)
        if (r.date >= g._at) {
            g._at = r.date;
            if (by === 'day') g.label = r.date;
            else if (by === 'product') { g.label = r.name || r.code; g.sub = [r.option, r.code].filter(Boolean).join(' · '); }
            else if (by === 'reason') g.label = r.reasonLabel || r.reasonId;
            else if (by === 'box') { g.label = r.box; g.sub = r.date; }
            else if (by === 'cls') g.label = clsLabel(r.cls) || r.cls;
            else if (by === 'repair') g.label = repairLabel(r.repair) || REPAIR_NONE;
        }
    }
    const out = [...m.values()].map(({ _codes, _at, ...g }) => ({ ...g, codes: _codes.size }));
    if (by === 'day') return out.sort((a, b) => b.key.localeCompare(a.key));
    if (by === 'box') return out.sort((a, b) => b.sub.localeCompare(a.sub) || a.label.localeCompare(b.label, 'ko', { numeric: true }));
    if (by === 'cls') { const ci = (id) => { const i = CLS.findIndex(c => c.id === id); return i < 0 ? 9 : i; }; return out.sort((a, b) => ci(a.key) - ci(b.key)); }
    if (by === 'repair') { const ri = (id) => { const i = REPAIR.findIndex(c => c.id === id); return i < 0 ? 9 : i; }; return out.sort((a, b) => ri(a.key) - ri(b.key)); }
    return out.sort((a, b) => b.qty - a.qty || a.label.localeCompare(b.label, 'ko'));
}

/** 검색 — 상품코드·상품명·옵션·박스·사유·메모·수선(대소문자·공백 무시). 빈 검색어는 전부 */
export function matchSearch(r, q) {
    const t = str(q).toLowerCase().replace(/\s+/g, '');
    if (!t) return true;
    if ([r.code, r.name, r.option, r.box, r.reasonLabel, r.memo, repairLabel(r.repair), fixLabel(r), r.sender].some(v => str(v).toLowerCase().replace(/\s+/g, '').includes(t))) return true;
    // 송장번호 — 하이픈·공백 없이 숫자로도, 0000-0000 처럼 하이픈을 넣어도
    const d = t.replace(/-/g, '');
    return /^\d{3,}$/.test(d) && /^\d{12}$/.test(str(r.wb)) && str(r.wb).includes(d);
}

/** 엑셀 '기록' 시트 — ['날짜', ...EXPORT_HEAD, '수선 진행', '송장번호', '보내는분']. supOf(code) → 공급처 코드(아니면 null — 거래처 빈칸). AA9999 모양만 넣는다 */
export function periodAoa(rows, supOf = null) {
    // 끝 '수선 진행'·'송장번호'·'보내는분'은 이력 엑셀만(앞 날짜 + 9열은 지금 불량파일 그대로 — 2026-12-21 송장 두 열은 맨 끝에)
    const out = [['날짜', ...EXPORT_HEAD, '수선 진행', '송장번호', '보내는분']];
    for (const r of periodRows(rows)) {
        let sup = '';
        if (typeof supOf === 'function') { const s = str(supOf(r.code)).trim(); if (SUP_CODE_RE.test(s)) sup = s; }
        out.push([r.date, clsLabel(r.cls), sup, r.name, optionCell(r.option), r.code, r.qty, r.box, detailText(r), repairLabel(r.repair), fixLabel(r), wbCell(r), str(r.sender)]);
    }
    return out;
}

/** 묶음 시트 표 */
export function groupAoa(groups, by) {
    const name = (BYS.find(b => b[0] === by) || [, '구분'])[1].replace('별', '');
    const head = by === 'box' ? ['날짜', '박스번호'] : by === 'product' ? ['상품명', '옵션·상품코드'] : [name];
    const out = [[...head, '줄 수', '수량', '동대문', '제작(폐기)', '수선가능', '수선불가', ...FIX.map(f => f.label), '상품 수']];
    for (const g of groups) {
        const lead = by === 'box' ? [g.sub, g.label] : by === 'product' ? [g.label, g.sub] : [g.label];
        out.push([...lead, g.lines, g.qty, g.ddm, g.make, g.rok, g.rno, g.ftodo, g.fdoing, g.fdone, g.codes]);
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

// ───────── 상세 목록 머리글 필터·정렬(2026-12-14 사용자 요청) ─────────
// 머리글 필터(엑셀 방식, 12/14 사용자 — 머리글 ▼ 를 누르면 값 체크 목록) — filters[k] = 없음(전체) | 문자열 배열(그 값만, 빈칸은 '').
//   js/table-filter.js matchesFilter 와 같은 뜻(그 파일은 화면용이라 여기서는 같은 규칙을 따로 둔다). 머리글 글자를 누르면 오름 → 내림 → 처음 순서.
export const LIST_COLS = Object.freeze([
    { k: 'date', label: '날짜' },
    { k: 'cls', label: '분류' },
    { k: 'name', label: '상품명' },
    { k: 'option', label: '옵션' },
    { k: 'code', label: '상품코드' },
    { k: 'qty', label: '수량', num: true },
    { k: 'box', label: '박스번호' },
    { k: 'detail', label: '상세 사유' },
    { k: 'repair', label: '수선' },
    { k: 'fix', label: '수선 진행' },
    { k: 'wb', label: '송장번호' },      // 2026-12-21 — 입고 건 연결 줄만(옛 줄 빈칸, 건 문서 없음 '-')
    { k: 'sender', label: '보내는분' },
].map(Object.freeze));
const COL_KEYS = new Set(LIST_COLS.map(c => c.k));
/** 줄의 그 열 값(화면에 보이는 글자, 수량은 숫자) */
export function cellOf(r, k) {
    switch (k) {
        case 'date': return str(r.date);
        case 'cls': return clsLabel(r.cls) || str(r.cls);
        case 'name': return str(r.name);
        case 'option': return optionCell(r.option);
        case 'code': return str(r.code);
        case 'qty': return Number(r.qty) || 0;
        case 'box': return str(r.box);
        case 'detail': return detailText(r);
        case 'repair': return repairLabel(r.repair);
        case 'fix': return fixLabel(r);
        case 'wb': return wbCell(r);
        case 'sender': return str(r.sender);
        default: return '';
    }
}
const passes = (r, filters, skip) => LIST_COLS.every(c => {
    if (c.k === skip) return true;
    const f = filters && filters[c.k];
    return !Array.isArray(f) || f.map(String).includes(String(cellOf(r, c.k)));
});
const FIX_ORDER = (v) => { const i = FIX.findIndex(f => f.label === v); return i < 0 ? 9 : i; };
const cmpOf = (k) => (k === 'qty' ? (a, b) => a - b : k === 'fix' ? (a, b) => FIX_ORDER(a) - FIX_ORDER(b)
    : (a, b) => str(a).localeCompare(str(b), 'ko', { numeric: true }));
/** 필터 창 값 목록 — 다른 열 필터를 통과한 줄에 있는 값(엑셀과 같음), 날짜는 최근 먼저, 빈칸('')은 맨 끝 */
export function pickValues(rows, k, filters = {}) {
    if (!COL_KEYS.has(k)) return [];
    const vals = [...new Set(visibleRows(rows).filter(r => passes(r, filters, k)).map(r => cellOf(r, k)))];
    const blank = vals.some(v => str(v) === '');
    const out = vals.filter(v => str(v) !== '').sort(k === 'date' ? (a, b) => str(b).localeCompare(str(a)) : cmpOf(k)).map(String);
    return blank ? [...out, ''] : out;
}
/** 이 열에 필터가 걸려 있나(배열이면 걸림 — 빈 배열 = 아무것도 안 보임) */
export const filterOnCol = (filters, k) => Array.isArray(filters && filters[k]);
/** 상세 목록 줄 — periodRows 차례에서 열 필터를 모두 맞는 줄만, sort = {k, dir: 1 | -1} 이면 그 열로(같은 값은 처음 차례 그대로) */
export function tableRows(rows, { filters = {}, sort = null } = {}) {
    let list = periodRows(rows).filter(r => passes(r, filters, null));
    if (sort && COL_KEYS.has(sort.k) && (sort.dir === 1 || sort.dir === -1)) {
        const cmp = cmpOf(sort.k);
        list = list.map((r, i) => [r, i]).sort((a, b) => {
            const x = cellOf(a[0], sort.k), y = cellOf(b[0], sort.k);
            const ea = str(x) === '', eb = str(y) === '';
            if (ea !== eb) return ea ? 1 : -1;   // 빈칸은 늘 맨 뒤
            return (cmp(x, y) * sort.dir) || (a[1] - b[1]);
        }).map(x => x[0]);
    }
    return list;
}
/** 머리글 누름 — 같은 열이면 오름 → 내림 → 없음, 다른 열이면 오름 */
export const nextSort = (sort, k) => (!sort || sort.k !== k ? { k, dir: 1 } : sort.dir === 1 ? { k, dir: -1 } : null);
/** 묶음표 정렬 — 칸 이름(label·lines·qty·ddm·make·rok·rno·ftodo·fdoing·fdone·codes) */
export const GROUP_SORT_KEYS = Object.freeze(['label', 'lines', 'qty', 'ddm', 'make', 'rok', 'rno', 'ftodo', 'fdoing', 'fdone', 'codes']);
export function sortGroups(groups, sort, by) {
    if (!sort || !GROUP_SORT_KEYS.includes(sort.k) || (sort.dir !== 1 && sort.dir !== -1)) return groups;
    const k = sort.k;
    // 첫 칸 — 박스별은 sub(날짜) 다음 박스, 그 밖(상품별 = 상품명 다음 옵션·코드)은 label 먼저(12/14 리뷰)
    const val = (g) => (k === 'label' ? (by === 'box' ? `${str(g.sub)} ${str(g.label)}` : `${str(g.label)} ${str(g.sub)}`) : Number(g[k]) || 0);
    const cmp = k === 'label' ? (a, b) => a.localeCompare(b, 'ko', { numeric: true }) : (a, b) => a - b;
    return groups.map((g, i) => [g, i]).sort((a, b) => (cmp(val(a[0]), val(b[0])) * sort.dir) || (a[1] - b[1])).map(x => x[0]);
}
