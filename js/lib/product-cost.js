// === js/lib/product-cost.js ===
// 상품 원가·공급가(이지어드민) — 문서 번호·문서 풀기·찾기. 2026-12-18
//
// 쓰는 쪽: 앱\상품원가연동\수집.py (이지어드민 get_product_info → Firestore ProductCost, 매일 바뀐 것만 + 주 1회 전체)
//   ProductCost/META = { schema:1, rev, at, n, mode, lastRunAt, lastFullAt, counts:{…} }
//   ProductCost/S00..S{n-1} = { rev, data: "<JSON {m:{코드:[원가|null, 공급가|null]}}>" }
//   문서 번호 = fnv1a32(코드) % n — product-bucket.js 의 fnv1a32 (수집.py 에 같은 함수).
// 읽기는 권한 location.cost(관리자 포함, 규칙 hasFeature) — 권한 없는 화면은 이 모듈을 부르지 않는다.
// 원가는 상품(부모) 값을 옵션 코드마다 그대로 둔다(옵션 추가금액 안 더함, 사용자 결정 2026-12-18). 상품 관리의 adminProductCost 와는 다른 저장소.
// 계약 시험: tests/product-cost.test.js ↔ 상품원가연동\tests\test_수집.py (같은 사례 tests/fixtures/product-cost-case.json)
//
// 순수 모듈(DOM/Firebase 의존 없음). 브라우저와 node --test 가 함께 쓴다.
import { fnv1a32 } from './product-bucket.js?v=842897a6efab-a72f5a26';

export const COST_COLLECTION = 'ProductCost';
export const COST_MAX_SHARDS = 32;
const CODE_RE = /^S[0-9]{1,30}$/;

export const shardOf = (code, n) => fnv1a32(String(code)) % n;
export const shardId = (i) => 'S' + String(i).padStart(2, '0');

/** META → 문서 수 n(1~32 정수). 틀리면 0 */
export function metaN(meta) {
    const n = Number(meta && meta.n);
    return Number.isInteger(n) && n >= 1 && n <= COST_MAX_SHARDS ? n : 0;
}

const okNum = (x) => x === null || (Number.isInteger(x) && x > 0);

/** data 문자열 → Map(코드 → [원가|null, 공급가|null]). 모양이 틀린 항목은 버린다(수집.py parse_shard 와 같은 규칙) */
export function parseShard(data) {
    const out = new Map();
    let d;
    try { d = JSON.parse(data || '{}'); } catch (e) { return out; }
    const m = d && d.m;
    if (!m || typeof m !== 'object' || Array.isArray(m)) return out;
    for (const [code, v] of Object.entries(m)) {
        if (!CODE_RE.test(code) || !Array.isArray(v) || v.length !== 2) continue;
        if (!okNum(v[0]) || !okNum(v[1]) || (v[0] === null && v[1] === null)) continue;
        out.set(code, [v[0], v[1]]);
    }
    return out;
}

/** Map 에서 찾기 → [원가|null, 공급가|null] (없으면 [null, null]) */
export function lookup(map, code) {
    if (!map || typeof code !== 'string' || !code) return [null, null];
    return map.get(code) || [null, null];
}

/** 화면 표시 — 천 단위 쉼표, 없으면 '' */
export const fmtWon = (v) => (Number.isInteger(v) && v > 0 ? v.toLocaleString('ko-KR') : '');
