// === js/lib/return-edit.js — 데이터 관리 교환반품 두 이력에서 기록 고치기(2026-12-31) 순수 함수 ===
// 창은 js/return-edit.js, 저장은 js/return-edit-store.js. 권한: dash.defectEdit + 그 이력(data.intake · data.returns) — firestore.rules 도 같다.
// 바뀐 칸만 저장한다 — 옛 건의 칸(photos · owb 없음 · v 2 줄의 정상/불량)을 건드리지 않게. 저장 직전에 그 칸들이 화면이 본 값 그대로인지 본다(sameBase).
import { DATE_RE, normBox, normMemo, normCode, checkEntry, docOf, docIdOf, isRepair, FIX, fixOf, NAME_MAX, QTY_MAX as DEFECT_QTY_MAX } from './return-defect.js?v=5aabb4b09e8f-12214634';
import { checkParcel, normAnyWb, normWaybill, typedSender, normItem, itemsQty, itemsKey, normOrderNo, parseFee, parcelIdOf, FEE_MAX } from './return-intake.js?v=64bec2ec4560-8f0b5baf';

const str = (v) => (v == null ? '' : String(v));
const line = (v) => str(v).normalize('NFC').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
export const MIN_DATE = '2026-01-01';   // 규칙 rpHistEditOk 와 같은 값 — 연도를 두 자리로 치면 0026년이 되어 어느 기간에도 안 보인다
const badDate = (d, today) => (!DATE_RE.test(d) ? '' : d > today ? '날짜는 오늘까지만 넣을 수 있습니다.' : d < MIN_DATE ? '날짜의 연도를 확인해 주세요(예: 2026).' : '');
/** 적은 수량 → 정수, 아니면 NaN(빈칸·소수·글자) */
const intOf = (v) => (/^\d{1,6}$/.test(str(v).trim()) ? Number(str(v).trim()) : NaN);

// ───────── 입고 건(ReturnParcels) ─────────
/** 정상·불량을 같이 적은 건(v 2, 12/21~22)인가 — 불량 줄이 다른 문서(ReturnDefects)와 이어져 있어 날짜·박스·송장·상품은 못 고친다 */
export const lockedParcel = (row) => Number(row && row.v) >= 2;
/** 비교할 값 — 문서 줄(parcelRowOf)의 칸 k */
const parcelVal = (r, k) => (k === 'owb' ? r.orig : k === 'items' ? itemsKey(r.items) : r[k]);
/**
 * 입고 건 고친 값 검사 → { err } | { set, newId, same }.
 *   row = parcelRowOf 줄, f = { date, box, wb, owb, sender, items:[{c,n,o,q,s}], slip, kd, fee(글자), feeOn, ono }, today = 'YYYY-MM-DD'
 *   set = 바뀐 칸만 { 칸: 값 } — 값 undefined = 칸을 지움. newId = 송장번호를 바꿨으면 새 문서 이름(아니면 '')
 */
export function parcelEdit(row, f, today) {
    const lock = lockedParcel(row), g = lock ? { ...f, date: row.date, box: row.box, wb: row.wb } : f;
    const date = str(g.date), box = normBox(g.box), wb = normAnyWb(g.wb);
    const bad = badDate(date, today);
    if (bad) return { err: bad };
    const items = lock ? row.items : (f.items || []).map(x => ({ ...normItem(x), q: intOf(x.q) }));
    const typedFee = str(f.fee).trim(), fee = !f.feeOn ? null : typedFee ? parseFee(typedFee) : 0;
    if (f.feeOn && fee == null) return { err: `동봉 금액은 숫자로 1원부터 ${FEE_MAX.toLocaleString('en-US')}원까지 적거나 비워 주세요(비우면 금액 모름).` };
    // 원운송장번호 칸이 없는 옛 건(12/23 전)은 wb 가 원운송장번호다 — 칸을 만들지 않는다
    const err = checkParcel({ date, box, wb: g.wb, owb: row.old ? '' : f.owb, ono: f.ono, fee, items: lock ? [{ c: 'S1', q: 1 }] : items });
    if (err) return { err };
    if (!lock && items.some(x => !x.n && !row.items.some(y => y.c === x.c && !y.n))) return { err: '상품명이 빈 줄이 있습니다. 상품명을 적어 주세요.' };   // 처음부터 이름이 없던 줄은 그대로 둬도 된다
    const sender = str(f.sender).trim() === row.sender ? row.sender : typedSender(f.sender);
    if (str(f.sender).trim() && !sender) return { err: '보내는분은 이름만 적어 주세요(숫자는 넣지 않습니다).' };
    const next = { date, box, wb, sender, items, fee, slip: f.slip === true, kd: f.kd === true, ono: normOrderNo(f.ono), ...(row.old ? {} : { orig: normWaybill(f.owb) }) };
    const set = {};
    for (const k of ['date', 'box', 'wb', ...(row.old ? [] : ['owb']), 'sender', ...(lock ? [] : ['items']), 'fee', 'slip', 'kd', 'ono']) {
        if (parcelVal(next, k) === parcelVal(row, k)) continue;
        if (k === 'owb') set.owb = next.orig;
        else if (k === 'items') Object.assign(set, { items, nItems: items.length, qty: itemsQty(items) });
        else if (k === 'fee') set.fee = fee == null ? undefined : fee;
        else if (k === 'slip' || k === 'kd') set[k] = next[k] || undefined;
        else if (k === 'ono') set.ono = next.ono || undefined;
        else set[k] = next[k];
    }
    return { set, newId: set.wb ? parcelIdOf(wb) : '', same: !Object.keys(set).length };
}
/** 고치는 칸이 화면이 본 값 그대로인가 — now = 지금 문서(parcelRowOf). 지우고 새로 저장한 건(처음 시각이 다름)도 다른 것 */
export function sameParcelBase(row, now, set) {
    if (!now || (row.createdMs && now.createdMs && row.createdMs !== now.createdMs)) return false;
    return Object.keys(set).filter(k => k !== 'nItems' && k !== 'qty').every(k => parcelVal(row, k) === parcelVal(now, k));
}

// ───────── 불량 줄(ReturnDefects) ─────────
/** 입고 건과 이어진 줄(p, 12/21~22)인가 — 건의 상품 줄과 어긋나지 않게 고치지 않는다 */
export const lockedDefect = (row) => !!(row && row.p);
const DEFECT_ID_KEYS = ['date', 'code', 'box', 'cls', 'reasonId', 'memo', 'repair'];   // 문서 이름을 정하는 칸(docIdOf)
const DEFECT_KEYS = [...DEFECT_ID_KEYS, 'name', 'option', 'qty'];
/**
 * 불량 줄 고친 값 검사 → { err } | { same } | { to(문서 이름 — 그대로면 row.id), data(docOf 칸), qty, moved }.
 *   f = { date, code, box, cls, reasonId, reasonLabel, memo, repair, name, option, qty }
 *   이름을 정하는 칸이 바뀌면(moved) 새 이름의 줄로 옮긴다 — 옛 줄은 수량 0(화면·엑셀에서 숨김). 이름과 내용이 어긋나면 같은 상품을 다시 찍을 때 기록이 막힌다.
 */
export function defectEdit(row, f, today) {
    const x = { ...f, date: str(f.date), code: normCode(f.code), box: str(f.box).trim() ? normBox(f.box) || str(f.box).trim() : '', memo: normMemo(f.memo), name: line(f.name), option: line(f.option), repair: str(f.repair), qty: intOf(f.qty) };
    const bad = badDate(x.date, today);
    if (bad) return { err: bad };
    const err = checkEntry(x, { needRepair: !!row.repair || isRepair(x.repair) });   // 수선 여부가 없던 옛 줄은 비워 둬도 된다
    if (err) return { err };
    if (!x.name && row.name) return { err: '상품명을 적어 주세요.' };
    if (!(x.qty >= 1 && x.qty <= DEFECT_QTY_MAX)) return { err: `수량은 1~${DEFECT_QTY_MAX.toLocaleString('en-US')}개입니다.` };
    if (DEFECT_KEYS.every(k => x[k] === row[k])) return { same: true };
    const moved = DEFECT_ID_KEYS.some(k => x[k] !== row[k]);
    return { to: moved ? docIdOf(x) : row.id, data: docOf(x), qty: x.qty, moved };
}
/** 두 줄을 합칠 때 수선 진행 — 덜 된 쪽(남은 수선이 '수선 전'에서 빠지지 않게) */
const fixStep = (f) => FIX.findIndex(x => x.id === fixOf(f));
export const lessFix = (a, b) => (fixStep(a) <= fixStep(b) ? fixOf(a) : fixOf(b));
/** 지금 문서가 화면이 본 줄 그대로인가(다른 사람이 더 찍거나 고치지 않음) */
export const sameDefectBase = (row, now) => !!now && [...DEFECT_KEYS, 'fix'].every(k => row[k] === now[k]);
