// === js/app-listeners.js ===

import { setupMainScreenListeners } from './listeners-main.js?v=81fd94a4add6-55e9c40a';
import { setupHistoryModalListeners } from './listeners-history.js?v=ec17979b79f7-39640069';
import { setupGeneralModalListeners } from './listeners-modals.js?v=0a09f1c402a8-6b98da4f';
import { setupConfirmationModalListeners } from './listeners-modals-confirm.js?v=a8321edc4529-d6a40e96';
import { setupFormModalListeners } from './listeners-modals-form.js?v=81fd94a4add6-11e89e07';
import { setupAuthListeners } from './listeners-auth.js?v=369fa75e0520-b7f394a4';
// ✅ [신규] 분리된 메인 현황판 리스너 임포트
import { setupMainBoardListeners } from './listeners-main-board.js?v=81fd94a4add6-b4b5f222';
// ✅ [신규] 전량 검수 리스너 임포트
import { setupTotalInspectionListeners } from './listeners-form-total-inspection.js?v=7f81aa1ce8f2-d308cb1b';

export function initializeAppListeners() {
    setupMainScreenListeners(); // (출퇴근, 하단 로그, 메뉴 등)
    setupHistoryModalListeners();
    setupGeneralModalListeners(); // (공통 닫기 버튼)
    setupConfirmationModalListeners();
    setupFormModalListeners();
    setupAuthListeners();
    setupMainBoardListeners(); // ✅ [신규] 메인 현황판 리스너 호출
    setupTotalInspectionListeners(); // ✅ [신규] 전량 검수 리스너 호출
}