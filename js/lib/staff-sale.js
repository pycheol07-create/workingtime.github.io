// === js/lib/staff-sale.js ===
// 직원출고(직원이 자사 상품을 삼) — 금액 계산·줄·구매자 묶기·문서 모양·엑셀 표. 2026-12-24
//
// 화면 staff-sale.html(js/staff-sale.js). 저장소 최상위 StaffSales/{자동 id} — 한 문서 = 한 사람이 한 날 산 것.
//   문서 16칸(DOC_KEYS) — firestore.rules ssShapeOk 와 같은 목록(tests/staff-sale.test.js 가 맞춰 본다).
//   items 줄 = { c 상품코드, n 상품명, o 옵션, q 수량(늘 1 이상), u 단가(원가 + 부가세 10%), m 단가를 사람이 넣음 [, r: true 돌려받은 상품] }
//   종류(판매·반품·교환)는 칸을 두지 않고 줄의 r 로 안다(kindOf). qty·total 은 돌려받은 줄을 뺀 값이라 반품·교환은 0 이나 음수일 수 있다 — 그런 문서만 v 2(2026-12-28).
//   ⚠️ 단가로 원가를 거꾸로 알 수 있다 — 원가 칸은 만들지 않고, 콘솔·기기 저장에 금액·이름을 남기지 않는다. 읽기는 권한 dash.staffSale 또는 data.staffSale 만(규칙 staffSaleRead).
//   단가는 저장할 때 값으로 굳는다(원가가 나중에 바뀌어도 그대로).
//   구매자 = 이름 + 부서. 같은 이름이라도 부서가 다르면 다른 사람으로 묶는다(동명이인).
//
// 순수 모듈(DOM/Firebase 의존 없음). 브라우저와 node --test 가 함께 쓴다.

import { scanCode, dropFinalN } from './hangul-keys.js?v=a55695793692-11a77aee';
import { makeColTable, textCmp } from './col-table.js?v=9c0887492aed-b281858d';

export const COL = 'StaffSales';
export const FEATURE = 'dash.staffSale';
export const VIEW_FEATURE = 'data.staffSale';   // 데이터 관리 '직원출고 이력' 보기만(js/ui-history-staff-sale.js)
export const DEPTS = Object.freeze(['물류팀', '지피엠팀', '웹디팀', '촬영팀', '경지팀']);   // 부서 고르기 단추(2026-12-24 사용자 지정). 다른 부서는 직접 적는다
export const LINES_MAX = 50;
export const QTY_MAX = 999;
export const UNIT_MAX = 9999999;
export const NAME_MAX = 40;
export const DOC_KEYS = Object.freeze(['v', 'date', 'name', 'dept', 'items', 'nItems', 'qty', 'total', 'ezDone', 'deleted',
    'rev', 'createdAt', 'createdEmail', 'at', 'email', 'by']);

/** 종류 — mode 는 화면의 단추, label 은 이력·엑셀 */
export const KINDS = Object.freeze([{ k: 'sale', label: '판매' }, { k: 'return', label: '반품' }, { k: 'exchange', label: '교환' }]);
/** 줄들 → 종류. 전부 돌려받음 = 반품, 섞임 = 교환 */
export function kindOf(items) {
    const n = (items || []).length, r = (items || []).filter(l => l.r).length;
    return !r ? 'sale' : r === n ? 'return' : 'exchange';
}
const signOf = (l) => (l.r ? -1 : 1);
/** 같은 줄인가 — 교환은 같은 상품을 돌려받고 새로 줄 수 있어 상품코드만으로는 모른다 */
export const sameLine = (l, c, r) => l.c === c && !!l.r === !!r;

const str = (v) => String(v == null ? '' : v);
/** 앞뒤·겹친 공백과 제어문자를 정리한 글자 */
export const clean = (v) => str(v).replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
/** 글자 끝에 붙은 바코드·상품코드를 떼어 낸다 → { head, code } | null. '영업팀S123456'(부서를 치고 바로 찍음)·한글 자판 'ㄴ123456'(→ S123456) 도 */
export function splitCode(v) {
    const t = clean(v), m = /[A-Za-zㄱ-ㅎㅏ-ㅣ]{0,4}\d{4,}[A-Za-z0-9-]*$/.exec(t);
    if (!m) return null;
    const head = t.slice(0, m.index).trim(), cut = /^\d{4,8}$/.test(m[0]) && /[가-힣]$/.test(t.slice(0, m.index)) ? dropFinalN(head) : '';
    return cut ? { head: cut, code: 'S' + m[0] } : { head, code: scanCode(m[0]) };   // '김난123456' = 김나 + S123456
}
export const looksCode = (v) => !!splitCode(v);
/** 수량·단가 칸에 찍힌 상품코드를 떼어 낸다 → { head 앞에 친 숫자, code } | null. '5S100001' = 수량 5 를 치고 바로 찍음.
 *  숫자만 있는 바코드는 앞에 친 숫자와 나눌 수 없어 떼지 않는다(숫자 칸 한도를 넘어 틀린 값으로 남고 저장이 막힌다) */
export function codeInNumber(v) {
    const t = clean(v), m = /[A-Za-zㄱ-ㅎㅏ-ㅣ]{1,4}\d{4,}[A-Za-z0-9-]*$/.exec(t);
    return m ? { head: t.slice(0, m.index).trim(), code: scanCode(m[0]) } : null;
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** 달력에 있는 날짜인가 */
export function isDate(s) {
    if (!DATE_RE.test(str(s))) return false;
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export const won = (n) => (Number.isFinite(n) ? Math.trunc(n).toLocaleString('ko-KR') : '');

/** 원가 → 단가(원가 + 부가세 10%, 원 단위 반올림). 원가가 없으면 null. 소수 오차가 없게 정수로만 셈한다 */
export function unitOf(cost) {
    if (!Number.isInteger(cost) || cost <= 0) return null;
    const u = Math.floor((cost * 11 + 5) / 10);
    return u <= UNIT_MAX ? u : null;
}

/** 단가 → 그때의 원가(unitOf 의 역 — 단가마다 원가는 하나뿐이다). 원가로 나올 수 없는 단가면 null */
export function costFromUnit(u) {
    if (!Number.isInteger(u) || u <= 0) return null;
    const c = Math.round(u * 10 / 11);
    return [c, c - 1, c + 1].find(x => unitOf(x) === u) || null;
}

/** 칸에 친 숫자 → 정수. 쉼표만 받고 다른 글자가 섞이면 null(스캐너로 찍힌 S123456 이 123456 원이 되지 않게) */
export function numIn(text, max) {
    const t = clean(text).replace(/,/g, '');
    if (!/^\d{1,9}$/.test(t)) return null;
    const n = Number(t);
    return n >= 1 && n <= max ? n : null;
}

/** 상품 넣기 — 같은 줄(코드 + 돌려받음)이면 수량을 더한다(add = 찍은 횟수). @returns {{ lines, i, why: ''|'full'|'max' }} */
export function addLine(lines, item, add = 1) {
    const arr = Array.isArray(lines) ? lines : [];
    const i = arr.findIndex(l => sameLine(l, item.c, item.r));
    if (i >= 0) {
        if (arr[i].q + add > QTY_MAX) return { lines: arr, i, why: 'max' };
        return { lines: arr.map((l, k) => (k === i ? { ...l, q: l.q + add } : l)), i, why: '' };
    }
    if (add > QTY_MAX) return { lines: arr, i, why: 'max' };
    if (arr.length >= LINES_MAX) return { lines: arr, i: -1, why: 'full' };
    const u = unitOf(item.cost);
    return { lines: [...arr, { c: item.c, n: clean(item.n).slice(0, 200), o: clean(item.o).slice(0, 200), q: add, u, m: false, ...(item.r ? { r: true } : {}) }], i: arr.length, why: '' };
}

/** 단가가 빈 줄만 원가로 채운다(원가를 늦게 읽었을 때). costOf(코드) → 원가|null */
export const fillUnits = (lines, costOf) => (lines || []).map(l => (l.u == null ? { ...l, u: unitOf(costOf(l.c)), m: false } : l));

/** 수량·단가 칸에 숫자가 아닌 글자가 남아 있나(l.bad = { q|u: 친 글자 }) — 저장을 막는다. 옛 값으로 되돌리면 고친 줄 알고 저장하게 된다 */
export const isBad = (l, k) => !!l.bad && (k ? l.bad[k] != null : l.bad.q != null || l.bad.u != null);
/** 금액 — 돌려받은 줄은 마이너스 */
export const lineAmount = (l) => (l && l.u != null ? l.u * l.q * signOf(l) : 0);
export const lineQty = (l) => l.q * signOf(l);
export function totals(lines) {
    const arr = Array.isArray(lines) ? lines : [];
    return { n: arr.length, qty: arr.reduce((s, l) => s + lineQty(l), 0), total: arr.reduce((s, l) => s + lineAmount(l), 0), noPrice: arr.filter(l => l.u == null).length };
}

/** 이 사람이 지난 기록에서 그 상품을 산 것 → { u, m 가장 최근에 산 단가, left 산 수량 − 돌려준 수량 } | null(산 기록 없음). skip = 고치는 중인 기록 id */
export function pastBuy(rows, name, dept, c, skip = '') {
    const key = buyerKey(name, dept);
    let hit = null, left = 0;
    sortRows(rows).filter(r => r.id !== skip && !r.deleted && buyerKey(r.name, r.dept) === key).forEach(r => r.items.forEach(l => {
        if (l.c !== c) return;
        left += lineQty(l);
        if (!hit && !l.r) hit = l;
    }));
    return hit ? { u: hit.u, m: hit.m, left } : null;
}
/** 저절로 넣은 단가 — 돌려받은 상품은 살 때 단가(past), 기록이 없으면 지금 원가로 */
export const autoUnit = (l, past, cost) => (l.r && past ? { u: past.u, m: past.m } : { u: unitOf(cost), m: false });

/** 저장 전 검사 → { field, msg } | null. form = { date, name, dept, items[, mode] } · today = 'YYYY-MM-DD' */
export function checkSale(form, today) {
    const f = form || {};
    if (!isDate(f.date)) return { field: 'date', msg: '날짜를 확인해 주세요.' };
    if (today && f.date > today) return { field: 'date', msg: '날짜가 오늘보다 뒤입니다.' };
    for (const [k, label] of [['name', '구매자 이름'], ['dept', '부서']]) {
        const t = clean(f[k]);
        if (!t) return { field: k, msg: `${label}을 넣어 주세요.`.replace('부서을', '부서를') };
        if (t.length > NAME_MAX) return { field: k, msg: `${label}이 너무 깁니다(${NAME_MAX}자까지).`.replace('부서이', '부서가') };
        if (looksCode(t)) return { field: k, msg: `${label} 칸에 상품코드가 들어 있습니다. 지우고 다시 넣어 주세요.` };
    }
    const items = Array.isArray(f.items) ? f.items : [];
    if (!items.length) return { field: 'find', msg: '상품을 한 개 이상 넣어 주세요.' };
    if (f.mode === 'exchange' && kindOf(items) !== 'exchange') return { field: 'find', msg: items.some(l => l.r) ? '새로 가져가는 상품도 찍어 주세요. 돌려받기만 하면 [반품]입니다.' : '돌려받는 상품도 찍어 주세요. 새로 사기만 하면 [판매]입니다.' };
    if (items.length > LINES_MAX) return { field: 'find', msg: `상품은 한 번에 ${LINES_MAX}가지까지 넣을 수 있습니다.` };
    for (let i = 0; i < items.length; i++) {
        const l = items[i];
        if (isBad(l)) return { field: 'items', i, msg: `${i + 1}번째 상품의 ${isBad(l, 'q') ? '수량' : '단가'}을 숫자로 고쳐 주세요.`.replace('단가을', '단가를') };
        if (!Number.isInteger(l.q) || l.q < 1 || l.q > QTY_MAX) return { field: 'items', i, msg: `${i + 1}번째 상품의 수량을 확인해 주세요.` };
        if (!Number.isInteger(l.u) || l.u < 1 || l.u > UNIT_MAX) return { field: 'items', i, msg: `${i + 1}번째 상품의 단가를 넣어 주세요.` };
    }
    return null;
}

/** 저장할 내용 칸(시각·작성자는 화면이 더한다) */
export function bodyOf(form) {
    const items = form.items.map(l => ({ c: str(l.c), n: str(l.n), o: str(l.o), q: l.q, u: l.u, m: !!l.m, ...(l.r ? { r: true } : {}) }));
    const t = totals(items);
    return { v: kindOf(items) === 'sale' ? 1 : 2, date: form.date, name: clean(form.name), dept: clean(form.dept), items, nItems: t.n, qty: t.qty, total: t.total, ezDone: !!form.ezDone };
}
/** 두 내용이 같은가 — 저장이 늦게 끝난 뒤 다시 눌렀을 때 이미 들어간 것인지 본다 */
export const sameBody = (a, b) => JSON.stringify(bodyKey(a)) === JSON.stringify(bodyKey(b));
const bodyKey = (d) => [d.date, d.name, d.dept, !!d.ezDone, (d.items || []).map(l => [l.c, l.n, l.o, l.q, l.u, !!l.m, !!l.r])];

const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : Number(t) || 0);
/** 문서 → 화면 줄. 모양이 틀리면 null. 합계는 줄에서 다시 센다(저장된 합계를 믿지 않음) */
export function rowOf(id, d) {
    if (!d || !isDate(d.date) || !Array.isArray(d.items)) return null;
    const items = d.items.filter(l => l && Number.isInteger(l.q) && Number.isInteger(l.u))
        .map(l => ({ c: str(l.c), n: str(l.n), o: str(l.o), q: l.q, u: l.u, m: !!l.m, ...(l.r === true ? { r: true } : {}) }));
    const t = totals(items);
    return { id: str(id), date: d.date, name: clean(d.name), dept: clean(d.dept), items, kind: kindOf(items), nItems: t.n, qty: t.qty, total: t.total,
        ezDone: !!d.ezDone, deleted: !!d.deleted, rev: Number(d.rev) || 0, at: ms(d.at), by: str(d.by) };
}
/** 최근 것부터 */
export const sortRows = (rows) => [...(rows || [])].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.at - a.at));

export const buyerKey = (name, dept) => JSON.stringify([clean(name), clean(dept)]);

/** 구매자 고르기 목록 — 지난 기록의 이름+부서, 최근 것 먼저(앱 인원 명단은 2026-12-28 사용자 요청으로 뺐다) */
export function peopleOf(rows) {
    const out = new Map();
    sortRows(rows).forEach(r => { const k = buyerKey(r.name, r.dept); if (r.name && !out.has(k)) out.set(k, { name: r.name, dept: r.dept }); });
    return [...out.values()];
}
/** 최근 구매자 — 칸 아래에 늘 보이는 단추 */
export const recentBuyers = (people, max = 12) => (people || []).slice(0, max);
/** 친 글자로 거르기 — 이름이 그 글자로 시작하는 사람 먼저 */
export function findPeople(people, q, max = 8) {
    const t = clean(q).toLowerCase();
    const hit = (people || []).filter(p => !t || p.name.toLowerCase().includes(t) || p.dept.toLowerCase().includes(t));
    return hit.map((p, i) => ({ p, i, s: p.name.toLowerCase().startsWith(t) ? 0 : 1 })).sort((a, b) => a.s - b.s || a.i - b.i).slice(0, max).map(x => x.p);
}
/** 같은 이름이 지난 기록에 다른 부서로만 있나 → 그 부서들(없으면 []) — 부서를 잘못 적었는지 저장 전에 한 번 묻는다 */
export function otherDepts(people, name, dept) {
    const past = (people || []).filter(p => p.name === clean(name));
    return past.some(p => p.dept === clean(dept)) ? [] : past.map(p => p.dept);
}

const addUp = (rows, keyOf, headOf) => {
    const m = new Map();
    (rows || []).forEach(r => {
        const k = keyOf(r);
        const g = m.get(k) || { ...headOf(r), n: 0, qty: 0, total: 0 };
        g.n++; g.qty += r.qty; g.total += r.total;
        m.set(k, g);
    });
    return [...m.values()];
};
/** 구매자별 합계 — 이름+부서로 묶고 금액 큰 순 */
export const byBuyer = (rows) => addUp(rows, r => buyerKey(r.name, r.dept), r => ({ name: r.name, dept: r.dept }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ko'));
/** 부서별 합계 — 금액 큰 순 */
export const byDept = (rows) => addUp(rows, r => r.dept, r => ({ dept: r.dept })).sort((a, b) => b.total - a.total || a.dept.localeCompare(b.dept, 'ko'));
/** 월별 합계 — 최근 달 먼저 */
export const byMonth = (rows) => addUp(rows, r => r.date.slice(0, 7), r => ({ month: r.date.slice(0, 7) }))
    .sort((a, b) => (a.month < b.month ? 1 : -1));

/** 구매자-월별(엑셀, 2026-12-28 사용자 요청) — 구매자는 구매자별 시트와 같은 순서로 모으고, 그 안에서 최근 달 먼저 */
export function byBuyerMonth(rows) {
    const order = new Map(byBuyer(rows).map((g, i) => [buyerKey(g.name, g.dept), i]));
    const at = (g) => order.get(buyerKey(g.name, g.dept));
    return addUp(rows, r => `${buyerKey(r.name, r.dept)}\n${r.date.slice(0, 7)}`, r => ({ name: r.name, dept: r.dept, month: r.date.slice(0, 7) }))
        .sort((a, b) => at(a) - at(b) || (a.month < b.month ? 1 : -1));
}

/** 부서 고르기 — 정해 둔 부서 먼저, 그다음 지난 기록에만 있는 부서 */
export const deptChoices = (people) => [...new Set([...DEPTS, ...(people || []).map(p => p.dept).filter(Boolean)])];

/** 엑셀 시트 4개(내역·부서별·구매자별·구매자-월별) — 원가 열은 두지 않는다 */
export function sheetsOf(rows) {
    const asc = [...sortRows(rows)].reverse();
    return [
        { name: '내역', cols: [11, 12, 10, 12, 34, 24, 6, 10, 12, 10, 10], aoa: [
            ['날짜', '부서', '이름', '상품코드', '상품명', '옵션', '수량', '단가', '금액', '단가 구분', '종류'],
            ...asc.flatMap(r => r.items.map(l => [r.date, r.dept, r.name, l.c, l.n, l.o, lineQty(l), l.u, lineAmount(l), l.m ? '직접 입력' : '자동', kindText(r, l)]))] },
        { name: '부서별', cols: [12, 8, 8, 12], aoa: [['부서', '건수', '수량', '금액'], ...byDept(rows).map(g => [g.dept, g.n, g.qty, g.total])] },
        { name: '구매자별', cols: [12, 10, 8, 8, 12], aoa: [['부서', '이름', '건수', '수량', '금액'], ...byBuyer(rows).map(g => [g.dept, g.name, g.n, g.qty, g.total])] },
        { name: '구매자-월별', cols: [12, 10, 10, 8, 8, 12], aoa: [['부서', '이름', '월', '건수', '수량', '금액'], ...byBuyerMonth(rows).map(g => [g.dept, g.name, g.month, g.n, g.qty, g.total])] },
    ];
}

/** 이지어드민 재고 업로드용 한 장(2026-12-28 사용자 지정 머리글). 재고메모 = '부서 이름'.
 *  back = false 출고용(판매 + 교환 새 상품) · true 입고용(반품 + 교환으로 돌려받은 상품). 이지어드민은 출고·입고를 따로 올려 수량은 둘 다 양수다 */
export function ezUploadOf(rows, back = false) {
    const lines = [...sortRows(rows)].reverse().flatMap(r => r.items.filter(l => !!l.r === back).map(l => [l.c, l.q, `${r.dept} ${r.name}`]));
    return { aoa: [['상품코드', '수량', '재고메모'], ...lines], lines: lines.length };
}
export const ezFileName = (from, to, back = false) => `직원출고_이지어드민${back ? '입고' : '출고'}용_${from}_${to}.xls`;

// ───────── 데이터 관리 '직원출고 이력' ─────────
export const PERIODS = Object.freeze([{ k: 'today', label: '오늘' }, { k: 'month', label: '이번 달' }, { k: 'last', label: '지난달' }, { k: 'm3', label: '최근 3개월' }, { k: 'm12', label: '최근 12개월' }, { k: 'custom', label: '직접 고르기' }]);
export const DEFAULT_PERIOD = 'today';   // 2026-12-28 사용자 요청
/** 기간 → { from, to } | null(직접 고르기). 달 단위 — 최근 N개월 = 이번 달을 넣어 N달의 1일부터 */
export function periodOf(k, today) {
    if (k === 'today') return { from: today, to: today };
    const [y, m] = today.split('-').map(Number);
    const first = (back) => new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10);
    if (k === 'last') return { from: first(1), to: new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10) };
    const back = { month: 0, m3: 2, m12: 11 }[k];
    return back === undefined ? null : { from: first(back), to: today };
}
export const HIST_COLS = Object.freeze([{ k: 'date', label: '날짜' }, { k: 'dept', label: '부서' }, { k: 'name', label: '이름' }, { k: 'c', label: '상품코드' }, { k: 'n', label: '상품명' }, { k: 'o', label: '옵션' },
    { k: 'q', label: '수량', num: true }, { k: 'cost', label: '원가', num: true }, { k: 'u', label: '부가세 포함가', num: true }, { k: 'amt', label: '금액', num: true }, { k: 'how', label: '단가 구분' }, { k: 'kind', label: '종류' }].map(Object.freeze));
/** 기록 → 상품 줄(최근 것부터). r = 원래 기록 */
export const saleLines = (rows) => sortRows(rows).flatMap(r => r.items.map(l => ({ r, l })));
/** 줄의 종류 — 교환은 돌려받은 상품과 새 상품을 나눠 적는다 */
export const kindText = (r, l) => (r.kind === 'exchange' ? (l.r ? '교환(돌려받음)' : '교환(새 상품)') : l.r ? '반품' : '판매');
export function saleCell({ r, l }, k) {
    switch (k) {
        case 'date': case 'dept': case 'name': return r[k];
        case 'n': return l.n || '상품 DB에 없는 코드';
        case 'cost': return l.m ? '' : costFromUnit(l.u) ?? '';   // 저장할 때의 원가. 단가를 직접 넣은 줄은 원가를 모른다(빈칸)
        case 'q': return lineQty(l);
        case 'amt': return lineAmount(l);
        case 'how': return l.m ? '직접 입력' : '자동';
        case 'kind': return kindText(r, l);
        default: return l[k];
    }
}
const NUM_KEYS = new Set(HIST_COLS.filter(c => c.num).map(c => c.k));
export const { pickValues, tableRows } = makeColTable({ cols: HIST_COLS, cellOf: saleCell, cmpOf: (k) => (NUM_KEYS.has(k) ? (a, b) => a - b : textCmp) });
export function matchLine(x, q) {
    const t = clean(q).toLowerCase();
    return !t || ['name', 'dept', 'c', 'n', 'o'].some(k => str(saleCell(x, k)).toLowerCase().includes(t));
}
/** 거른 줄 → 기록(남은 줄만, 합계 다시 셈) — 카드·합계·엑셀이 화면에 보이는 것과 같게 */
export function rowsFromLines(lines) {
    const m = new Map();
    (lines || []).forEach(({ r, l }) => { if (!m.has(r)) m.set(r, []); m.get(r).push(l); });
    return [...m].map(([r, items]) => { const t = totals(items); return { ...r, items, nItems: t.n, qty: t.qty, total: t.total }; });
}
export const fileName = (from, to) => `직원출고_${from}_${to}.xlsx`;

/** [구글 시트로 보내기] 단추 옆 글자 → { busy, text, tone }. req = { at } · st = { reqAt, at, ok, warn, msg } (모두 ms), 없으면 null */
export const SHEET_WAIT_MS = 4 * 60000;      // 자동화 PC 는 1분마다 본다 — 이만큼 답이 없으면 꺼진 것으로 보고 다시 누를 수 있게
export function sheetView({ req, st, readErr, sending }, now) {
    if (readErr) return { busy: false, text: '시트 전송 상태를 읽지 못했습니다. 새로고침해 주세요.', tone: 'warn' };
    if (sending) return { busy: true, text: '요청하는 중입니다.', tone: '' };
    if (req && req.at && (!st || st.reqAt < req.at)) {
        return now - req.at < SHEET_WAIT_MS ? { busy: true, text: '1~2분 안에 시트에 들어갑니다. 이 화면을 닫아도 됩니다.', tone: '' }
            : { busy: false, text: '자동화 PC가 아직 응답하지 않습니다. PC가 켜져 있는지 확인해 주세요(켜지면 이어서 보냅니다).', tone: 'risk' };
    }
    if (!st) return { busy: false, text: '', tone: '' };
    const d = new Date(st.at + 9 * 3600000).toISOString(), when = `${d.slice(5, 7)}/${d.slice(8, 10)} ${d.slice(11, 16)}`;
    return st.ok ? { busy: false, text: `${when} 시트에 보냄 · ${st.msg}`, tone: st.warn ? 'warn' : '' } : { busy: false, text: `${when} 보내지 못함 · ${st.msg}`, tone: 'risk' };
}
