// === js/loc-upload-stamp.js ===
// 로케이션관리에 파일을 마지막으로 올린 시각을 다른 화면에도 보여 준다(2026-12-28 — 직원출고 스캔 · 직원출고 이력).
//   읽기: Locations/INFO_CONFIG 구독 하나(로케이션관리 머리줄 '파일 업로드' 와 같은 값·같은 판정 js/lib/ez-stock-view.js uploadStampText). 새로 올리면 열어 둔 화면도 바로 바뀐다.
import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { uploadStampText } from './lib/ez-stock-view.js?v=7c42920a7c61-0e073768';

const COLOR = { ok: '', muted: '', warn: 'var(--c-warn-text, #8A5E28)', risk: 'var(--c-risk-text, #A0525C)' };
let elId = '', owner = null, stop = null, state = 'wait', at = null;

/** 화면을 다시 그린 뒤 부르면 지금 값으로 채운다 */
export function paintLocUpload() {
    const el = document.getElementById(elId);
    if (!el) return;
    const v = uploadStampText(state, at);
    el.textContent = v.text;
    el.title = v.title;
    el.style.color = COLOR[v.tone] || '';
}
/** 마지막 업로드 시각(ms) — 아직 못 읽었으면 0 */
export const locUploadAt = () => Number(at) || 0;
/** id = 글자를 넣을 칸. onChange = 시각이 바뀔 때마다. uid 가 바뀌거나 지난번 읽기가 실패했으면 다시 구독한다 */
export function watchLocUpload(db, id, uid, onChange = null) {
    elId = id;
    if (!stop || owner !== uid) {
        if (stop) stop();
        owner = uid; state = 'wait'; at = null;
        stop = onSnapshot(doc(db, 'Locations', 'INFO_CONFIG'), (s) => {
            if (owner !== uid || (!s.exists() && s.metadata.fromCache)) return;      // 연결 전의 빈 캐시는 '기록 없음'이 아니다
            state = 'ok'; at = s.exists() ? (s.data() || {}).lastDataUpdate : null;
            paintLocUpload();
            if (onChange) onChange();
        }, (e) => {
            console.warn('[로케이션 업로드 시각] 읽기 실패:', (e && e.code) || 'unknown');
            if (owner !== uid) return;
            state = 'fail'; owner = null; stop = null;
            paintLocUpload();
        });
    }
    paintLocUpload();
}
setInterval(paintLocUpload, 10 * 60000);      // 날짜가 바뀌면 '어제' 로
