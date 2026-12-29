// === js/return-nas-save.js ===
// 데이터 관리 '교환반품 입고 이력'의 [NAS 업로드](2026-12-29) — 누를 때만 올린다. 화면은 요청만 남기고(ReturnNasSave/request {v, at, email, from, to}),
//   사무실 PC 의 앱\반품입고저장\저장.py(예약작업 반품입고저장, 1분마다 요청 확인)가 박스별 엑셀을 NAS 에 넣은 뒤 결과를 ReturnNasSave/status 에 쓴다. 문구는 js/lib/nas-save.js.
//   올리는 것은 고른 기간 전체(필터·찾기와 무관). 같은 날짜를 다시 눌러도 된다 — 바뀐 박스와 없어진 파일만 다시 쓴다.
import { doc, onSnapshot, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { nasView, blocked, rangeText, mergeRange } from './lib/nas-save.js?v=f075d372a80d-8e808c57';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';

const COL = 'ReturnNasSave';
const msOf = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0);
const reqOf = (d) => d && { at: msOf(d.at), from: String(d.from || ''), to: String(d.to || '') };
const stOf = (d) => d && { reqAt: msOf(d.reqAt), at: msOf(d.at), ok: d.ok === true, warn: d.warn === true, msg: String(d.msg || '') };
let owner = '', stops = [], req = null, st = null, readErr = false, sending = false;

/** 단추(#rih-nas)·결과 글(#rih-nas-msg)을 다시 칠한다 — 도구줄을 그릴 때마다 부른다. data-off = 화면이 바빠서 못 누름 */
export function paintNas() {
    const btn = document.getElementById('rih-nas'), el = document.getElementById('rih-nas-msg');
    if (!btn || !el) return;
    const v = nasView({ req, st, readErr, sending }, Date.now());
    btn.disabled = v.busy || btn.dataset.off === '1';
    btn.textContent = v.busy ? 'NAS에 올리는 중…' : 'NAS 업로드';
    el.textContent = v.text;
    el.className = `text-xs ${v.tone === 'risk' ? 'text-red-600 font-bold' : v.tone === 'warn' ? 'text-amber-700 font-bold' : 'text-gray-500'}`;
}
export function stopNas() {
    stops.forEach(f => f());
    stops = []; owner = ''; req = st = null; readErr = sending = false;
}
export function watchNas(db, uid) {
    if (owner !== uid || readErr) {
        stopNas();
        owner = uid;
        const see = (id, put) => onSnapshot(doc(db, COL, id), (s) => {
            if (owner !== uid) return;
            put(s.exists() ? s.data({ serverTimestamps: 'estimate' }) : null);
            paintNas();
        }, (e) => { console.warn('[교환반품 입고 이력] NAS 업로드 상태 읽기 실패:', (e && e.code) || 'unknown'); if (owner === uid) { readErr = true; paintNas(); } });
        stops = [see('request', (d) => { req = reqOf(d); }), see('status', (d) => { st = stOf(d); })];
    }
    paintNas();
}
/** 요청 남기기 — transaction 이라 끊겼을 때 쌓였다가 나중에 저절로 올라가지 않는다. 다른 요청을 처리하는 중이면 덮지 않는다. → '' | 안내 글 */
export async function sendNas(db, email, from, to) {
    if (sending) return '';
    const mine = owner;
    sending = true;
    paintNas();
    try {
        return await withTimeout(runTransaction(db, async (tx) => {
            const ref = doc(db, COL, 'request'), a = await tx.get(ref), b = await tx.get(doc(db, COL, 'status'));
            const now = reqOf(a.exists() ? a.data() : null), last = stOf(b.exists() ? b.data() : null);
            if (blocked(now, last, Date.now())) return `지금 ${rangeText(now.from, now.to)} 기록을 올리는 중입니다. 끝난 뒤 다시 눌러 주세요.`;
            tx.set(ref, { v: 1, at: serverTimestamp(), email, ...mergeRange(now, last, from, to) });
            return '';
        }), 15000, 'NAS 업로드 요청');
    } catch (e) {
        const c = (e && (e.code || e.name)) || 'unknown';
        console.warn('[교환반품 입고 이력] NAS 업로드 요청 실패:', c);
        return c === 'permission-denied' ? 'NAS에 올릴 권한이 없습니다.' : '요청하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.';
    } finally { if (owner === mine) { sending = false; paintNas(); } }
}
setInterval(paintNas, 15000);      // 응답이 늦으면 문구를 바꾼다
