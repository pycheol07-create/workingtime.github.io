// === js/history-excel.js ===

// 여러 모듈로 쪼개진 엑셀/PDF 내보내기 기능들을 
// 기존 다른 파일에서 그대로 import 할 수 있도록 모아서 다시 export 합니다 (Facade Pattern).

export * from './history-excel-inspection.js?v=fa540a5b07b4-ce806980';
export * from './history-excel-work.js?v=6d4668b6fd88-1f3f2cff';
export * from './history-excel-attendance.js?v=c398b5534170-be539cf0';
export * from './history-excel-reports.js?v=c75078ca0db5-5b4263f1';

// 유틸리티 파일에서는 PDF 변환 함수만 외부에서 사용할 수 있게 내보냅니다.
export { downloadContentAsPdf } from './history-excel-utils.js?v=c55bbbc343d1-e14ce92c';