// === js/loc-item-name.js — 상품 DB 에 아직 없는 새 상품의 이름·옵션을 로케이션 데이터에서 찾기(2026-12-28 직원출고, 12-29 교환반품 스캔도) ===
// 상품 DB(ProductCatalog)는 상품 관리에서 파일을 올릴 때만 바뀌어 새 상품이 빠져 있다. 로케이션 자리 문서(Locations/ZONE_*)에는 이름·옵션이 있다.
//   어느 자리인지 = 오늘 재고 파일의 자리(Locations/SALE_CHECK) 먼저, 없으면 아침 위치 요약(ProductLoc). 못 찾거나 못 읽으면 null — 부르는 쪽은 코드로 둔다.
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { S as PS, loadLoc, locOf } from './products-store.js?v=242b0d96a46a-cc078cfc';
import { CHECK_DOC, parseCheck, spotOf, itemInZone } from './lib/sale-check.js?v=ba3a526830aa-e8ba0718';
import { zoneDocIdOf } from './lib/locrec-apply.js?v=22769af8df27-7d023de8';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';

const READ_MS = 5000, KEEP_MS = 10 * 60000;
const warn = (what, e) => console.warn(`[새 상품 이름] ${what} 읽기 실패:`, (e && (e.code || e.message)) || e);

/** 그 자리들의 문서에서 이름·옵션 → { n, o } | null. 앞의 3자리만 본다 */
export async function itemFromSpots(db, c, spots) {
    for (const spot of [...new Set(spots.map(s => String(s || '')).filter(Boolean))].slice(0, 3)) {
        try {
            const s = await withTimeout(getDoc(doc(db, 'Locations', zoneDocIdOf(spot))), READ_MS, '자리');
            const it = itemInZone(s.exists() ? s.data() : null, spot, c);
            if (it) return it;
        } catch (e) { warn('자리', e); return null; }
    }
    return null;
}
export const locSpots = (c) => ((locOf(c) || {}).spots || []).map(s => s && s[0]);

let chkP = null, chkAt = 0;
function readCheck(db) {
    if (chkP && Date.now() - chkAt < KEEP_MS) return chkP;   // 화면을 종일 켜 두므로 10분마다 새로
    chkAt = Date.now();
    const p = withTimeout(getDoc(doc(db, 'Locations', CHECK_DOC)), READ_MS, '오늘 재고 파일').then(s => (s.exists() ? parseCheck(s.data()) : null))
        .catch((e) => { warn('오늘 재고 파일', e); if (chkP === p) chkP = null; return null; });
    chkP = p;
    return p;
}
const found = new Map();   // 한 번 찾은 이름은 이 화면 동안 기억 — 다시 찍었을 때 연결이 나빠도 이름이 비지 않게
/** 사람이 적은 이름 — 이 화면에서 같은 상품을 또 찍으면 그대로 쓴다 */
export const rememberItem = (c, it) => { found.set(c, { ...it, typed: true }); };
/** 자리를 모르는 화면용(교환반품 스캔) — 필요할 때만 읽는다 */
export async function itemFromLoc(db, c) {
    if (!found.has(c)) {
        const it = await search(db, c);
        if (it) found.set(c, it);
    }
    return found.get(c) || null;
}
async function search(db, c) {
    const it = await itemFromSpots(db, c, [spotOf(await readCheck(db), c)]);
    if (it) return it;
    if (!PS.loc) {
        if (!PS.db) PS.db = db;
        try { await withTimeout(loadLoc(), READ_MS, '위치 요약'); } catch (e) { warn('위치 요약', e); return null; }
    }
    return itemFromSpots(db, c, locSpots(c));
}
