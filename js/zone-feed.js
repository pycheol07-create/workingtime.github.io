// === js/zone-feed.js ===
// 로케이션(Locations ZONE_* 문서) 읽기 한 벌 — Firestore 읽기 요금 줄이기(2026-11-30).
//
//   zoneQuery(db)               ZONE_ 범위 쿼리. 로케이션관리(js/location.js 실시간 구독)·부족수량관리(js/china-mibal2.js 열 때,
//                               js/china-mibal2-live-loc.js 위치값 받기 직전)가 모두 이것을 쓴다 — 범위 글자를 한 곳에서만 정한다.
//                               (쿼리 글자가 다르면 같은 화면 안에서도 구독이 따로 생겨 문서를 두 번 받는다)
//   createZoneFeed(db, opts)    부족수량관리용 공유 구독. whenSynced() 를 처음 부를 때 한 번 구독하고, 서버 확인된(!fromCache)
//                               마지막 스냅샷을 [{id, data}] 로 돌려준다. 같은 화면에서 두 번째 부를 때는 다시 읽지 않는다
//                               (구독이 바뀐 문서만 받아 둔다). 마지막 사용 뒤 holdMs(기본 25분) 동안 쓰지 않으면 구독을 끊는다
//                               — 다시 부르면 다시 구독한다(영속 캐시가 있으면 30분 안에는 바뀐 문서만 받는다).
//   돌려주는 배열은 부를 때마다 새 배열이다(문서 data 객체는 공유 — 부르는 쪽은 고치지 않는다).
// ⚠️ 서버 확인 전(캐시만)인 스냅샷은 돌려주지 않는다 — 오프라인이면 timeoutMs 뒤 throw(부르는 쪽은 지금처럼 '읽기 실패'로 다룬다).
// 🧪 에뮬레이터 주소(localhost/127.0.0.1 + ?emu=1 로 켠 탭)에서만 window.__zoneFeedStats 에 구독 횟수를 센다(tools/loc-cache-check.py).
import { collection, query, where, documentId, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const ZONE_FROM = 'ZONE_';
export const ZONE_TO = 'ZONE_';
export const ZONE_HOLD_MS = 25 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 30000;

/** ZONE_ 문서 범위 쿼리 — 세 곳이 같은 글자로 쓴다 */
export const zoneQuery = (db) => query(collection(db, 'Locations'), where(documentId(), '>=', ZONE_FROM), where(documentId(), '<=', ZONE_TO));

function statsBox() {
    try {
        if (typeof window === 'undefined') return null;
        if (!['localhost', '127.0.0.1'].includes(location.hostname)) return null;
        if (sessionStorage.getItem('useFirebaseEmulator') !== '1') return null;
        if (!window.__zoneFeedStats) window.__zoneFeedStats = { subscribes: 0, snapshots: 0, serverSnapshots: 0, releases: 0 };
        return window.__zoneFeedStats;
    } catch (e) { return null; }
}

/**
 * @param {object} db  Firestore 인스턴스(부르는 화면의 것 — 부족수량관리는 china-stock-config.js 영속 캐시 db)
 * @param {{holdMs?:number}} [opts]
 * @returns {{ whenSynced:(timeoutMs?:number)=>Promise<Array<{id:string,data:object}>>, release:()=>void, stop:()=>void, peek:()=>({docs:Array,synced:boolean}|null) }}
 */
export function createZoneFeed(db, { holdMs = ZONE_HOLD_MS } = {}) {
    let unsub = null;
    let docs = null;          // 서버 확인된 마지막 스냅샷 [{id,data}] — 구독 중이고 지금 서버와 맞을 때만 쓴다
    let cacheDocs = null;     // 사본(서버 확인 전) 스냅샷 — 화면 표시용으로만(peek)
    let synced = false;
    let releaseTimer = null;
    const waiters = new Set();   // { done, fail, timer }

    const settleAll = (err) => {
        for (const w of [...waiters]) {
            waiters.delete(w);
            clearTimeout(w.timer);
            if (err) w.fail(err); else w.done(docs.slice());
        }
    };
    function stop() {
        if (releaseTimer) { clearTimeout(releaseTimer); releaseTimer = null; }
        if (unsub) {
            try { unsub(); } catch (e) { /* 이미 끊김 */ }
            unsub = null;
            const st = statsBox(); if (st) st.releases++;
        }
        docs = null; cacheDocs = null; synced = false;
    }
    function subscribe() {
        const st = statsBox(); if (st) st.subscribes++;
        unsub = onSnapshot(zoneQuery(db), { includeMetadataChanges: true }, (snap) => {
            const s2 = statsBox(); if (s2) s2.snapshots++;
            if (snap.metadata.fromCache) {   // 사본만 — 서버 확인을 기다린다(표시용으로만 남김)
                synced = false;
                cacheDocs = snap.docs.map(d => ({ id: d.id, data: d.data() || {} }));
                return;
            }
            if (s2) s2.serverSnapshots++;
            docs = snap.docs.map(d => ({ id: d.id, data: d.data() || {} }));
            synced = true;
            settleAll(null);
        }, (err) => {
            // 구독이 끝났다(권한·네트워크) — 기다리던 쪽은 실패, 다음 whenSynced 는 새로 구독한다
            unsub = null; docs = null; cacheDocs = null; synced = false;
            settleAll(err);
        });
    }
    /** 마지막 사용 holdMs 뒤 구독을 끊도록 예약한다(다시 쓰면 미룬다) */
    function release() {
        if (releaseTimer) clearTimeout(releaseTimer);
        releaseTimer = setTimeout(() => { releaseTimer = null; if (!waiters.size) stop(); }, holdMs);
    }
    /** 서버 확인된 ZONE 문서 [{id,data}]. timeoutMs 안에 서버 확인이 안 되면 throw(timeoutMs 가 0 이면 끝없이 기다린다) */
    function whenSynced(timeoutMs = DEFAULT_TIMEOUT_MS) {
        if (releaseTimer) { clearTimeout(releaseTimer); releaseTimer = null; }
        if (!unsub) subscribe();
        if (synced && docs) { release(); return Promise.resolve(docs.slice()); }
        return new Promise((resolve, reject) => {
            const w = {
                done: (v) => { release(); resolve(v); },
                fail: (e) => { release(); reject(e); },
                timer: null
            };
            if (timeoutMs > 0) w.timer = setTimeout(() => {
                waiters.delete(w);
                const e = new Error('로케이션 자료를 서버에서 확인하지 못했습니다(시간 초과)');
                e.code = 'deadline-exceeded';
                release();
                reject(e);
            }, timeoutMs);
            waiters.add(w);
        });
    }
    /** 지금 가진 마지막 스냅샷 { docs, synced } — 서버 확인 전이면 사본(synced:false). 아직 아무것도 없으면 null. 화면 표시 전용(쓰기 판단에 쓰지 말 것) */
    function peek() {
        if (synced && docs) return { docs: docs.slice(), synced: true };
        if (cacheDocs) return { docs: cacheDocs.slice(), synced: false };
        return null;
    }
    return { whenSynced, release, stop, peek };
}
