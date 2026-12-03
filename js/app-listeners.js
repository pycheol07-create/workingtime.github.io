// === js/app-listeners.js ===

import { setupMainScreenListeners } from './listeners-main.js?v=e86b1b3ec9f4-45cebbd8';
import { setupHistoryModalListeners } from './listeners-history.js?v=5e4111f09ae6-b5a2071e';
import { setupGeneralModalListeners } from './listeners-modals.js?v=0967b67ad98e-6b98da4f';
import { setupConfirmationModalListeners } from './listeners-modals-confirm.js?v=b62af63c5eb2-41773993';
import { setupFormModalListeners } from './listeners-modals-form.js?v=e86b1b3ec9f4-11e89e07';
import { setupAuthListeners } from './listeners-auth.js?v=d77b27aef0a7-b7f394a4';
// ✅ [신규] 분리된 메인 현황판 리스너 임포트
import { setupMainBoardListeners } from './listeners-main-board.js?v=e86b1b3ec9f4-b4b5f222';
// ✅ [신규] 전량 검수 리스너 임포트
import { setupTotalInspectionListeners } from './listeners-form-total-inspection.js?v=6292c4e33bb9-ad35ecf4';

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