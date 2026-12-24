// === js/lib/staff-sale.js ===
// 직원출고(직원이 자사 상품을 삼) — 금액 계산·줄·구매자 묶기·문서 모양·엑셀 표. 2026-12-24
//
// 화면 staff-sale.html(js/staff-sale.js). 저장소 최상위 StaffSales/{자동 id} — 한 문서 = 한 사람이 한 날 산 것.
//   문서 16칸(DOC_KEYS) — firestore.rules ssShapeOk 와 같은 목록(tests/staff-sale.test.js 가 맞춰 본다).
//   items 줄 = { c 상품코드, n 상품명, o 옵션, q 수량, u 단가(원가 + 부가세 10%), m 단가를 사람이 넣음 }
//   ⚠️ 단가로 원가를 거꾸로 알 수 있다 — 원가 칸은 만들지 않고, 콘솔·기기 저장에 금액·이름을 남기지 않는다. 읽기는 권한 dash.staffSale 만.
//   단가는 저장할 때 값으로 굳는다(원가가 나중에 바뀌어도 그대로).
//   구매자 = 이름 + 부서. 같은 이름이라도 부서가 다르면 다른 사람으로 묶는다(동명이인).
//
// 순수 모듈(DOM/Firebase 의존 없음). 브라우저와 node --test 가 함께 쓴다.

export const COL = 'StaffSales';
export const FEATURE = 'dash.staffSale';
export const LINES_MAX = 50;
export const QTY_MAX = 999;
export const UNIT_MAX = 9999999;
export const NAME_MAX = 40;
export const APP_DEPT = '물류팀';   // 앱 인원 목록에는 부서 칸이 없다 — 처음 고를 때 제안만(고칠 수 있음)
export const DOC_KEYS = Object.freeze(['v', 'date', 'name', 'dept', 'items', 'nItems', 'qty', 'total', 'ezDone', 'deleted',
    'rev', 'createdAt', 'createdEmail', 'at', 'email', 'by']);

const str = (v) => String(v == null ? '' : v);
/** 앞뒤·겹친 공백과 제어문자를 정리한 글자 */
export const clean = (v) => str(v).replace(/[\u0000-\u001f\u007f\u200b-\u200d\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
/** 글자 끝에 붙은 바코드·상품코드를 떼어 낸다 → { head, code } | null. '영업팀S123456'(부서를 치고 바로 찍음)·한글 자판 'ㄴ123456' 도 */
export function splitCode(v) {
    const t = clean(v), m = /[A-Za-zㄱ-ㅎㅏ-ㅣ]{0,4}\d{4,}[A-Za-z0-9-]*$/.exec(t);
    return m ? { head: t.slice(0, m.index).trim(), code: m[0] } : null;
}
export const looksCode = (v) => !!splitCode(v);
/** 수량·단가 칸에 찍힌 상품코드를 떼어 낸다 → { head 앞에 친 숫자, code } | null. '5S100001' = 수량 5 를 치고 바로 찍음.
 *  숫자만 있는 바코드는 앞에 친 숫자와 나눌 수 없어 떼지 않는다(숫자 칸 한도를 넘어 틀린 값으로 남고 저장이 막힌다) */
export function codeInNumber(v) {
    const t = clean(v), m = /[A-Za-zㄱ-ㅎㅏ-ㅣ]{1,4}\d{4,}[A-Za-z0-9-]*$/.exec(t);
    return m ? { head: t.slice(0, m.index).trim(), code: m[0] } : null;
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

/** 칸에 친 숫자 → 정수. 쉼표만 받고 다른 글자가 섞이면 null(스캐너로 찍힌 S123456 이 123456 원이 되지 않게) */
export function numIn(text, max) {
    const t = clean(text).replace(/,/g, '');
    if (!/^\d{1,9}$/.test(t)) return null;
    const n = Number(t);
    return n >= 1 && n <= max ? n : null;
}

/** 상품 넣기 — 같은 코드면 수량을 더한다(add = 찍은 횟수). @returns {{ lines, i, why: ''|'full'|'max' }} */
export function addLine(lines, item, add = 1) {
    const arr = Array.isArray(lines) ? lines : [];
    const i = arr.findIndex(l => l.c === item.c);
    if (i >= 0) {
        if (arr[i].q + add > QTY_MAX) return { lines: arr, i, why: 'max' };
        return { lines: arr.map((l, k) => (k === i ? { ...l, q: l.q + add } : l)), i, why: '' };
    }
    if (add > QTY_MAX) return { lines: arr, i, why: 'max' };
    if (arr.length >= LINES_MAX) return { lines: arr, i: -1, why: 'full' };
    const u = unitOf(item.cost);
    return { lines: [...arr, { c: item.c, n: clean(item.n).slice(0, 200), o: clean(item.o).slice(0, 200), q: add, u, m: false }], i: arr.length, why: '' };
}

/** 단가가 빈 줄만 원가로 채운다(원가를 늦게 읽었을 때). costOf(코드) → 원가|null */
export const fillUnits = (lines, costOf) => (lines || []).map(l => (l.u == null ? { ...l, u: unitOf(costOf(l.c)), m: false } : l));

/** 수량·단가 칸에 숫자가 아닌 글자가 남아 있나(l.bad = { q|u: 친 글자 }) — 저장을 막는다. 옛 값으로 되돌리면 고친 줄 알고 저장하게 된다 */
export const isBad = (l, k) => !!l.bad && (k ? l.bad[k] != null : l.bad.q != null || l.bad.u != null);
export const lineAmount = (l) => (l && l.u != null ? l.u * l.q : 0);
export function totals(lines) {
    const arr = Array.isArray(lines) ? lines : [];
    return { n: arr.length, qty: arr.reduce((s, l) => s + l.q, 0), total: arr.reduce((s, l) => s + lineAmount(l), 0), noPrice: arr.filter(l => l.u == null).length };
}

/** 저장 전 검사 → { field, msg } | null. form = { date, name, dept, items } · today = 'YYYY-MM-DD' */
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
    const items = form.items.map(l => ({ c: str(l.c), n: str(l.n), o: str(l.o), q: l.q, u: l.u, m: !!l.m }));
    const t = totals(items);
    return { v: 1, date: form.date, name: clean(form.name), dept: clean(form.dept), items, nItems: t.n, qty: t.qty, total: t.total, ezDone: !!form.ezDone };
}
/** 두 내용이 같은가 — 저장이 늦게 끝난 뒤 다시 눌렀을 때 이미 들어간 것인지 본다 */
export const sameBody = (a, b) => JSON.stringify(bodyKey(a)) === JSON.stringify(bodyKey(b));
const bodyKey = (d) => [d.date, d.name, d.dept, !!d.ezDone, (d.items || []).map(l => [l.c, l.n, l.o, l.q, l.u, !!l.m])];

const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : Number(t) || 0);
/** 문서 → 화면 줄. 모양이 틀리면 null. 합계는 줄에서 다시 센다(저장된 합계를 믿지 않음) */
export function rowOf(id, d) {
    if (!d || !isDate(d.date) || !Array.isArray(d.items)) return null;
    const items = d.items.filter(l => l && Number.isInteger(l.q) && Number.isInteger(l.u))
        .map(l => ({ c: str(l.c), n: str(l.n), o: str(l.o), q: l.q, u: l.u, m: !!l.m }));
    const t = totals(items);
    return { id: str(id), date: d.date, name: clean(d.name), dept: clean(d.dept), items, nItems: t.n, qty: t.qty, total: t.total,
        ezDone: !!d.ezDone, deleted: !!d.deleted, rev: Number(d.rev) || 0, at: ms(d.at), by: str(d.by) };
}
/** 최근 것부터 */
export const sortRows = (rows) => [...(rows || [])].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.at - a.at));

export const buyerKey = (name, dept) => JSON.stringify([clean(name), clean(dept)]);

/** 구매자 고르기 목록 — 지난 기록(최근 것 먼저)의 이름+부서, 그다음 기록이 없는 앱 인원(부서는 제안) */
export function peopleOf(rows, members) {
    const out = new Map();
    sortRows(rows).forEach(r => { const k = buyerKey(r.name, r.dept); if (r.name && !out.has(k)) out.set(k, { name: r.name, dept: r.dept, past: true }); });
    const had = new Set([...out.values()].map(p => p.name));
    [...new Set((members || []).map(clean).filter(Boolean))].forEach(n => { if (!had.has(n)) out.set(buyerKey(n, APP_DEPT), { name: n, dept: APP_DEPT, past: false }); });
    return [...out.values()];
}
/** 친 글자로 거르기 — 이름이 그 글자로 시작하는 사람 먼저 */
export function findPeople(people, q, max = 8) {
    const t = clean(q).toLowerCase();
    const hit = (people || []).filter(p => !t || p.name.toLowerCase().includes(t) || p.dept.toLowerCase().includes(t));
    return hit.map((p, i) => ({ p, i, s: p.name.toLowerCase().startsWith(t) ? 0 : 1 })).sort((a, b) => a.s - b.s || a.i - b.i).slice(0, max).map(x => x.p);
}
/** 같은 이름이 지난 기록에 다른 부서로만 있나 → 그 부서들(없으면 []) — 부서를 잘못 적었는지 저장 전에 한 번 묻는다 */
export function otherDepts(people, name, dept) {
    const past = (people || []).filter(p => p.past && p.name === clean(name));
    return past.some(p => p.dept === clean(dept)) ? [] : past.map(p => p.dept);
}

/** 기록 거르기 — dept '' = 전체, q = 이름·상품명·상품코드 */
export function filterRows(rows, { dept = '', q = '' } = {}) {
    const t = clean(q).toLowerCase();
    return (rows || []).filter(r => (!dept || r.dept === dept)
        && (!t || r.name.toLowerCase().includes(t) || r.items.some(l => l.c.toLowerCase().includes(t) || l.n.toLowerCase().includes(t))));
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
/** 월별 합계 — 최근 달 먼저 */
export const byMonth = (rows) => addUp(rows, r => r.date.slice(0, 7), r => ({ month: r.date.slice(0, 7) }))
    .sort((a, b) => (a.month < b.month ? 1 : -1));

/** 엑셀 시트 3개(내역·구매자별·월별) — 원가 열은 두지 않는다 */
export function sheetsOf(rows) {
    const asc = [...sortRows(rows)].reverse();
    return [
        { name: '내역', cols: [11, 12, 10, 12, 34, 24, 6, 10, 12, 10, 10], aoa: [
            ['날짜', '부서', '이름', '상품코드', '상품명', '옵션', '수량', '단가', '금액', '단가 구분', '재고 처리'],
            ...asc.flatMap(r => r.items.map(l => [r.date, r.dept, r.name, l.c, l.n, l.o, l.q, l.u, lineAmount(l), l.m ? '직접 입력' : '자동', r.ezDone ? '처리함' : '안 함']))] },
        { name: '구매자별', cols: [12, 10, 8, 8, 12], aoa: [['부서', '이름', '건수', '수량', '금액'], ...byBuyer(rows).map(g => [g.dept, g.name, g.n, g.qty, g.total])] },
        { name: '월별', cols: [10, 8, 8, 12], aoa: [['월', '건수', '수량', '금액'], ...byMonth(rows).map(g => [g.month, g.n, g.qty, g.total])] },
    ];
}
export const fileName = (from, to) => `직원출고_${from}_${to}.xlsx`;
