// === js/history-perm.js ===
// 데이터 관리(history.html) 안쪽 권한 판정 한 곳 (2026-12-01 — 관리자가 아니어도 data.view 가 있으면 들어온다).
//   화면 = js/history-sections.js sectionAllowed · 운영 리포트 탭 = js/lib/ops-report-route.js · 금액 = canMoney(D1).
//   쓰기 버튼은 그릴 때 숨기고(histCan) 쓰기 함수 앞에서 한 번 더 막는다(histEditOk / histAdminOk) — 둘 다 해야 한다.
//   ⚠️ 화면 문지기다. 데이터는 firestore.rules 가 지킨다(history 쓰기는 로그인 전원 — 실수 방지용).
//   ⚠️ 안내는 토스트로만(role="dialog"·data-act 금지 — 업무마감봇·업무예상알림 선택자).
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { can } from './lib/perm.js?v=4fb933156899-7ac181cd';
import { currentPerm, denyNotice, pendingNotice } from './feature-gate.js?v=0a46999e5fad-cda21766';
import { canMoney } from './lib/ops-report-route.js?v=f4cd75f93783-fc575c46';
import { showToast } from './utils.js?v=65bb3512764f-e315797c';

// 판정 — page-gate(window.__perm) 먼저, 없으면 app.js 가 넣은 State.appState.perm(history.html 은 이것이 있어야 화면을 그린다)
export const histPerm = () => currentPerm() || (State.appState && State.appState.perm) || null;
export const histCan = (id) => can(histPerm(), id);
export const histIsAdmin = () => !!(State.appState && State.appState.currentUserRole === 'admin');
/** 급여·인건비 금액을 보이나(D1) — 관리자 + data.reports. 아니면 그 칸은 '—'. */
export const moneyOk = () => canMoney(histCan, histIsAdmin());
export const MONEY_DASH = '—';

/** 쓰기 동작 앞 — 기능이 있으면 true, 없으면 안내(판정 전이면 '확인 중')하고 false. quiet = 자동 동작(안내 없이 건너뜀). */
export function histEditOk(id, { quiet = false } = {}) {
    if (histCan(id)) return true;
    if (!quiet) { if (histPerm()) denyNotice(id); else pendingNotice(); }
    return false;
}

/** 관리자만 하는 동작(경영지표 저장·환율 채우기·총 연차 저장) 앞 — 관리자면 true, 아니면 안내하고 false. */
export function histAdminOk({ quiet = false } = {}) {
    if (histIsAdmin()) return true;
    if (!quiet) showToast('관리자만 할 수 있습니다.', true);
    return false;
}
