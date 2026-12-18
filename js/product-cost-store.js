// === js/product-cost-store.js ===
// 상품 원가·공급가(이지어드민) 읽기 — 로케이션관리 목록 열·엑셀 받기. 2026-12-18
//
// 읽는 것(권한 location.cost, 규칙 hasFeature): ProductCost/META 1회 + 문서 전부(n 개, getDoc, onSnapshot 없음).
//   **권한 확인은 부르는 쪽이 먼저** 한다(canFeature('location.cost')) — 권한 없이 부르면 규칙이 거부한다.
// 이 페이지가 떠 있는 동안 메모리에만 둔다(IndexedDB·localStorage 에 저장하지 않음). 한 번 받은 문서는 다시 안 받는다.
// 실패하면 ok:false — 화면은 빈칸, 엑셀은 열을 넣지 않는다. 오류는 console 에 코드만(값은 찍지 않는다).
// 값 모양·문서 번호 규칙은 js/lib/product-cost.js (쓰는 쪽 앱\상품원가연동\수집.py).
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { COST_COLLECTION, shardId, parseShard, metaN, lookup } from './lib/product-cost.js?v=54b9a2e33c2f-bcba2d3c';

const costs = new Map();          // 코드 → [원가|null, 공급가|null]
let allP = null;                  // loadAll 진행·결과(ok 여부)
let meta = null;

const warn = (what, e) => console.warn(`[product-cost] ${what} 실패:`, (e && e.code) || (e && e.name) || 'unknown');

/** META + 문서 전부 → { ok, map }. 실패하면 ok:false(다음 부를 때 다시 시도) */
export function loadAll(db, { onRead } = {}) {
    if (!db) return Promise.resolve({ ok: false, map: costs });
    if (!allP) {
        allP = (async () => {
            const ms = await getDoc(doc(db, COST_COLLECTION, 'META'));
            if (onRead) onRead('원가 META');
            meta = ms.exists() ? ms.data() : null;
            const n = metaN(meta);
            if (!n) return { ok: false, map: costs };
            const docs = await Promise.all(Array.from({ length: n }, (_, i) => getDoc(doc(db, COST_COLLECTION, shardId(i)))));
            if (onRead) docs.forEach(() => onRead('원가'));
            const next = new Map();
            for (const s of docs) {
                if (!s.exists()) return { ok: false, map: costs };   // 문서가 빠지면 반쪽 값을 보이지 않는다
                for (const [k, v] of parseShard(s.data().data)) next.set(k, v);
            }
            costs.clear();
            for (const [k, v] of next) costs.set(k, v);
            return { ok: true, map: costs };
        })().catch((e) => { warn('읽기', e); return { ok: false, map: costs }; })
            .then((r) => { if (!r.ok) allP = null; return r; });
    }
    return allP;
}

/** 받아 둔 것에서 찾기(읽기 없음) → [원가|null, 공급가|null] */
export const costOf = (code) => lookup(costs, code);
/** 받아 둔 META(없으면 null) */
export const costMeta = () => meta;
