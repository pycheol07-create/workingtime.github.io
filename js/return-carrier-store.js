// === js/return-carrier-store.js — 택배사 반품 목록(ReturnCarrierList) 읽기·쓰기(2026-12-23) ===
// 쓰는 곳: 데이터 관리 올리기 카드·미입고 보기(js/ui-return-carrier.js), 교환반품 [입고] 보내는분 채우기(js/return-intake.js). 모양·계산은 js/lib/return-carrier.js.
//   기한: 10일이 지난 문서는 읽지 않고(where expireAt > 지금), 기록 권한자가 이 두 화면을 열 때 지운다(sweepExpired).
//     아무도 안 열면 남는다 — 확실히 지우려면 콘솔에서 TTL 정책(ReturnCarrierList / expireAt)을 켠다.
//   기기에 남기지 않는다: 두 화면 모두 메모리 캐시(config.js initializeFirebase 기본값). 오프라인 사본을 켜는 화면(로케이션)에서는 부르지 말 것.
//   콘솔에는 오류 코드만.
import { doc, collection, getDocs, onSnapshot, query, where, documentId, deleteDoc, runTransaction, serverTimestamp, Timestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { COL_CARRIER, KEEP_DAYS, MAX_ROWS, encode, decode, dataOk, mergeDay } from './lib/return-carrier.js?v=f5641a295cc3-334206dc';
import { kstDate, parcelIdOf } from './lib/return-intake.js?v=cc191c843f7e-4ba838e2';
import { withTimeout } from './ocr-engine.js?v=2b0a6caba7e6-83a247db';

const READ_MS = 20000, SAVE_MS = 30000;
const live = (db) => query(collection(db, COL_CARRIER), where('expireAt', '>', Timestamp.now()));
const docOf = (d) => { const x = d.data() || {}; return { day: d.id, exp: x.expireAt && x.expireAt.toMillis ? x.expireAt.toMillis() : 0, at: x.at && x.at.toMillis ? x.at.toMillis() : 0, rows: decode(x.data) }; };

/** 기한 안의 문서 모두(최대 11개). 서버 답이 없으면 던진다 — '목록 없음'으로 보이지 않게 */
export async function readCarrier(db) {
    const snap = await withTimeout(getDocs(live(db)), READ_MS, '택배사 목록 읽기');
    if (snap.metadata.fromCache) throw new Error('서버 답 없음');
    return snap.docs.map(docOf);
}
/** 지켜보기 — 새로 올리면 바로 다시 온다. onDocs(문서들) · onFail(오류). 돌려주는 함수로 끊는다 */
export function watchCarrier(db, onDocs, onFail) {
    return onSnapshot(live(db), (snap) => { if (!(snap.metadata.fromCache && snap.empty)) onDocs(snap.docs.map(docOf)); }, onFail);
}
/** 오늘(한국 날짜) 문서에 합쳐 넣기 — 두 사람이 같이 올려도 둘 다 남는다. { rows, added, changed } */
export async function saveCarrier(db, rows, { email, by }) {
    const ref = doc(db, COL_CARRIER, kstDate());
    return withTimeout(runTransaction(db, async (tx) => {
        const cur = await tx.get(ref);
        const m = mergeDay(cur.exists() ? decode((cur.data() || {}).data) : [], rows);
        if (m.rows.length > MAX_ROWS) throw Object.assign(new Error('하루 한도 넘음'), { code: 'many' });
        const data = encode(m.rows);
        if (!dataOk(m.rows, data)) throw new Error('저장 모양 틀림');
        tx.set(ref, { v: 1, n: m.rows.length, data, at: serverTimestamp(), email: String(email || '').toLowerCase(), by: String(by || '').slice(0, 40),
            expireAt: Timestamp.fromMillis(Date.now() + KEEP_DAYS * 86400000) });
        return m;
    }), SAVE_MS, '택배사 목록 저장');
}
/** 기한 지난 문서 지우기(기록 권한자만 부른다) — 못 지워도 화면에는 영향 없음 */
export async function sweepExpired(db) {
    try {
        const snap = await getDocs(query(collection(db, COL_CARRIER), where('expireAt', '<=', Timestamp.fromMillis(Date.now() - 60000))));
        await Promise.all(snap.docs.map(d => deleteDoc(d.ref)));
    } catch (e) { console.warn('[택배사 목록] 기한 지난 목록 지우기 실패:', e && e.code); }
}

const IN_MAX = 30, LANES = 5;
/** 이 송장번호들 중 입고 기록(ReturnParcels)이 있는 것 → Set. 하나라도 못 읽으면 던진다(미입고로 잘못 보이지 않게) */
export async function receivedOf(db, wbs) {
    const byId = new Map(wbs.map(w => [parcelIdOf(w), w])), ids = [...byId.keys()].filter(Boolean);
    const parts = [], got = new Set();
    for (let i = 0; i < ids.length; i += IN_MAX) parts.push(ids.slice(i, i + IN_MAX));
    let next = 0;
    const lane = async () => {
        while (next < parts.length) {
            const snap = await withTimeout(getDocs(query(collection(db, 'ReturnParcels'), where(documentId(), 'in', parts[next++]))), READ_MS, '입고 기록 읽기');
            if (snap.metadata.fromCache) throw new Error('서버 답 없음');
            snap.docs.forEach(d => got.add(byId.get(d.id)));
        }
    };
    await Promise.all(Array.from({ length: Math.min(LANES, parts.length) }, lane));
    return got;
}
