// === js/return-catalog.js — 교환반품 스캔(return-scan.html) 입고·불량 공용 상품 DB 불러오기(2026-12-14) ===
// 입고 칸(js/return-intake.js)이 상품 DB(ProductCatalog — js/products-store.js)를 한 번만 받는다(옛 [불량] 칸 js/return-defect.js 는 2026-12-21 없앰).
//   loadCatalog 는 S.products 를 비우고 다시 채우므로 두 모듈이 따로 부르면 한쪽이 찾는 도중 목록이 빈다 — 약속(promise) 하나를 같이 쓴다.
//   실패하면 비워 두어 다음 찾기 때 다시 시도한다.
import { S as PS, loadCatalog } from './products-store.js?v=242b0d96a46a-cc078cfc';

let catalogP = null;
export function ensureCatalog(db) {
    if (!PS.db && db) PS.db = db;
    if (!catalogP) catalogP = loadCatalog().then(() => true).catch(e => { catalogP = null; throw e; });
    return catalogP;
}
