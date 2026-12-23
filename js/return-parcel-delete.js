// === js/return-parcel-delete.js — 교환반품 입고 건 지우기(관리자, 2026-12-22 js/return-intake.js 에서 뺌) ===
// 스캔 화면(오늘 건 — js/return-intake.js)과 데이터 관리 입고 이력(js/ui-history-intake.js [선택 삭제])이 같이 쓴다. 물어보기·안내 글은 부르는 쪽.
//   문서와 불량 줄(ReturnDefects 건 연결 줄 p)을 한 transaction 으로 지운다 — 불량 줄은 교환반품 이력에서 빠진다.
//   사진은 2026-12-23 부터 저장하지 않는다. 그 전에 올린 파일(Storage returnParcels/)은 여기서 지우지 않는다 — 한꺼번에 따로 지운다.
import { doc, getDocs, collection, query, where, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';
import { parcelRowOf, defectPlan } from './lib/return-intake.js?v=d879450a1ffa-15cf9e53';

const COL = 'ReturnParcels';
const DEFECT_COL = 'ReturnDefects';
const MS = 20000;
const CHANGED = 'changed';
/** 고른 줄과 지금 문서가 다른 건인가 — 문서 이름이 송장번호라, 지우고 같은 송장을 새로 넣으면 이름이 같다(처음 저장 시각으로 가린다) */
const isOther = (s, r) => {
    const now = s.exists() ? parcelRowOf(s.id, s.data()) : null;
    return !!(now && now.createdMs && r.createdMs && now.createdMs !== r.createdMs);
};

/**
 * 건 하나 지우기(r = parcelRowOf 줄) → { ok, step, err }.
 *   step = 실패한 곳: 'changed'(목록을 읽은 뒤 지우고 새로 저장된 건 — 아무것도 안 지움) | 'doc'(못 지움 — 기록 그대로) | ''
 */
export async function deleteParcel(db, r) {
    const id = r.id;
    try {
        // transaction 으로 — deleteDoc 은 끊겨도 기기에 남았다가 나중에 저절로 지워져 '지우지 못했습니다'가 거짓이 된다.
        //   불량 줄 = 지금 건의 줄 + p 로 찾은 줄(사유를 바꿔 수량 0 이 된 옛 줄까지. 못 찾으면 지금 줄만)
        let linked = [];
        try { linked = (await withTimeout(getDocs(query(collection(db, DEFECT_COL), where('p', '==', id))), MS, '불량 줄 찾기')).docs.map(d => d.id); }
        catch (e) { console.warn('[교환반품 입고] 불량 줄 찾기 실패:', e && (e.code || e.message)); }
        await withTimeout(runTransaction(db, async (tx) => {
            const ref = doc(db, COL, id);
            const s = await tx.get(ref);
            if (isOther(s, r)) throw Object.assign(new Error('그 사이 새로 저장된 건'), { code: CHANGED });
            const src = (s.exists() ? parcelRowOf(s.id, s.data()) : null) || r;
            const ids = new Set([...linked, ...defectPlan(src.items, [], { date: src.date, box: src.box, p: id }).map(x => x.id)]);
            ids.forEach(x => tx.delete(doc(db, DEFECT_COL, x)));
            tx.delete(ref);
        }), MS, '지우기');
        return { ok: true, step: '', err: null };
    } catch (err) {
        console.warn('[교환반품 입고] 지우기 실패:', err && (err.code || err.message));
        return { ok: false, step: err && err.code === CHANGED ? CHANGED : 'doc', err };
    }
}
