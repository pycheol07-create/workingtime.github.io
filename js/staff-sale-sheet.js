// === js/staff-sale-sheet.js ===
// 데이터 관리 '직원출고 이력'의 [구글 시트로 보내기](2026-12-28) — 누를 때만 보낸다. 화면은 요청만 남기고(StaffSaleSheet/request),
//   자동화 PC 의 앱\직원출고시트\전송.py(1분마다 요청 확인)가 시트에 넣은 뒤 결과를 StaffSaleSheet/status 에 쓴다. 문구 판정은 js/lib/staff-sale.js sheetView.
//   보내는 것은 언제나 전체 기록이다(화면의 기간·필터와 무관). 담당자(dash.staffSale)만 — 부르는 쪽(ui-history-staff-sale.js)이 단추를 그릴지 정한다.
import { doc, onSnapshot, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { sheetView } from './lib/staff-sale.js?v=49d12bbdc0f4-333f40b6';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';

const msOf = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0);
let owner = null, stops = [], req = null, st = null, readErr = false, sending = false;

export function paintSheet() {
    const btn = document.getElementById('rss-sheet'), el = document.getElementById('rss-sheet-msg'), a = document.getElementById('rss-sheet-link');
    if (!btn || !el || !a) return;
    const v = sheetView({ req, st, readErr, sending }, Date.now());
    btn.disabled = v.busy;
    btn.textContent = v.busy ? '보내는 중…' : '구글 시트로 보내기';
    el.textContent = v.text;
    el.className = `text-xs ${v.tone === 'risk' ? 'text-red-600 font-bold' : v.tone === 'warn' ? 'text-amber-700 font-bold' : 'text-gray-500'}`;
    const url = st && /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+$/.test(st.url) ? st.url : '';
    a.hidden = !url;
    if (url) a.href = url;
}
export function watchSheet(db, uid) {
    if (owner !== uid || readErr) {
        stops.forEach(f => f());
        owner = uid; req = st = null; readErr = sending = false;
        const see = (id, put) => onSnapshot(doc(db, 'StaffSaleSheet', id), (s) => {
            if (owner !== uid) return;
            put(s.exists() ? s.data({ serverTimestamps: 'estimate' }) : null);
            paintSheet();
        }, (e) => { console.warn('[직원출고 이력] 시트 전송 상태 읽기 실패:', (e && e.code) || 'unknown'); if (owner === uid) { readErr = true; paintSheet(); } });
        stops = [see('request', (d) => { req = d && { at: msOf(d.at) }; }),
            see('status', (d) => { st = d && { reqAt: msOf(d.reqAt), at: msOf(d.at), ok: d.ok === true, warn: d.warn === true, msg: String(d.msg || ''), url: String(d.url || '') }; })];
    }
    paintSheet();
}
/** 요청 남기기 — transaction 이라 끊겼을 때 쌓였다가 나중에 저절로 보내지지 않는다. → '' | 실패 안내 */
export async function sendSheet(db, email) {
    if (sending) return '';
    sending = true;
    paintSheet();
    try {
        await withTimeout(runTransaction(db, async (tx) => {
            const ref = doc(db, 'StaffSaleSheet', 'request');
            await tx.get(ref);
            tx.set(ref, { v: 1, at: serverTimestamp(), email });
        }), 15000, '시트 전송 요청');
        return '';
    } catch (e) {
        const c = (e && (e.code || e.name)) || 'unknown';
        console.warn('[직원출고 이력] 시트 전송 요청 실패:', c);
        return c === 'permission-denied' ? '구글 시트로 보낼 권한이 없습니다.' : '요청하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.';
    } finally { sending = false; paintSheet(); }
}
setInterval(paintSheet, 15000);      // 응답이 늦으면 문구를 바꾼다
