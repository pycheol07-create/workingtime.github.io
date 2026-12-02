// === js/app-listeners.js ===

import { setupMainScreenListeners } from './listeners-main.js?v=dcc5840b20f5-45cebbd8';
import { setupHistoryModalListeners } from './listeners-history.js?v=307e6b281afd-b5a2071e';
import { setupGeneralModalListeners } from './listeners-modals.js?v=0a09f1c402a8-6b98da4f';
import { setupConfirmationModalListeners } from './listeners-modals-confirm.js?v=c8159052167d-41773993';
import { setupFormModalListeners } from './listeners-modals-form.js?v=dcc5840b20f5-11e89e07';
import { setupAuthListeners } from './listeners-auth.js?v=369fa75e0520-b7f394a4';
// ✅ [신규] 분리된 메인 현황판 리스너 임포트
import { setupMainBoardListeners } from './listeners-main-board.js?v=dcc5840b20f5-b4b5f222';
// ✅ [신규] 전량 검수 리스너 임포트
import { setupTotalInspectionListeners } from './listeners-form-total-inspection.js?v=d40e09b3e50b-d308cb1b';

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