// === js/lib/return-scan.js — 교환반품 스캔(return-scan.html, 2026-12-14) 순수 함수 ===
// 입고·불량은 따로 하는 일이 아니라 순서의 차이라(사용자 요청) 한 화면에서 쓴다(2026-12-14 [입고]/[불량] 칸 → 2026-12-21 입고 하나).
//   모드 정하기: 주소 ?mode= > 이 기기에 마지막으로 고른 것(localStorage 'returnScan.mode') > 입고.
//   옛 주소(return-intake.html·return-defect.html)는 이동 전용 — 주소 뒤(?·#)를 그대로 두고 mode 만 붙인다(?emu=1 시험 주소가 깨지지 않게).
//   2026-12-21 입고·불량 합치기: [불량] 칸을 없앴다 — 입고에서 상품을 찍으면 바로 정상/불량 사유를 고른다. 모드는 입고 하나.
//   옛 주소 ?mode=defect·기기에 남은 저장값 'defect' 는 입고로 연다(isMode 가 아니라 기본값).
// 시험 tests/return-scan.test.js.

export const MODES = Object.freeze(['intake']);
export const DEFAULT_MODE = 'intake';
export const MODE_KEY = 'returnScan.mode';
export const MODE_LABEL = Object.freeze({ intake: '입고', defect: '불량' });
export const PAGE_FILE = 'return-scan.html';
export const LEGACY_PAGES = Object.freeze({ 'return-intake.html': 'intake', 'return-defect.html': 'intake' });   // 옛 불량 주소도 입고로(2026-12-21)

export const isMode = (m) => MODES.includes(m);

/** 주소 검색 글자(?a=1&mode=defect)·저장값 → 모드. 주소가 먼저, 이상한 값은 건너뛴다 */
export function modeFrom(search, stored) {
    let q = '';
    try { q = new URLSearchParams(String(search || '')).get('mode') || ''; } catch (_) { q = ''; }
    if (isMode(q)) return q;
    const s = String(stored || '');
    return isMode(s) ? s : DEFAULT_MODE;
}

/** 검색 글자에 mode 만 바꿔 넣기(다른 값·순서는 그대로) → '?…' */
export function searchWithMode(search, mode) {
    let p;
    try { p = new URLSearchParams(String(search || '')); } catch (_) { p = new URLSearchParams(); }
    p.set('mode', isMode(mode) ? mode : DEFAULT_MODE);
    return '?' + p.toString();
}

/** 옛 주소 → 새 주소(상대경로). search·hash 를 지키고 mode 를 붙인다 */
export function legacyTarget(mode, search = '', hash = '') {
    const h = String(hash || '');
    return PAGE_FILE + searchWithMode(search, mode) + (h && h !== '#' ? (h.startsWith('#') ? h : '#' + h) : '');
}

/** 탭 제목 */
export const pageTitle = (mode) => `${MODE_LABEL[isMode(mode) ? mode : DEFAULT_MODE]} — 교환반품 스캔`;

/** 입고 칸 표시(작성 중·읽는 중·사진 올리는 중) — 송장·이름 없이 참거짓만 받는다 */
export function intakeBadge(state) {
    const s = state || {};
    if (s.busy) return '읽는 중';
    if (s.dirty) return '작성 중';
    if (s.up) return '사진 올리는 중';
    return '';
}

/** 화면 모듈 불러오기 실패 뒤 안내 — 'retry'([다시 누르기] 한 번) | 'reload'(새로고침 필요, 2026-12-14 리뷰)
 *  실패한 모듈 주소는 브라우저가 기억해 같은 탭에서 다시 불러도 또 실패하기 쉽다.
 *  처음 연 모드가 실패하면 바로 새로고침(권한 확인 가림막이 화면을 덮는다), 다른 모드는 두 번째 실패부터. */
export function failKind(fails, initial) {
    return initial || Number(fails) >= 2 ? 'reload' : 'retry';
}

/** 실패 안내 글자 */
export function failText(mode, kind) {
    const label = MODE_LABEL[isMode(mode) ? mode : DEFAULT_MODE];
    return kind === 'reload'
        ? `새로고침 필요 — ${label} 화면을 불러오지 못했습니다. [새로고침]을 눌러 주세요.`
        : `연결 필요 — ${label} 화면을 불러오지 못했습니다. 다시 누르세요.`;
}

/** 새로고침 전 확인 글자 — 입고가 작성 중(또는 읽는·저장 중)이거나 사진이 아직 올라가는 중이면 묻는다. [확인] = 새로고침, [취소] = 그대로. 묻지 않으면 '' */
export function reloadAsk(state) {
    const s = state || {};
    const lose = [s.dirty || s.busy ? '입고 작성 중인 건이 사라집니다.' : '',
        s.up ? '입고 사진이 아직 올라가는 중입니다 — 새로고침하면 그 사진은 저장되지 않습니다(기록은 저장됨).' : ''].filter(Boolean);
    return lose.length
        ? `${lose.join('\n')} 그래도 새로고침할까요?\n(취소를 누르면 그대로 두고 먼저 마칠 수 있습니다.)`
        : '';
}
