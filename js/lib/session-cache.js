// === js/lib/session-cache.js ===
// 같은 탭에서 대시보드를 다시 열 때(로케이션관리 등으로 갔다가 돌아올 때) 방금 읽은 자료를 다시 읽지 않게 하는 sessionStorage 사본(2026-11-30, 읽기 요금 줄이기).
//   sessionStorage 는 탭을 닫으면 사라진다. 로그아웃 때는 js/lib/local-caches.js SENSITIVE_SESSION_KEYS 로 지운다(키를 바꾸면 거기도 같이).
//   저장 모양: { v:1, at:저장 시각(ms), day:'YYYY-MM-DD'|'', owner:로그인 uid|'', data }
//   - 나이(ttlMs)가 지났거나, 날짜(day)·계정(owner)이 다르거나, 깨진 JSON 이면 없는 것으로 보고 지운다.
//   - 글자 수가 상한(maxChars, 기본 1,000,000)을 넘으면 저장하지 않는다(다른 사본·Firestore 탭 기록 자리를 지키려고).
// 순수 모듈 — 저장소는 부르는 쪽이 넘긴다(시험: tests/session-cache.test.js). 저장소가 없거나 막혀 있으면 조용히 '없음'.

export const SESSION_CACHE_MAX_CHARS = 1000000;
const VERSION = 1;

/** sessionStorage 를 안전하게 꺼낸다(막힌 환경이면 null) */
export function sessionStore() {
    try { return globalThis.sessionStorage || null; } catch (e) { return null; }
}

export function removeCache(storage, key) {
    if (!storage || !key) return;
    try { storage.removeItem(key); } catch (e) { /* 막힘 */ }
}

/**
 * @param {Storage} storage
 * @param {string} key
 * @param {{ttlMs:number, now?:number, day?:string, owner?:string}} opt
 * @returns {*} 저장해 둔 data, 쓸 수 없으면 null
 */
export function readCache(storage, key, { ttlMs, now = Date.now(), day = '', owner = '' } = {}) {
    if (!storage || !key || !(ttlMs > 0)) return null;
    let raw = null;
    try { raw = storage.getItem(key); } catch (e) { return null; }
    if (raw == null) return null;
    let obj = null;
    try { obj = JSON.parse(raw); } catch (e) { obj = null; }
    const ok = obj && typeof obj === 'object' && obj.v === VERSION
        && typeof obj.at === 'number' && obj.at <= now && now - obj.at <= ttlMs
        && (obj.day || '') === (day || '') && (obj.owner || '') === (owner || '')
        && 'data' in obj;
    if (!ok) { removeCache(storage, key); return null; }
    return obj.data;
}

/**
 * @returns {boolean} 저장했으면 true(상한 초과·저장 실패면 false — 그때는 옛 사본도 지운다)
 */
export function writeCache(storage, key, data, { now = Date.now(), day = '', owner = '', maxChars = SESSION_CACHE_MAX_CHARS } = {}) {
    if (!storage || !key) return false;
    let s = '';
    try { s = JSON.stringify({ v: VERSION, at: now, day: day || '', owner: owner || '', data }); } catch (e) { removeCache(storage, key); return false; }
    if (typeof s !== 'string' || s.length > maxChars) { removeCache(storage, key); return false; }
    try { storage.setItem(key, s); return true; } catch (e) { removeCache(storage, key); return false; }
}
