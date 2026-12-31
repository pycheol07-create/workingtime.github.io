// === js/lib/waybill-scan.js — 교환반품 [입고] 운송장·상품 바코드 가려 받기(2026-12-23) 순수 함수 ===
// 카메라·USB 스캐너 하나로 운송장(숫자 12자리 = 반품 송장번호)과 상품 바코드를 이어 찍는다. 읽은 글자를 어떻게 할지 여기서만 정한다(화면 js/return-intake.js).
//   12자리보다 길거나 글자가 붙은 바코드에서 12자리를 잘라 쓰지 않는다 — 분류코드나 13자리 상품 바코드가 송장번호가 된다.
import { normWaybill } from './return-intake.js?v=64bec2ec4560-8f0b5baf';

export const SEEN_MS = 2500;    // 같은 글자를 다시 받지 않는 시간
export const TWICE_MS = 1000;   // 운송장은 이 안에 같은 번호가 두 번 읽혀야 받는다(긴 바코드가 일부만 읽힌 것을 거름)

export const OTHER_READS = 4;   // 타택배 송장(12자리가 아닌 번호)은 더 여러 번 — CJ 바코드가 잘려 읽히거나 라벨의 다른 바코드가 스친 것을 거름

const str = (v) => (v == null ? '' : String(v));

/** 읽은 글자의 모양만 — '숫자 14자리' · '글자 섞임 9자'. 읽은 값은 안내에 내지 않는다 */
export function codeShape(text) {
    const s = str(text).trim();
    if (!s) return '빈 값';
    const d = s.replace(/[\s-]/g, '');
    return /^\d+$/.test(d) ? `숫자 ${d.length}자리` : `글자 섞임 ${Array.from(s).length}자`;
}

/** 같은 바코드를 비추는 동안 한 번만 — 글자마다 따로 기억한다(운송장과 상품이 한 화면에서 번갈아 읽혀도 두 번 넣지 않게).
 *  seen(글자, 지금, keep) → 방금 본 글자면 true. keep 이면 볼 때마다 시간을 늘린다(비추는 동안 계속 막음) */
export function makeSeen(ms = SEEN_MS) {
    const at = new Map();
    const f = (text, now, keep = false) => {
        for (const [k, t] of at) if (now - t >= ms) at.delete(k);
        const had = at.has(text);
        if (!had || keep) at.set(text, now);
        return had;
    };
    f.drop = (text) => at.delete(text);   // 거절했던 바코드 — 새 건이 되면 계속 비추고 있어도 다시 받게
    f.has = (text, now) => at.has(text) && now - at.get(text) < ms;
    return f;
}
/** 잇따라 n번(보통 두 번) 같은 글자가 읽혔나 — 그 전이면 false */
export function makeTwice(ms = TWICE_MS, n = 2) {
    let last = '', t0 = 0, c = 0;
    return (text, now) => {
        c = text === last && now - t0 <= ms ? c + 1 : 1;
        last = text; t0 = now;
        return c >= n;
    };
}

/**
 * 읽은 숫자 12자리를 어떻게 할까.
 * @param {{ wb:string, cam:boolean, typed:boolean, saving:boolean, editing:boolean, listed:boolean, product:boolean, ret:string, orig:string, items:number, last:string[], had:string, fix:boolean, hand:boolean }} s
 *   wb = 읽은 번호 · cam = 카메라 · typed = 송장 칸에 넣음(고쳐 치는 것일 수 있다) · listed = 택배사 목록에 있음 · product = 상품 바코드와 정확히 같음
 *   ret·orig = 이 건에 정해진 반품·원운송장번호 · items = 넣은 상품 줄 수 · last = 방금 저장한 건의 번호들
 *   had = 이 건에 정했던 번호(칸을 지웠어도) · fix = 지금 번호가 원운송장번호라 라벨 바코드를 찍으라고 안내한 상태에서, 읽은 번호가 그 건의 반품번호일 수 있음 · hand = 이름·원운송장번호를 손으로 넣음
 * @returns {'saving'|'product'|'same'|'edit'|'last'|'take'|'ask'|'saveFirst'|'newFirst'}
 */
export function scanAction(s) {
    if (s.saving) return 'saving';
    if (!s.listed && s.product) return 'product';
    if (s.ret && (s.wb === s.ret || s.wb === s.orig)) return 'same';
    if (s.editing) return 'edit';
    if (s.fix) return s.items || s.hand ? 'ask' : 'take';   // 원번호 하나에 반품이 2건이면 다음 택배의 라벨일 수도 있다 — 넣은 것이 있으면 묻는다
    if (!s.ret && s.items && s.had && s.had !== s.wb) return 'ask';   // 송장 칸만 지우고 다음 운송장을 찍음 — 넣은 상품은 앞 건 것이다
    if (!s.ret) return s.cam && (s.last || []).includes(s.wb) ? 'last' : 'take';   // 저장한 라벨을 아직 비추는 중
    if (s.items) return s.typed ? 'ask' : 'saveFirst';   // 앞 건 상품이 다음 건에 섞이지 않게
    return s.cam ? 'newFirst' : 'take';                  // 한 라벨에 12자리가 둘이면 번호가 계속 뒤바뀐다 — 카메라는 덮지 않는다
}

/**
 * PC 단계 화면의 키 흐름 — USB 스캐너는 글자를 빠르게 치고 Enter 를 누르는 키보드다. 사람이 누른 Enter 와 갈라야 결과 화면의 [확인]이 바코드로 눌리지 않는다.
 *   key(글자, 지금, 결과 화면인가) → 'char' 글자 · 'stray' 결과 화면에서 찍은 바코드의 끝(받지 않음) · 'tail' 스캐너가 붙인 Enter(두 번째 Enter 포함) · 'enter' 사람이 누른 Enter · '' 그 밖
 *   cut(지금) → 지금 끝난 글자가 결과 화면에서 시작된 것인가(닫히는 사이 앞부분이 잘림) — 참이면 버린다
 */
export const BURST_MS = 400;
export function makeGunKeys(gap = BURST_MS) {
    let at = -Infinity, n = 0, stray = -Infinity;
    return {
        key(key, now, inCheck) {
            const near = now - at < gap;
            if (key !== 'Enter' && key.length !== 1) return '';
            at = now;
            if (key !== 'Enter') {
                n = near ? n + 1 : 1;
                if (inCheck || (near && now - stray < gap)) stray = now;
                return 'char';
            }
            const had = near && n > 0;
            n = 0;
            return had && inCheck ? 'stray' : near ? 'tail' : 'enter';
        },
        cut: (now) => now - stray < gap,
    };
}

/** 송장 칸 글자 → 12자리. 번호가 든 칸에 스캐너로 이어 찍어 24자리가 됐으면 뒤 12자리(앞이 지금 번호일 때만) */
export function fieldWaybill(text, ret) {
    const n = normWaybill(text);
    if (n) return n;
    const d = str(text).replace(/[\s-]/g, '');
    return ret && d.length === 24 && d.startsWith(ret) ? normWaybill(d.slice(12)) : '';
}
