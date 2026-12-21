// === js/return-defect-sup.js — 교환반품 엑셀의 거래처 칸(공급처 코드) 찾기 한 벌(2026-12-11) ===
// 데이터 관리 '교환반품 이력'(js/ui-history-returns.js 기간 엑셀)이 쓴다(옛 [불량] 칸 js/return-defect.js 하루치 엑셀은 2026-12-21 없앰).
//   상품 DB(ProductCatalog, js/products-store.js loadCatalog)로 상품코드 → 상품 id, 그 상품들이 든 원가 버킷(adminProductCost/{B..})만 읽어
//   공급처(sup) 값을 돌려준다. 관리자만 부른다(규칙상 원가는 관리자만 읽힘) · 부르는 쪽이 PC(마우스 기기)인지 먼저 본다.
//   값은 엑셀 칸에만 쓴다 — 콘솔·안내에 넣지 않는다. 코드 모양(AA9999) 거르기는 lib exportAoa·periodAoa 가 한다.
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { S as PS, loadCatalog } from './products-store.js?v=242b0d96a46a-cc078cfc';
import { costBucketId } from './lib/product-bucket.js?v=842897a6efab-a72f5a26';
import { parseCostJson } from './lib/product-excel-rows.js?v=acc096d72726-b7ba4cab';

/** 터치 기기(휴대폰·태블릿) — 공용 기기라 원가를 받지 않는다 */
export const isTouchDevice = () => { try { return matchMedia('(pointer: coarse)').matches; } catch (_) { return false; } };

/** codes(상품코드 목록) → (code) => 공급처 값 또는 ''.
 *  ensure = 부르는 화면의 '상품 DB 한 번만 받기' 함수 — loadCatalog 를 여기서 다시 부르면 받는 동안 상품 맵이 비어
 *  그 사이 스캔한 상품을 못 찾는다(js/products-store.js loadCatalog 는 시작하자마자 맵을 비운다) */
export async function supplierLookup(db, codes, ensure) {
    if (typeof ensure === 'function') await ensure();
    else if (!(PS.meta && PS.owner && PS.owner.size)) { if (!PS.db) PS.db = db; await loadCatalog(); }
    const pidOf = new Map();
    for (const c of codes) { const pid = PS.owner && PS.owner.get(c); if (pid) pidOf.set(c, pid); }
    const buckets = [...new Set([...pidOf.values()].map(costBucketId))];
    const snaps = await Promise.all(buckets.map(b => getDoc(doc(db, 'adminProductCost', b))));
    const byBucket = new Map(buckets.map((b, i) => [b, snaps[i].exists() ? (snaps[i].data().p || {}) : {}]));
    const sup = new Map();
    for (const [c, pid] of pidOf) {
        const json = (byBucket.get(costBucketId(pid)) || {})[pid];
        const cost = json ? parseCostJson(json) : null;
        if (cost && cost.sup) sup.set(c, cost.sup);
    }
    byBucket.clear();
    return (code) => sup.get(code) || '';
}
