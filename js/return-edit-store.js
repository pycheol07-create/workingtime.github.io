// === js/return-edit-store.js — 데이터 관리 교환반품 두 이력에서 고친 값 저장(2026-12-31) ===
// 물어보기·안내 글은 부르는 쪽(js/return-edit.js). 규칙은 firestore.rules ReturnParcels · ReturnDefects 의 '이력에서 고치기'.
//   transaction 으로 — 끊겨 있으면 기기에 남았다가 나중에 저절로 저장되지 않고 바로 실패한다. 콘솔에는 오류 코드만.
import { doc, runTransaction, serverTimestamp, deleteField } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';
import { parcelRowOf } from './lib/return-intake.js?v=64bec2ec4560-8f0b5baf';
import { rowOf, fixOf, QTY_MAX } from './lib/return-defect.js?v=5aabb4b09e8f-12214634';
import { sameParcelBase, sameDefectBase, lessFix } from './lib/return-edit.js?v=7ce6ac7de14c-7394531c';

const MS = 20000;
const stop = (code, more = {}) => Object.assign(new Error(code), { code, ...more });
const run = (db, fn) => withTimeout(runTransaction(db, fn), MS, '고치기 저장');

/**
 * 입고 건 고치기 — plan = lib parcelEdit 결과, who = { email, by }. → 고친 뒤 화면 줄(parcelRowOf).
 *   송장번호를 바꾸면 문서 이름이 바뀌므로 새 이름으로 옮긴다(관리자만 — 규칙). 던지는 code: 'changed' 그 사이 바뀜 · 'dup' 이미 있는 송장
 */
export function saveParcelEdit(db, row, plan, who) {
    return run(db, async (tx) => {
        const ref = doc(db, 'ReturnParcels', row.id), s = await tx.get(ref);
        const data = s.exists() ? s.data() : null;
        if (!data || !sameParcelBase(row, parcelRowOf(s.id, data), plan.set)) throw stop('changed');
        const stamp = { at: serverTimestamp(), ...who };
        const next = { ...data, ...plan.set, ...stamp };
        for (const k of Object.keys(plan.set)) if (plan.set[k] === undefined) delete next[k];
        if (plan.newId) {
            const to = doc(db, 'ReturnParcels', plan.newId);
            if ((await tx.get(to)).exists()) throw stop('dup');
            delete next.photos;   // 옛 사진 이름(화면은 읽지 않음) — 새 문서에는 넣을 수 없다(규칙)
            tx.set(to, next);
            tx.delete(ref);
        } else {
            tx.update(ref, { ...Object.fromEntries(Object.entries(plan.set).map(([k, v]) => [k, v === undefined ? deleteField() : v])), ...stamp });
        }
        return parcelRowOf(plan.newId || row.id, next);
    });
}

/**
 * 불량 줄 고치기 — plan = lib defectEdit 결과. → 고친 뒤 화면 줄(rowOf).
 *   옮길 자리에 같은 내용의 줄이 이미 있으면 code 'merge'(was = 그 줄의 수량·수선 진행)를 던진다 — 물어본 뒤 그 was 를 넣어 다시 부르면 합친다(그 사이 또 바뀌면 다시 던짐).
 */
export function saveDefectEdit(db, row, plan, who, merge = null) {
    return run(db, async (tx) => {
        const at = (id) => doc(db, 'ReturnDefects', id);
        const s = await tx.get(at(row.id)), stamp = { at: serverTimestamp(), ...who };
        if (!s.exists() || !sameDefectBase(row, rowOf(s.id, s.data()))) throw stop('changed');
        const next = { ...plan.data, ...stamp, qty: plan.qty };
        if (!plan.moved) {
            tx.update(at(row.id), next);
            return rowOf(row.id, { ...s.data(), ...next });
        }
        const t = await tx.get(at(plan.to)), was = t.exists() ? t.data() : null;
        if (was && was.qty > 0) {   // 이미 있는 줄에 합친다 — 수선 진행이 다르면 덜 된 쪽으로
            const seen = { qty: was.qty, fix: fixOf(was.fix) };
            if (!merge || merge.qty !== seen.qty || merge.fix !== seen.fix) throw stop('merge', { was: seen });
            next.qty += was.qty;
            if (next.qty > QTY_MAX) throw stop('many');
            const fix = lessFix(was.fix, row.repair === 'ok' ? row.fix : 'todo');
            if (next.repair === 'ok' && fix !== 'todo') next.fix = fix;
        } else if (next.repair === 'ok' && row.fix && row.fix !== 'todo') next.fix = row.fix;   // 수선 진행도 같이 옮긴다
        tx.set(at(plan.to), next);
        tx.update(at(row.id), { qty: 0, fix: deleteField(), ...stamp });   // 0 = 되돌린 줄(숨김). 다시 찍으면 수선 전부터
        return rowOf(plan.to, next);
    });
}
