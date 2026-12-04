// === js/lib/loc-multi.js ===
// 한 로케이션에 상품 여러 개(2026-12-03 사용자 결정 — 비축·SAM 등). 순수 함수만(DOM·Firestore 없음).
// 저장 모양: Locations ZONE_* 자리 칸의 지금 칸(code·name·option·stock …)은 '대표 상품'(엑셀에서 그 자리의 마지막 줄 — 예전과 같음),
//   같은 자리의 나머지 상품은 새 칸 more: [{ code, name, option, stock }] (엑셀에 나온 순서). 공급처·원본 열(rawDataStr)은 넣지 않는다.
// 서버(2026-12-03 2단계)는 more 에서 code·stock·ezAt 만 읽는다(채우기자동화 규칙.rec_more — 상품명·옵션은 안 읽음):
//   채우기 계산은 대표 상품만(more 를 보지 않음) · 상품 관리 위치 요약은 more 줄도 붙임 ·
//   변경 추천은 more 가 있는 피킹 자리의 대표·more 상품을 추천에서 뺌(input.multiCodes) ·
//   재고 자동 갱신(로케이션추천 재고기록, 스위치 ezStockWrite.more)은 more 항목 안에 stock·ezAt 을 쓴다(more 에 stock2f 는 없다).
//   화면 업로드는 more 를 moreItem 네 칸으로 다시 써 ezAt 을 지운다(파일 기준으로 돌아감 — 대표의 ezAt 과 같은 규칙).
// 규칙: 대표가 빈 자리에 more 만 남기지 않는다(빈칸·선지정·추천 판정이 대표 칸을 본다).

export const MORE_FIELDS = ['code', 'name', 'option', 'stock'];
/** ZONE 문서 크기 상한(Firestore 1MB 보다 여유 있게) — 넘으면 more 를 뒤에서부터 잘라 낸다 */
export const ZONE_SOFT_LIMIT = 900 * 1024;

const s = (v) => (v == null ? '' : String(v)).trim();

/** more 한 칸 — 정해진 네 칸만, 글자로 */
export function moreItem(p) {
    const o = p || {};
    return { code: s(o.code), name: s(o.name), option: s(o.option), stock: s(o.stock) || '0' };
}

/** 저장된 more → 깨끗한 배열(배열이 아니면 []), 코드 없는 칸은 버린다. ezAt(서버가 쓴 이지어드민 재고 시각 ms)은 유한한 숫자일 때만 남긴다 */
export function moreOf(slot) {
    const m = slot && slot.more;
    return Array.isArray(m) ? m.filter(x => x && s(x.code)).map(x => {
        const o = moreItem(x);
        const ez = x.ezAt;
        if (typeof ez === 'number' && Number.isFinite(ez)) o.ezAt = ez;
        return o;
    }) : [];
}

/** 저장된 more 에 서버가 쓴 이지어드민 재고(ezAt)가 있나 — 업로드가 그대로인 자리를 건너뛰지 않게(ezAt 을 지워야 하므로) */
export function moreHasEz(v) {
    return Array.isArray(v) && v.some(x => x && typeof x.ezAt === 'number' && Number.isFinite(x.ezAt));
}

/** 비교용 고정 글자 — 칸 순서와 무관. 빈 배열·없음·deleteField 등은 '' */
export function moreKey(v) {
    if (!Array.isArray(v) || !v.length) return '';
    return JSON.stringify(v.map(x => MORE_FIELDS.map(k => s(x && x[k]))));
}

/** 같은 업로드에서 이 자리에 이미 상품이 들어갔을 때 새 상품을 대표로 올린다.
 *  prev = 지금 대표 { code,name,option,stock }, more = 지금 more 배열, next = 새 상품.
 *  반환 { more } — 새 대표 코드와 같은 칸은 more 에서 빼고, 앞 대표(코드가 다를 때)는 more 끝에 붙인다(엑셀 순서 유지). */
export function pushPrev(prev, more, next) {
    const nc = s(next && next.code);
    const pc = s(prev && prev.code);
    let out = (Array.isArray(more) ? more : []).map(moreItem).filter(x => x.code && x.code !== nc);
    if (pc && pc !== nc) {
        out = out.filter(x => x.code !== pc);
        out.push(moreItem(prev));
    }
    return { more: out };
}

/** 데이터 리스트 줄 펼치기 — 자리마다 대표 줄 + more 줄(같은 자리 아래).
 *  펼친 줄 = 자리 칸(id·dong·pos·category·angleSize 등)을 이어받고 상품 칸만 바꾼 사본: __sub: true, __parentId, 지정 표시 없음, 원본 열 비움.
 *  more 항목에 ezAt 이 있으면 줄에도 이어 준다(재고 '자동' 표식). */
export function expandRows(locs) {
    const out = [];
    (Array.isArray(locs) ? locs : []).forEach(loc => {
        if (!loc) return;
        const more = moreOf(loc);
        out.push(more.length ? { ...loc, __moreCount: more.length } : loc);
        more.forEach((m, i) => {
            out.push({
                id: loc.id, dong: loc.dong, pos: loc.pos, category: loc.category, angleSize: loc.angleSize,
                code: m.code, name: m.name, option: m.option, stock: m.stock, stock2f: '0',
                rawData: {}, __sub: true, __subIdx: i, __parentId: loc.id,
                ...(m.ezAt != null ? { ezAt: m.ezAt } : {}),
            });
        });
    });
    return out;
}

/** 데이터 리스트 접기(2026-12-04) — 같은 자리 상품 줄(__sub)은 대표 줄을 펼친 자리(open: Set 자리id)만 보인다.
 *  대표 줄이 목록에 없는 줄(필터로 대표만 빠짐)과 showAll(머리줄 검색 중 — 찾은 줄을 숨기지 않게)은 그대로 둔다. 원본 배열은 안 바꾼다. */
export function collapseMore(rows, open, showAll = false) {
    const list = Array.isArray(rows) ? rows : [];
    if (showAll) return list;
    const mains = new Set(list.filter(r => r && !r.__sub).map(r => r.id));
    return list.filter(r => !r || !r.__sub || !mains.has(r.__parentId) || !!(open && open.has(r.__parentId)));
}

/** 엑셀 받기 순서 — 같은 자리 줄을 한데 모아(그 자리가 처음 나온 곳에) more 먼저(저장 순서), 대표 마지막.
 *  받은 파일을 그대로 다시 올리면 대표·more 순서가 같다(정렬로 같은 자리 줄이 흩어져 있어도). */
export function downloadOrder(rows) {
    const groups = new Map();
    (Array.isArray(rows) ? rows : []).forEach(r => {
        if (!r) return;
        const id = r.__sub ? r.__parentId : r.id;
        if (!groups.has(id)) groups.set(id, { subs: [], main: [] });
        (r.__sub ? groups.get(id).subs : groups.get(id).main).push(r);
    });
    const out = [];
    groups.forEach(g => {
        g.subs.sort((a, b) => (a.__subIdx || 0) - (b.__subIdx || 0));
        out.push(...g.subs, ...g.main);
    });
    return out;
}

/** ZONE 문서 크기 가드. zoneSlots = { 자리id: 저장될 칸 객체 }(이번에 쓰지 않는 자리는 지금 값).
 *  넘으면 more 가 가장 긴 자리부터 끝 칸을 하나씩 잘라 낸다. 반환 { trimmed: { 자리id: 잘라 낸 수 }, dropped: 총 수 } — zoneSlots 를 바꾼다. */
export function fitZone(zoneSlots, limit = ZONE_SOFT_LIMIT) {
    // 어림값 — Firestore 값(Timestamp·deleteField 등 클래스 객체)은 작은 수로 친다. 칸 이름·값의 UTF-8 바이트 + 10% 여유
    const plain = (v) => !v || typeof v !== 'object' || Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null;
    const enc = new TextEncoder();   // Firestore 는 UTF-8 바이트로 센다(한글 3바이트)
    const size = () => enc.encode(JSON.stringify(zoneSlots, (k, v) => (plain(v) ? v : 0))).length * 1.1;
    const trimmed = {};
    let dropped = 0;
    let cur = size();
    while (cur > limit) {
        let best = null;
        for (const id of Object.keys(zoneSlots)) {
            const m = zoneSlots[id] && zoneSlots[id].more;
            if (Array.isArray(m) && m.length && (!best || m.length > zoneSlots[best].more.length)) best = id;
        }
        if (!best) break;
        zoneSlots[best].more = zoneSlots[best].more.slice(0, -1);
        trimmed[best] = (trimmed[best] || 0) + 1;
        dropped++;
        cur = size();
    }
    return { trimmed, dropped };
}
