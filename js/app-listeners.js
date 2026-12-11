// === js/app-listeners.js ===

import { setupMainScreenListeners } from './listeners-main.js?v=adaf13b691e6-45cebbd8';
import { setupHistoryModalListeners } from './listeners-history.js?v=b821a6d9441d-b5a2071e';
import { setupGeneralModalListeners } from './listeners-modals.js?v=974e82263d13-6b98da4f';
import { setupConfirmationModalListeners } from './listeners-modals-confirm.js?v=a1f5af9aa211-41773993';
import { setupFormModalListeners } from './listeners-modals-form.js?v=adaf13b691e6-11e89e07';
import { setupAuthListeners } from './listeners-auth.js?v=27e41350f679-b7f394a4';
// ✅ [신규] 분리된 메인 현황판 리스너 임포트
import { setupMainBoardListeners } from './listeners-main-board.js?v=adaf13b691e6-a78d5622';
// ✅ [신규] 전량 검수 리스너 임포트
import { setupTotalInspectionListeners } from './listeners-form-total-inspection.js?v=23aeca1d9898-34687bd4';
// 상품재작업 매니저(2026-12-03)
import { setupReworkListeners } from './listeners-form-rework.js?v=01238069fee7-3f8ea5e5';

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