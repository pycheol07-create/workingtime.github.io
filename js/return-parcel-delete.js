// === js/return-parcel-delete.js — 교환반품 입고 건 지우기(관리자, 2026-12-22 js/return-intake.js 에서 뺌) ===
// 스캔 화면(오늘 건 — js/return-intake.js)과 데이터 관리 입고 이력(js/ui-history-intake.js [선택 삭제])이 같이 쓴다. 물어보기·안내 글은 부르는 쪽.
//   사진 → 문서 → 그 사이 올라온 사진 순서(2026-12-16). 사진은 폴더 목록으로 — 문서 photos 에 없는 올리다 만 파일까지.
//     목록을 못 받거나 못 지우면 문서를 남긴다(문서가 먼저 없어지면 남은 사진을 찾을 수 없다). 지우는 동안 이 기기의 그 건 올리기는 멈춘다.
//   불량 줄(ReturnDefects 건 연결 줄 p)도 같은 transaction 으로 지운다 — 교환반품 이력에서 빠진다.
import { doc, getDocs, collection, query, where, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { withTimeout } from './ocr-engine.js?v=2b0a6caba7e6-83a247db';
import { holdQueue, releaseQueue, dropQueued, deletePhotos } from './return-photos.js?v=015fe03de627-4550aa86';
import { parcelRowOf, defectPlan } from './lib/return-intake.js?v=2c043b1bbca2-6e8da6ac';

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
 * 건 하나 지우기(r = parcelRowOf 줄) → { ok, step, gone, err }.
 *   ok = 문서까지 지워짐. step = 실패한 곳: 'changed'(목록을 읽은 뒤 지우고 새로 저장된 건 — 아무것도 안 지움) | 'photo'(사진을 못 지워 건 그대로) | 'doc'(gone > 0 이면 사진은 지웠고 기록은 남음) | 'rest'(건은 지움, 그 사이 올라온 사진 확인 못 함) | ''
 */
export async function deleteParcel(db, r) {
    const id = r.id;
    let step = 'photo', gone = 0;
    try {
        await holdQueue(id);
        // 사진보다 먼저 — 오래 열어 둔 목록으로 새 건의 사진을 지우지 않게(서버 값으로 — getDocFromServer 는 구독 중인 건이 막 지워졌을 때 답이 안 올 수 있다, js/return-photos.js)
        if (isOther(await withTimeout(runTransaction(db, (tx) => tx.get(doc(db, COL, id))), MS, '건 확인'), r)) return { ok: false, step: CHANGED, gone, err: null };
        gone = await deletePhotos(id);
        step = 'doc';
        // transaction 으로 — deleteDoc 은 끊겨도 기기에 남았다가 나중에 저절로 지워져 '기록은 남았습니다'가 거짓이 된다.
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
        step = 'rest';
        dropQueued(id);
        await deletePhotos(id);
        return { ok: true, step: '', gone, err: null };
    } catch (err) {
        console.warn('[교환반품 입고] 지우기 실패:', err && (err.code || err.message));
        return { ok: step === 'rest', step: err && err.code === CHANGED ? CHANGED : step, gone, err };
    } finally { releaseQueue(id); }
}
