// === js/app-listeners.js ===

import { setupMainScreenListeners } from './listeners-main.js?v=f267ad5f51b2-45cebbd8';
import { setupHistoryModalListeners } from './listeners-history.js?v=64846d85c5c9-b5a2071e';
import { setupGeneralModalListeners } from './listeners-modals.js?v=974e82263d13-6b98da4f';
import { setupConfirmationModalListeners } from './listeners-modals-confirm.js?v=a70c1202eee1-41773993';
import { setupFormModalListeners } from './listeners-modals-form.js?v=f267ad5f51b2-11e89e07';
import { setupAuthListeners } from './listeners-auth.js?v=27e41350f679-b7f394a4';
// ✅ [신규] 분리된 메인 현황판 리스너 임포트
import { setupMainBoardListeners } from './listeners-main-board.js?v=f267ad5f51b2-a8a7be56';
// ✅ [신규] 전량 검수 리스너 임포트
import { setupTotalInspectionListeners } from './listeners-form-total-inspection.js?v=4a4d3e269d3b-34687bd4';
// 상품재작업 매니저(2026-12-03)
import { setupReworkListeners } from './listeners-form-rework.js?v=5c9e12843eee-3f8ea5e5';

export function initializeAppListeners() {
    setupMainScreenListeners(); // (출퇴근, 하단 로그, 메뉴 등)
    setupHistoryModalListeners();
    setupGeneralModalListeners(); // (공통 닫기 버튼)
    setupConfirmationModalListeners();
    setupFormModalListeners();
    setupAuthListeners();
    setupMainBoardListeners(); // ✅ [신규] 메인 현황판 리스너 호출
    setupTotalInspectionListeners(); // ✅ [신규] 전량 검수 리스너 호출
    setupReworkListeners(); // 상품재작업 매니저
}