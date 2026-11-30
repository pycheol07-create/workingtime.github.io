// === js/lib/mibal2-bar.js ===
// 부족수량관리(신규, live) '오늘 작업' 줄 — [줄 편집](각자 PC 에서 줄에 둘 버튼·순서). 2026-11-10 사용자 요청, 2026-11-13 고정 배치로 정리.
// 순수 함수만(시험 tests/mibal2-bar.test.js). 화면은 js/china-mibal2-bar.js.
//   · 버튼은 id 로만 다룬다. 고를 수 있는 버튼(available) = 화면이 줄·[파일·기록 ▾] 메뉴에 둔 버튼(DOM 순서) — 여기에 id 를 박지 않는다
//   · 기본 배치(defaults) = 화면이 처음 줄에 둔 버튼(입고용 파일 받기·스캐너에 반영·작업 마감). 줄에 없는 버튼은 메뉴에 있다
//   · 저장은 그 PC 브라우저(localStorage BAR_KEY) — 서버에 저장하지 않는다. 못 읽으면 기본 배치
//   · 2026-11-13 키를 바꿨다 — 예전 키(OLD_BAR_KEYS, 버튼 전부가 한 줄이던 때의 배치)는 읽지 않는다(새 배치를 깨뜨리지 않게)
//   · 저장 뒤 새로 생긴 버튼(known 에 없던 것)은 기본 배치에 있는 것만 줄에 넣는다 — 기본 배치에서 뒤에 오는 버튼 앞(없으면 끝). 나머지는 메뉴(새 기능이 숨지 않게)
//   · 관리자 전용(adminOnly)은 관리자가 아니면 줄·메뉴 어디에도 없다

export const BAR_KEY = 'mibal2.workRow';
export const OLD_BAR_KEYS = ['mibal2.scanBar'];

const uniq = (a) => [...new Set((Array.isArray(a) ? a : []).map(String))];
/** 이 사람이 볼 수 있는 버튼(순서 그대로) */
export const visibleIds = (available, { isAdmin = false, adminOnly = [] } = {}) =>
    uniq(available).filter(id => isAdmin || !adminOnly.includes(id));

/** 기본 배치 — defaults 가 없으면 볼 수 있는 버튼 전부(예전 동작) */
export const defaultRow = (available, opt, defaults) => {
    const vis = visibleIds(available, opt);
    return defaults === undefined ? vis : uniq(defaults).filter(id => vis.includes(id));
};

/**
 * 저장값 → 줄에 둘 버튼(순서). raw = localStorage 글자(없으면 null)
 * 저장 모양 { v: 1, f?: 1, row: [id], known: [id] } — fixes 는 f 없는 저장값에만(위 설명)
 */
export function rowFromStorage(raw, available, opt, defaults, fixes) {
    const vis = visibleIds(available, opt);
    const def = defaultRow(available, opt, defaults);
    if (raw == null) return def;
    let v = null;
    try { v = JSON.parse(raw); } catch (e) { return def; }
    if (!v || v.v !== 1 || !Array.isArray(v.row)) return def;
    const known = new Set(Array.isArray(v.known) ? v.known.map(String) : []);
    const row = uniq(v.row).filter(id => vis.includes(id));
    // 저장 뒤 생긴 버튼(기본 배치 것만) — 기본 배치에서 그 뒤에 오는 버튼 바로 앞에 넣는다(없으면 끝).
    //   예: 저장 [파일·반영·마감] + 새 [중간 저장](기본 = 파일·반영·중간 저장·마감) → 마감 앞(2026-11-30 — 예전엔 끝에 붙어 마감 뒤로 갔다)
    def.forEach((id, k) => {
        if (known.has(id) || row.includes(id)) return;
        const next = def.slice(k + 1).find(x => row.includes(x));
        if (next === undefined) row.push(id); else row.splice(row.indexOf(next), 0, id);
    });
    // 한 번 고치기(fixes = [[a, b]]) — 고치기 전 저장값(f 없음)에서 a 가 b 바로 뒤면 b 앞으로.
    //   11/27~11/30 사이 [줄 편집] 창을 닫아 '마감 뒤 중간 저장' 이 저장된 PC 용(2026-11-30). 사용자가 다른 자리에 둔 것은 건드리지 않는다
    if (!(v.f >= 1)) (Array.isArray(fixes) ? fixes : []).forEach(([a, b]) => {
        const i = row.indexOf(a), j = row.indexOf(b);
        if (i >= 0 && j >= 0 && i === j + 1) { row.splice(i, 1); row.splice(j, 0, a); }
    });
    return row;
}

/** 저장 글자 — known 은 지금 볼 수 있는 버튼 전부(관리자 전용은 관리자 PC 에서만 들어감) */
export const serializeRow = (row, available, opt) => {
    const vis = visibleIds(available, opt);
    return JSON.stringify({ v: 1, f: 1, row: uniq(row).filter(id => vis.includes(id)), known: vis });   // f = 한 번 고치기(fixes) 끝남
};

/** 줄에 넣기(끝에)·빼기 */
export function toggleRow(row, id, on, available, opt) {
    const vis = visibleIds(available, opt);
    const r = uniq(row).filter(x => vis.includes(x));
    if (!vis.includes(id)) return r;                       // 모르는·볼 수 없는 버튼은 그대로
    if (!on) return r.filter(x => x !== id);
    return r.includes(id) ? r : [...r, id];
}

/** 한 칸 앞(-1)·뒤(+1)로 — 끝이면 그대로 */
export function moveRow(row, id, dir) {
    const r = uniq(row);
    const i = r.indexOf(id), j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= r.length) return r;
    [r[i], r[j]] = [r[j], r[i]];
    return r;
}

/** 편집 창 목록 — 줄에 있는 것(줄 순서) 다음에 줄에 없는 것(원래 순서). [{ id, on }] */
export const editList = (row, available, opt) => {
    const vis = visibleIds(available, opt);
    const r = uniq(row).filter(id => vis.includes(id));
    return [...r.map(id => ({ id, on: true })), ...vis.filter(id => !r.includes(id)).map(id => ({ id, on: false }))];
};

/** [파일·기록 ▾] 메뉴 — 볼 수 있는 버튼 중 줄에 없는 것(원래 순서) */
export const menuIds = (row, available, opt) => {
    const r = uniq(row);
    return visibleIds(available, opt).filter(id => !r.includes(id));
};
