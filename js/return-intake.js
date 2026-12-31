// === js/return-intake.js — 교환반품 입고 스캔(return-scan.html 의 [입고] 칸, 2026-12-11 1차 · 2026-12-14 한 화면으로) ===
// 교환반품 스캔(return-scan.html, js/return-scan.js)이 [입고]를 처음 고를 때 불러온다. 바꿀 때 leaveMode(카메라만 끔 — 작성 중인 건은 그대로)·
//   돌아올 때 enterMode. 작성 중·저장 중은 'return-scan:state' 이벤트(참거짓만)로 모드 단추에 알린다. 상품 DB 는 불량 칸과 같이 받는다(js/return-catalog.js).
// 박스번호를 정해 두고 건(택배)마다 ① 운송장 바코드(반품 송장번호) → 택배사 반품 목록에서 원운송장번호·보내는분 ② 든 상품을 바코드·검색으로 한 줄씩(수량 ±) ③ [이 건 저장] → 다음 건.
//   카메라는 하나다(#ri-scan): 송장이 비었으면 운송장 차례, 정해졌으면 상품 차례. 읽은 글자를 어떻게 할지는 js/lib/waybill-scan.js scanAction 이 정한다.
//     송장이 정해진 건에 다른 운송장을 찍으면 덮지 않고 먼저 저장하라고 알린다 — 앞 건 상품이 다음 건에 섞이지 않게. 카메라는 송장 없이 상품을 받지 않는다(같은 까닭).
//     USB 스캐너(글자+Enter)는 송장 칸·상품 칸 어디에 찍어도 알맞은 쪽으로 간다. PC 커서: 송장이 정해지면 상품 칸, 저장하면 송장 칸.
//   저장: ReturnParcels/{parcelIdOf(반품 송장번호)}(js/lib/return-intake.js) — wb = 반품 송장번호, owb = 원운송장번호(모르면 '' — 목록이 나중에 오면 데이터 관리가 채움).
//     runTransaction 으로 '없을 때만 만들기'(같은 송장 두 번 못 넣음). 연결이 없으면 transaction 이 안 되므로 '연결 필요'로 멈춘다(대기열에 쌓지 않음).
//   송장을 넣으면 먼저 오늘 목록·서버 문서로 '이미 기록됨(날짜·박스)'을 알리고 멈춘다. 원운송장번호를 송장으로 적은 옛 건이 있으면(pairDup) 저장 전에 한 번 묻는다.
//   2026-12-23 전에는 라벨·반품서 사진의 글자를 폰 안에서 읽었다(사용자 요청으로 뺌) — 그때 줄의 s 'ocr' 은 그대로 보인다.
//   기기에 남기는 것은 박스번호뿐(localStorage 'returnIntake.box') — 송장·이름은 남기지 않는다. 인식 글자는 콘솔에도 찍지 않는다.
//   엑셀 받기는 2026-12-21 사용자 요청으로 이 화면에서 뺐다 — 데이터 관리 '교환반품 입고 이력'(2026-12-22, js/ui-history-intake.js)에서 받는다.
//   2026-12-21 오후 ~ 12-22 에는 불량까지 이 화면에서 적었다(v 2 건) — 다시 [입고]/[불량] 두 칸으로 나눔(사용자 요청). v 2 건은 여기서 못 고친다(MERGED_TEXT).
//   오늘 기록은 처음엔 접혀 있다(합계 한 줄만, 제목을 누르면 펼침 — setListOpen).
//   택배사 반품 목록(2026-12-23): 데이터 관리에서 올린 ReturnCarrierList(이름은 가려져 있음). 원운송장번호는 목록 값이 이기고, 보내는분은 사람이 넣은 이름이 이긴다(senderFill).
//     목록을 못 읽어도 저장은 된다. 목록은 메모리에만, 로그아웃하면 비운다.
//   오늘 목록: 오늘(한국 날짜) 문서를 onSnapshot, 박스별 묶음. 기록 권한이면 같은 날 건을 [수정](송장·날짜는 못 바꿈), 관리자는 [지우기].
//     날짜 칸으로 지난 날짜를 고르면 그날 문서를 한 번만 읽어 보여 준다(view). 오늘 구독은 중복 확인에 쓰므로 계속 둔다.
//   상품 찾기: js/return-defect.js 와 같은 방식(상품 DB ProductCatalog — products-store loadCatalog + lib/insp-manual findCandidates·quickPick).
//   휴대폰 단계 화면(2026-12-23 사용자 요청 — 찍힌 줄 모르겠다): start(박스번호·[스캔 시작]) → scan(카메라) → 결과 확인(#ri-check, 화면 전체) → [확인] → 상품 카메라 → 결과 확인 → [확인] = 저장 → 운송장 카메라.
//     보이는 것만 다르고 건(cur)·저장·중복 확인은 같다. 카메라는 결과 화면 뒤에서 켜진 채이고 그동안 읽은 것은 받지 않는다. [직접 입력]은 form(전체 입력 화면).
//   PC 도 같은 단계 화면(2026-12-24 사용자 요청) — 카메라 대신 스캐너로 찍는 칸(#ri-gun, 커서가 늘 여기로 돌아온다). [카메라로 찍기]를 누르면 카메라도 같이.
//     USB 스캐너의 Enter 가 결과 화면의 [확인]을 누르지 않게 가른다(onPcKey · lib/waybill-scan.js makeGunKeys). 사람이 누른 Enter 는 [확인]이다.
// 권한: 보기 dash.defect · 기록 dash.defectEdit(교환반품 불량 기록과 같은 기능, 규칙도 같음). 지우기는 관리자가 오늘 건만(지난 날짜는 데이터 관리 '교환반품 입고 이력' [선택 삭제], 2026-12-22).
import { initializeFirebase } from './config.js?v=f37aaf429f84-7da08469';
import { setShellContext } from './app-shell-bridge.js?v=46a1a2e45ae0-82102f28';
import { memberNameFor } from './app-shell-data.js?v=fc4259913f0f-220faae5';
import { escapeHtml as esc, showAlert, showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';
import { S as PS } from './products-store.js?v=242b0d96a46a-cc078cfc';
import { ensureCatalog as ensureSharedCatalog } from './return-catalog.js?v=9d3791d6be69-191a38c9';
import { itemFromLoc, rememberItem } from './loc-item-name.js?v=91b4ec341c50-a6a98558';
import { askItemName, askFee, askOrder } from './item-name-ask.js?v=290a5804747c-8b4fec17';
import { scanMark, beep } from './scan-mark.js?v=56ab22214856-378bc077';
import { findCandidates, quickPick } from './lib/insp-manual.js?v=e7093e5181c4-1dd53053';
import { cameraSession, LOST_TEXT } from './lib/camera-session.js?v=655639a4302c-f3894323';
import {
    normBox, normCode, kstDate, DATE_RE, normWaybill, fmtWaybill, fmtWaybillTyping, typedSender,
    parcelIdOf, addItem, bumpItem, removeItem, itemsQty, itemsKey, checkParcel, parcelDocOf, parcelRowOf, editableRow, expireAtMs,
    groupByBox, dayTotals, itemText, wbPairText, feeText, ITEMS_MAX, normOtherWb, normAnyWb, normOrderNo, ORDER_BAD
} from './lib/return-intake.js?v=64bec2ec4560-8f0b5baf';
import { codeShape, makeSeen, makeTwice, makeGunKeys, scanAction, fieldWaybill, TWICE_MS, OTHER_READS } from './lib/waybill-scan.js?v=fda0aabdffdc-35a6c37d';
import { hangulBarcodeHint } from './lib/supplies-io.js?v=65b598bfbf30-bb085af2';
import { scanCode, keyChar } from './lib/hangul-keys.js?v=a55695793692-11a77aee';
import { findOpenModal } from './lib/noti-popup.js?v=a01e8d07acd1-85d726e6';
import { boxGate } from './lib/return-defect.js?v=5aabb4b09e8f-12214634';
import { deleteParcel } from './return-parcel-delete.js?v=20c4702eaf36-14e420fa';
import { union, indexOf as carrierIndex, lookup as carrierLookup, senderFill, namesDiffer } from './lib/return-carrier.js?v=f53eb27dd3d7-eb415d81';
import { watchCarrier, sweepExpired } from './return-carrier-store.js?v=8ae5adfdedbd-a577d6ca';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';
import {
    doc, getDoc, getDocs, collection, query, where, onSnapshot, runTransaction, serverTimestamp, Timestamp, deleteField
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { canFeature, currentPerm, editOk, onPerm } from './feature-gate.js?v=c661165a0dfb-cda21766';

const { db, auth } = initializeFirebase();
const COL = 'ReturnParcels';
const CONFIG_REF = doc(db, 'artifacts', 'team-work-logger-v2', 'config', 'mainConfig');
const BOX_KEY = 'returnIntake.box';
const UNKNOWN_CODE_RE = /^S[0-9]{4,12}$/;   // 상품 DB 에 없을 때 이름 없이 받아 주는 모양(불량 기록과 같음)
const SAVE_MS = 15000;                      // 저장(transaction) 한도 — 넘으면 '연결 필요'

const $ = (id) => document.getElementById(id);
const paneHidden = () => { const p = $('rs-pane-intake'); return !!(p && p.hidden); };   // 교환반품 스캔에서 [불량] 칸을 보는 중
// 상단바 연결 — 한 화면에 입고·불량 두 모듈이 있어 늦게 불린 쪽이 {signedIn, uid} 로 덮으면 이름(memberName)이 잠깐 사라진다(12/14 리뷰).
//   같은 계정이면 이미 있는 이름을 합쳐서 넘긴다(setShellContext 자체·다른 화면은 그대로).
const shellCtx = (ctx) => {
    const prev = window.__appShellCtx;
    if (ctx && ctx.signedIn && !ctx.memberName && prev && prev.signedIn && prev.uid === ctx.uid && prev.memberName) ctx = { ...ctx, memberName: prev.memberName };
    setShellContext(ctx);
};
const canView = () => canFeature('dash.defect') || canFeature('dash.defectEdit');
const canEdit = () => canFeature('dash.defectEdit');
const isAdmin = () => !!(currentPerm() && currentPerm().isAdmin);
const isOnline = () => navigator.onLine !== false;
const uidNow = () => (auth.currentUser ? auth.currentUser.uid : '');   // 저장 전에 묻는 사이 계정이 바뀌었나

let me = { email: '', name: '' };
let rows = [];             // 오늘 건(parcelRowOf)
let stage = 'form';        // 화면 단계 start | scan | form
let viewReady = false;     // 처음 화면을 정했나(로그인·권한이 나온 뒤 한 번)
let check = '';            // 결과 확인 화면 '' | 'wb' | 'item' | 'dup' | 'cands' — 떠 있는 동안 카메라가 읽은 것은 받지 않는다
let camTexts = new Set();  // 이 건에서 카메라로 찍은 상품 글자
let lastTexts = new Set(); // 방금 저장한 건의 상품 글자 — lastTextsTill 까지만 조용히 넘긴다
let lastTextsTill = 0;
let lastText = '';         // 카메라가 마지막에 넣으려 한 글자
let dropped = { text: '', till: 0 };   // [다시 스캔]으로 버린 글자 — 아직 비추고 있어 바로 다시 들어오지 않게 잠깐 막는다
let lastCode = '';         // 방금 찍은 상품(''이면 [담은 상품]으로 연 화면 — [다시 스캔] 없음)
let lastPrevQ = 0;         // 그 상품의 찍기 전 수량
let asking = 0;            // 확인창이 떠 있는 수 — 그동안 카메라가 읽은 것은 받지 않는다(상품을 비춘 채 저장을 누르면 묻는 사이 수량이 늘었다, 12/23 리뷰)
const ask = async (...a) => { asking++; try { return await showConfirm(...a); } finally { asking--; } };
// 같은 박스번호를 오늘 다른 사람이 쓰고 있으면 묻는다(2026-12-21 — 막지는 않음, 나눠 하는 박스일 수 있어서). 오늘 구독(rows)만 본다 — 더 읽지 않음
const askBox = boxGate({ rows: () => rows, me: () => me.email, date: () => watchDate || kstDate(), kind: 'intake',
    confirm: (msg) => ask(msg, { title: '박스번호 확인', okText: '같은 박스 맞음', cancelText: '박스번호 바꾸기', enterOk: false }) });
let watchDate = '';
let view = null;           // 지난 날짜 보기 { date, rows, msg } — null 이면 오늘
const listRows = () => (view ? view.rows : rows);   // 지금 보이는 목록
let unwatch = null;
// 지금 만드는(또는 고치는) 건 — 송장·이름은 이 변수와 입력칸에만(기기 저장 없음)
//   wb = 정해진 반품 송장번호(칸에 치는 중인 글자는 commitField 가 정할 때까지 여기 없다) · owbSrc = 원운송장번호를 누가 넣었나(''|hand|list)
//   senderSrc = 보내는분을 누가 넣었나(''|hand|list) · handWb = 사람이 이름을 고쳤을 때의 송장
//   fee = 동봉된 교환반품비(null 없음 · 0 금액 모름 · 금액) · slip = 반품서 동봉 · kd = 까대기불량(FLAGS — 누르면 켜고 다시 누르면 끈다)
//   dup = 이미 기록된 같은 송장 · pairDup = 이 건의 원운송장번호를 송장으로 적은 건(원운송장번호를 따로 모르는 건) · pairOk = 그래도 저장한다고 답함 · had = 마지막으로 정했던 송장(칸을 지워도 남음)
const newParcel = () => ({ editing: null, items: [], fee: null, slip: false, kd: false, wb: '', had: '', owbSrc: '', dup: null, pairDup: null, pairOk: false, senderSrc: '', handWb: '', skip: false, first: false, tried: [] });
let cur = newParcel();
/** 상품을 찍을 차례인가 — 운송장을 정했거나 [상품 먼저 찍기]로 미뤘다(skip). 운송장은 저장 전에 꼭 넣는다(2026-12-29 사용자 결정). first = 이 건은 상품부터 찍었다 — 운송장을 다시 찍어도 담은 상품을 지우지 않는다 */
const itemTurn = () => !!cur.wb || cur.skip;
/** 누르면 켜고 다시 누르면 끄는 체크 — k = 저장 칸, id = 전체 입력 화면의 단추(js/lib/return-intake.js PARCEL_OPT_KEYS) */
const FLAGS = [{ k: 'slip', id: 'ri-form', label: '반품서 동봉' }, { k: 'kd', id: 'ri-kd', label: '까대기불량' }];
/** 켜 둔 체크를 글로 */
const flagText = (x) => FLAGS.filter(f => x[f.k]).map(f => f.label).join(', ');
/** 이 건에 담은 것(글자) — 없으면 '' */
const loadText = () => [cur.items.length ? `담은 상품 ${itemsQty(cur.items)}개` : '', curOno() ? '주문번호' : '', flagText(cur), cur.fee === null ? '' : `동봉(${feeText(cur.fee)})`].filter(Boolean).join(', ');
/** 상품 말고 이 건에 표시한 것이 있나 */
const marked = () => cur.fee !== null || FLAGS.some(f => cur[f.k]);
/** 운송장만 버리고 담은 것은 둘까 — 상품부터 찍은 건만. tried(저장을 눌러 본 송장)면 두지 않는다: 답이 늦었을 뿐 저장됐을 수 있어, 남기면 같은 상품이 다음 송장에 또 붙는다 */
const keepLoad = () => cur.first && !!loadText() && !cur.tried.includes(cur.wb);
/** 담은 것을 지우게 되는 단추 — 상품부터 찍은 건이면 묻는다 */
async function dropOk() {
    if (!keepLoad()) return true;
    const seq = parcelSeq;
    return await ask(`${loadText()} — 저장하지 않고 지울까요?`, { title: '담은 것 지우기', okText: '지우기', enterOk: false }) && seq === parcelSeq && !saving;
}
let cands = [];            // 상품 옵션 고르기 후보
let saving = false;
const early = new Set();    // 운송장을 찍기 전(또는 이미 기록된 송장)이라 넣지 않은 상품 글자 — 운송장을 찍으면 다시 받는다
let prevTexts = new Set();  // 앞 건에서 담았거나 뺀 상품 글자 — 아직 비추고 있으면 넣지 않고 까닭을 알린다(다음 건에 저절로 섞이지 않게)
const refused = new Set();  // 카메라가 읽었지만 거절한 운송장(먼저 저장·새 건 안내·묻고 [취소]) — 건을 비우면 다시 받는다
let lastSaved = [];        // 방금 저장한 건의 번호들 — 카메라가 그 라벨을 아직 비추고 있으면 다음 건으로 받지 않는다
let dupSeq = 0;
let parcelSeq = 0;         // 건이 바뀔 때마다(새 건·수정) +1 — 상품을 찾거나 묻는 사이 바뀌면 끝난 결과를 버린다

// ───────── 작은 도구 ─────────
const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* 저장 막힘 — 이 화면 동안만 기억 */ } };
['diag', 'rec', 'recBoot', 'recFail'].forEach(k => { try { localStorage.removeItem('returnScan.' + k); } catch (_) { /* 무시 */ } });   // 글자 인식을 쓰던 때(2026-12-23 전)의 기억 지우기
const isTouch = () => { try { return matchMedia('(pointer: coarse)').matches; } catch (_) { return false; } };
const hhmm = (ms) => { if (!ms) return ''; const d = new Date(ms + 9 * 3600 * 1000); return d.toISOString().slice(11, 16); };
const errText = (e) => (e && e.code === 'permission-denied'
    ? '권한이 없습니다 — 이 기기 시계(날짜·시각)가 맞는지 먼저 확인하고, 맞으면 관리자에게 교환반품 기록 권한을 요청하세요.'
    : '연결 필요 — 저장하지 못했습니다. 연결을 확인한 뒤 다시 눌러 주세요.');

const delErrText = (e) => (e && e.code === 'permission-denied' ? '지울 권한이 없습니다(관리자만).' : '연결 필요 — 지우지 못했습니다. 연결을 확인한 뒤 다시 눌러 주세요.');

function setFindMsg(text, ok = false) {
    if (stage === 'scan') setScanMsg(text, ok ? '' : 'warn');   // 카메라 화면에는 상품 칸이 없다
    const el = $('ri-find-msg');
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
    el.hidden = !text;
    if (text && !ok) markForm({ kind: 'warn', title: text, ms: 2500 });
}
function showResult(cls, html) {
    if (html && paneHidden()) html = `<b>입고</b> · ${html}`;   // [불량] 칸을 보는 사이 끝난 입고 결과 — 돌아와 볼 때 어느 쪽 안내인지
    const box = $('ri-result');
    box.className = `ri-result ${cls}`;
    box.innerHTML = html;
    box.hidden = !html;
    renderCheck();
}
function showError(text) { $('ri-error').textContent = text || ''; $('ri-error').hidden = !text; }
/** 스캔 결과 한 줄(카메라 밑) — cls 'ok' | 'warn' | '' */
function setScanMsg(text, cls = '') {
    const el = $('ri-scan-msg');
    el.textContent = text || '';
    el.className = `ri-scan-msg ${cls}`;
    el.hidden = !text;
}

// 음성 안내 — js/return-defect.js 와 같은 방법(아이폰은 화면을 누른 순간 한 번 풀어야 나중 음성이 난다)
const hasSpeech = () => { try { return !!window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined'; } catch (_) { return false; } };
const isIOS = (() => { try { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); } catch (_) { return false; } })();
let speechUnlocked = false;
let lastUtter = null;
function unlockSpeech() {
    if (speechUnlocked || !hasSpeech()) return;
    speechUnlocked = true;
    if (!isIOS) return;
    try { const u = new SpeechSynthesisUtterance('.'); u.volume = 0; u.lang = 'ko-KR'; speechSynthesis.speak(u); } catch (_) { /* 무시 */ }
}
if (hasSpeech()) ['touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlockSpeech, { capture: true, passive: true }));
function speak(text) {
    try {
        if (!hasSpeech()) return;
        const u = new SpeechSynthesisUtterance(paneHidden() ? `입고. ${text}` : text);   // [불량] 칸에 있을 때 들리는 입고 소리는 '입고' 를 먼저
        u.lang = 'ko-KR'; u.rate = 1.1;
        lastUtter = u;
        if (speechSynthesis.speaking || speechSynthesis.pending) {
            speechSynthesis.cancel();
            setTimeout(() => { try { if (lastUtter === u) speechSynthesis.speak(u); } catch (_) { /* 무시 */ } }, 120);
        } else speechSynthesis.speak(u);
    } catch (_) { /* 음성 없음 */ }
}
const buzz = (p = 150) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (_) { /* 없음 */ } };
// 직접 입력 화면의 카메라 — 찍힌 것을 카메라 칸에 잠깐 크게(2026-12-30). 단계 화면은 결과 화면(#ri-check)이 따로 있다
const mark = scanMark($('ri-reader-wrap'));
const markForm = (o) => { if (stage !== 'scan' && scanCam.wanted()) mark.show({ ms: 1800, ...o }); };

// ───────── 박스 ─────────
const wbLike = (v) => !!normWaybill(v) || (!String(v || '').includes('-') && !!normOtherWb(v));   // 타택배 송장도(줄표가 있으면 사람이 적은 박스번호)
const boxOf = (v) => (wbLike(v) ? '' : normBox(v));   // 박스 칸에 찍은 운송장은 박스번호가 아니다(기기에도 남기지 않는다)
const curBox = () => boxOf($('ri-box').value);
// ask = Enter 로 정했을 때만 겹침을 묻는다 — 칸을 벗어날 때(change)는 묻지 않는다: 바로 [이 건 저장]을 누르면 그 탭 사이에 창이 끼어 저장 탭이 사라져서(12/21 리뷰). 저장 전에 다시 본다
let boxWarn = '';   // 박스 칸에 운송장을 찍었다는 안내 — 칸을 비우면서 생기는 change 가 지우지 않게, 새로 칠 때까지 둔다
function commitBox(ask = false) {
    const raw = $('ri-box').value;
    const b = boxOf(raw);
    if (b) { $('ri-box').value = b; lsSet(BOX_KEY, b); }
    if (wbLike(raw)) { $('ri-box').value = ''; boxWarn = `운송장 번호입니다 — 박스번호를 먼저 적고 운송장은 ${stage === 'start' ? '[스캔 시작]을 누른 뒤' : '아래 송장 칸에'} 찍어 주세요.`; }
    renderHead(boxWarn || (raw && !b ? '박스번호는 영문·숫자·하이픈 20자까지입니다(예: 10-4).' : ''));
    renderSave();
    if (ask && b && canEdit()) checkBox(b);
}
/** 박스 칸을 정했을 때 — 다른 사람이 쓰는 박스면 묻고, [박스번호 바꾸기]면 칸으로 돌려보낸다 */
async function checkBox(b) {
    if (await askBox(b)) return;
    if (curBox() !== b) return;   // 그 사이 이미 바꿈
    renderHead('다른 사람이 쓰는 박스입니다 — 박스번호를 바꿔 주세요.');
    focusBox();
}
function focusBox() { const el = $('ri-box'); try { el.focus(); el.select(); } catch (_) { /* 표시만 */ } }
function renderHead(warn = '') {
    const box = curBox();
    $('ri-box').classList.toggle('empty', !box);
    let msg = warn;
    if (!msg) {
        if (currentPerm() && !canEdit()) msg = '보기 권한만 있습니다 — 오늘 기록 보기만 할 수 있습니다.';
        else msg = !box ? '박스번호를 먼저 적어 주세요.' : `${box} 박스 — 바꿀 때까지 이대로 저장됩니다.`;
    }
    $('ri-head-msg').textContent = msg;
}

// ───────── 송장번호·보내는분 ─────────
const curOrig = () => normWaybill($('ri-owb').value);
const curOno = () => $('ri-ono').value.trim();
/** 이 건의 송장이 다른 택배사 것인가 — CJ 12자리 모양이 아님 */
const isOther = () => !!normOtherWb(cur.wb);
/** 읽은 글자 → 송장번호. 타택배는 이 건에 이미 정한 번호일 때만(처음 받는 길은 onCam·[타택배 송장번호로 넣기]) */
const wbOf = (t) => normWaybill(t) || (isOther() && normOtherWb(t) === cur.wb ? cur.wb : '');
/** 주문번호 칸을 보일까 — 타택배이거나, 12자리여도 택배사 목록에 없는 번호(다른 택배사도 12자리를 쓴다)이거나, 이미 적은 건 */
const wantOrder = () => !!curOno() || isOther() || (!!cur.wb && !(cur.editing && cur.editing.old) && !!carIdx && !!carIdx.size && !carrierLookup(carIdx, cur.wb));
const wbPending = () => normAnyWb($('ri-wb').value) !== cur.wb || (!cur.wb && !!$('ri-wb').value.trim());   // 칸의 글자가 아직 정해지지 않음
/** 반품 송장번호를 정한다(''면 비움) */
function setWb(wb, keep = false) {   // keep = 같은 택배의 번호만 고침 — 손으로 넣은 원운송장번호는 둔다
    clearTimeout(typeTimer);
    if (cur.wb && wb !== cur.wb) {   // 다른 택배 — 앞 번호에 딸린 값은 남기지 않는다(이름은 applyCarrier 가 정리)
        if (cur.owbSrc && !(keep && cur.owbSrc === 'hand')) { $('ri-owb').value = ''; cur.owbSrc = ''; }
        cur.pairOk = false;
        if (!keep && wb) $('ri-ono').value = '';   // 번호만 비울 때는 둔다 — 라벨을 다시 찍는 중이다(다른 택배를 찍으면 묻는다)
    }
    cur.wb = wb;
    offer = offered = '';
    if (wb) cur.had = wb;
    $('ri-wb').value = fmtWaybill(wb);
    onWbChange();
}
/** 읽은 송장번호(12자리, 확인한 타택배 번호) 처리. by = 'cam' 카메라 · 'gun' PC 스캐너 칸 · 'field' 송장 칸 · 'search' 상품 칸. → 상품으로 넘길 것이면 'product' */
async function onWaybill(wb, by) {
    const cam = by === 'cam';
    const hit = carrierLookup(carIdx, wb), now = carrierLookup(carIdx, cur.wb);
    const fix = !now || now.by !== 'o' ? false : hit && hit.by === 'r' ? hit.orig === cur.wb : !hit && !now.many;   // 원운송장번호가 먼저 들어간 건
    const act = scanAction({ wb, cam, typed: by === 'field', saving, editing: !!cur.editing, listed: !!hit, product: exactProduct(wb), had: cur.had, fix, hand: cur.senderSrc === 'hand' || cur.owbSrc === 'hand' || marked() || !!curOno(),
        ret: cur.wb, orig: curOrig(), items: cur.items.length || (marked() || curOno() ? 1 : 0), last: lastSaved });   // 동봉·체크만 적은 건도 상품이 있는 건처럼 — 다음 건에 섞이거나 말없이 사라지지 않게
    if (act === 'product') return act;
    const back = () => { $('ri-wb').value = fmtWaybill(cur.wb); offer = offered = ''; };   // 치던 글자를 버리고 지금 번호로
    if (by === 'field' && act !== 'take' && act !== 'ask') back();
    if (act === 'same') { if (!cam) focusSearch(); if (by === 'gun') setScanMsg('같은 운송장입니다. 이제 상품을 찍어 주세요.'); return act; }
    const redo = stage === 'scan' ? '[운송장 다시]를' : '[새 건]을';
    const no = (text, say) => { setScanMsg(text, 'warn'); buzz([80, 60, 80]); beep(false); if (say) speak(say); };
    if (act === 'saving') { missedWhileSaving = true; setFindMsg(SAVING_PICK); }
    else if (act === 'edit') no('수정 중에는 송장번호를 바꿀 수 없습니다. 다른 건이면 [새 건]을 먼저 눌러 주세요.', '수정 중');
    else if (act === 'last') setScanMsg('방금 저장한 운송장입니다. 다음 운송장을 찍어 주세요.');
    else if (act === 'saveFirst') no('다른 운송장입니다. 앞 건을 먼저 저장해 주세요. 저장하지 않을 건이면 ' + redo + ' 누른 뒤 찍어 주세요.', '먼저 저장');
    else if (act === 'newFirst') no('다른 운송장입니다. 이 건이 아니면 ' + redo + ' 누른 뒤 찍어 주세요.', '다른 운송장');
    else if (act === 'ask') {
        const seq = parcelSeq, was = cur.wb;
        const yes = await ask(`송장번호를 ${fmtWaybill(was || cur.had)} 에서 ${fmtWaybill(wb)} 로 바꿀까요? 넣은 상품 ${cur.items.length}줄과 직접 넣은 이름${cur.fee === null ? '' : `, 동봉(${feeText(cur.fee)})`}${flagText(cur) && `, ${flagText(cur)}`}${curOno() ? `, 주문번호(${curOno()})` : ''}은 그대로 둡니다. 다른 택배면 [취소]를 누르고 앞 건을 먼저 저장해 주세요.`,
            { title: '송장번호 바꾸기', okText: '번호만 바꾸기', enterOk: false });
        if (seq !== parcelSeq || cur.wb !== was || saving) return act;
        if (yes) take(wb, true);
        else if (!was && cur.had) setWb(cur.had);   // 칸을 지운 뒤였으면 앞 번호를 되돌린다 — 앞 건을 바로 저장할 수 있게
        else back();
    } else take(wb);
    renderSave();
    return act;
}
function take(wb, keep = false) {
    const hit = carrierLookup(carIdx, wb);
    let note = '';
    if (hit && hit.by === 'o' && hit.ret) { wb = hit.ret; note = '원운송장번호를 넣어 반품 송장번호로 바꿨습니다.'; }
    const was = cur.wb || cur.had;
    if (was && was !== wb && cur.senderSrc === 'hand' && cur.handWb === was) {   // 앞 번호를 보고 넣은 이름
        if (keep) cur.handWb = wb; else { $('ri-sender').value = ''; cur.senderSrc = ''; }
    }
    setWb(wb, keep);
    if (cur.dup) return;   // 이미 기록된 송장 — setDup 이 알렸다
    dropEarly();   // 운송장보다 먼저 비춘 상품 — 계속 비추고 있어도 이제 받는다
    const other = isOther();
    setScanMsg(`${note || (other ? '타택배 송장을 넣었습니다. 주문번호 칸에 주문번호를 적을 수 있습니다.' : '운송장을 넣었습니다.')} 이제 상품을 찍어 주세요.`, 'ok');
    buzz();
    beep();
    markForm({ title: other ? '타택배 송장을 넣었습니다' : '운송장을 찍었습니다', sub: fmtWaybill(cur.wb), note: '이제 상품을 찍어 주세요.' });
    speak(other ? '타택배 운송장' : '운송장');
    focusSearch();
    if (stage === 'scan') openCheck('wb');
}
const dropEarly = () => { early.forEach(t => seen.drop(t)); early.clear(); };
let typeTimer = null, committing = false, again = false;
let offer = '';   // 송장 칸에 든 타택배 모양 번호 — [타택배 송장번호로 넣기]를 눌러야 송장이 된다(덜 친 CJ 번호나 다른 바코드가 송장이 되지 않게)
let offered = '';   // Enter(스캐너)로 들어와 단추를 띄운 번호 — 이어서 또 찍어 뒤에 붙은 것을 가른다
function setOffer(v) { offer = v; renderSave(); }
const OFFER_TEXT = (t) => `CJ 송장번호(숫자 12자리)가 아닙니다(${codeShape(t)}). 다른 택배사 송장이면 [타택배 송장번호로 넣기]를 눌러 주세요.`;
/** 송장 칸의 글자를 정한다 — Enter · 칸을 벗어남 · 12자리를 치고 잠깐 멈춤 · 저장 직전. enter = 상품 바코드를 찍은 것일 수 있다 */
async function commitField(enter = false) {
    clearTimeout(typeTimer);
    if (committing) { again = again || enter; return; }
    if (cur.editing) return;
    const one = $('ri-wb').value.replace(/[\s-]/g, '').toUpperCase();
    if (!one.startsWith(offered)) offered = '';
    else if (offered && !normWaybill(one)) {   // 같은 칸에 이어 찍음 — 뒤가 온전한 송장·상품일 때만 앞을 뗀다(사람이 이어 친 번호는 자르지 않는다)
        const tail = one.slice(offered.length);
        if (normAnyWb(tail) || UNKNOWN_CODE_RE.test(tail) || exactProduct(tail)) $('ri-wb').value = tail;
    }
    const raw = $('ri-wb').value, t = raw.trim();
    if (!t) { if (cur.wb && !saving) setWb(''); return; }
    const wb = fieldWaybill(t, cur.wb) || wbOf(t), seq = parcelSeq;
    const code = /^[\d\s-]+$/.test(t) ? t.replace(/[\s-]/g, '') : t;   // 치는 동안 넣은 하이픈을 빼고 상품 바코드로 찾는다
    if (wb && wb === cur.wb && !enter) { $('ri-wb').value = fmtWaybill(wb); renderSave(); return; }
    committing = true;
    try {
        if (wb && await onWaybill(wb, 'field') !== 'product') return;
        if (enter) { await ensureCatalog().catch(() => null); if (seq !== parcelSeq) return; }   // 받는 사이 [새 건]·[수정] — 다른 건에 넣지 않는다
        if (enter && exactProduct(code)) {   // 송장 칸에 상품을 찍음 — 상품으로 넣고 칸은 되돌린다
            if ($('ri-wb').value === raw) $('ri-wb').value = fmtWaybill(cur.wb);
            await handleCode(code, 'manual');
            return;
        }
        if (normOtherWb(t) && !exactProduct(code)) {
            if (enter) offered = normOtherWb(t);
            if ($('ri-wb').value !== raw) return;
            setOffer(normOtherWb(t));
            setScanMsg(OFFER_TEXT(t), 'warn');
            if (enter) { buzz([80, 60, 80]); beep(false); $('ri-wb').select(); }   // 이어 찍으면 이 글자를 갈아 끼우게
            return;
        }
        setScanMsg(`송장번호가 아닙니다(${codeShape(t)}). 반품 송장번호는 숫자 12자리입니다.`, 'warn');
        if (enter) { $('ri-wb').value = fmtWaybill(cur.wb); buzz([80, 60, 80]); }
    } finally {
        committing = false;
        renderSave();
        if (again) { again = false; commitField(true); }   // 상품 DB 를 받는 사이 또 찍음
    }
}
/** 송장이 바뀌면 — 오늘 목록 먼저, 없으면 서버 문서로 '이미 기록됨'을 본다(고치는 중에는 안 봄) */
async function onWbChange() {
    const wb = cur.wb;
    cur.dup = null;
    cur.pairDup = null;
    applyCarrier();
    renderDup();
    renderScanBtn();
    renderSave();
    if (!wb || cur.editing) return;
    const orig = curOrig();
    const local = rows.find(r => r.wb === wb);
    if (local) { setDup(local); return; }
    cur.pairDup = rows.find(r => orig && isLoose(r) && r.wb === orig) || null;
    renderCarrierMsg();
    if (!canView()) return;
    const seq = ++dupSeq;
    const stale = () => seq !== dupSeq || cur.wb !== wb;
    const read = async (no) => { const x = await withTimeout(getDoc(doc(db, COL, parcelIdOf(no))), 10000, '확인'); return x.exists() ? (parcelRowOf(x.id, x.data()) || { date: '?', box: '?' }) : null; };
    try {
        const d = await read(wb);
        if (stale()) return;
        if (d) { setDup(d); return; }
        if (orig && !cur.pairDup) {
            const q = await read(orig);
            if (stale() || curOrig() !== orig) return;
            cur.pairDup = isLoose(q) ? q : null;
            renderCarrierMsg();
        }
    } catch (e) {
        if (seq !== dupSeq) return;
        console.warn('[교환반품 입고] 중복 확인 실패:', e && (e.code || e.message));
        // 확인을 못 해도 저장 때 transaction 이 다시 본다
    }
    renderSave();
}
/** 원운송장번호를 따로 모르는 건 — 송장에 적힌 번호가 원운송장번호일 수 있다 */
const isLoose = (r) => !!r && (r.old || !r.orig);
function setDup(d) {
    cur.dup = d;
    setScanMsg('');
    buzz([80, 60, 80]);
    beep(false);
    markForm({ kind: 'warn', title: '이미 기록된 송장입니다', ms: 2500 });
    speak('이미 기록된 송장');
    renderDup();
    renderSave();
    if (stage === 'scan') openCheck('dup');
}
function renderDup() {
    const d = cur.dup;
    $('ri-dup').hidden = !d;
    if (!d) { $('ri-dup').innerHTML = ''; return; }
    const fix = d.id && canEdit() && editableRow(d) ? ` <button type="button" class="d-btn d-btn-sm" data-dup-edit="${esc(d.id)}">그 건 고치기</button>` : '';
    $('ri-dup').innerHTML = `<b>이미 기록된 송장입니다</b> — ${esc(d.date)} · ${esc(d.box)} 박스. 같은 송장은 한 번만 저장합니다.
        <button type="button" class="d-btn d-btn-sm" data-dup-next>다음 운송장</button>${fix}`;
}

// ───────── 택배사 반품 목록에서 원운송장번호·보내는분 채우기(2026-12-23) ─────────
let carDocs = [];          // 기한 안의 올린 목록(메모리에만)
let carIdx = null;         // 송장번호로 찾기 표(null = 아직 없음)
let carFail = '';          // 못 읽음 — 오류 코드
let unCarrier = null;
let carSwept = false;
function indexCarrier() {
    carIdx = carrierIndex(union(carDocs, Date.now()));
    lateCarrier();
}
/** 목록이 늦게 왔거나 저장하는 사이 온 경우 — 이미 넣은 번호에 원운송장번호·이름을 채우고 중복을 다시 본다 */
function lateCarrier() {
    if (cur.editing || saving) return;
    const hit = carrierLookup(carIdx, cur.wb);
    if (cur.wb && !cur.dup && hit && hit.by === 'o' && hit.ret) { setWb(hit.ret, true); setScanMsg('원운송장번호가 들어 있어 반품 송장번호로 바꿨습니다.', 'ok'); return; }
    if (cur.wb && !cur.dup) onWbChange(); else applyCarrier();
}
/** 목록 지켜보기 — 기록 권한이 있고 [입고] 칸을 볼 때만 */
function startCarrier() {
    if (unCarrier || !auth.currentUser || !canEdit() || paneHidden()) return;
    carFail = '';
    unCarrier = watchCarrier(db, (docs) => { carDocs = docs; carFail = ''; indexCarrier(); }, (e) => {
        console.warn('[교환반품 입고] 택배사 목록 읽기 실패:', e && e.code);
        unCarrier = null;   // 오류가 나면 구독은 끝난다 — 1분 타이머·[입고]로 돌아올 때 다시
        carFail = (e && e.code) || 'fail';
        renderCarrierMsg();
    });
    if (!carSwept) { carSwept = true; sweepExpired(db); }
}
function stopCarrier() {
    if (unCarrier) { try { unCarrier(); } catch (_) { /* 무시 */ } unCarrier = null; }
    carDocs = []; carIdx = null; carFail = ''; carSwept = false;
    renderCarrierMsg();
}
/** 정해진 송장번호의 원운송장번호·이름을 목록에서 — 번호가 바뀔 때와 목록이 도착할 때. 고치는 중·저장 중에는 건드리지 않는다 */
function applyCarrier() {
    if (cur.editing || saving) return;
    const hit = carrierLookup(carIdx, cur.wb), orig = hit && hit.by === 'r' ? hit.orig : '';
    if (orig) { $('ri-owb').value = fmtWaybill(orig); cur.owbSrc = 'list'; }
    else if (cur.owbSrc === 'list') { $('ri-owb').value = ''; cur.owbSrc = ''; }
    $('ri-owb').readOnly = cur.owbSrc === 'list';
    const f = senderFill({ src: cur.senderSrc, value: $('ri-sender').value.trim(), wb: cur.wb, handWb: cur.handWb, hit });
    if (f) { $('ri-sender').value = f.value; cur.senderSrc = f.src; }
    emitState();
    renderCarrierMsg();
}
function renderCarrierMsg() {
    const el = $('ri-carrier-msg');
    const hit = cur.editing || !cur.wb ? null : carrierLookup(carIdx, cur.wb);
    let msg = '', warn = false;
    if (cur.editing || !cur.wb || cur.dup) msg = '';
    else if (hit && hit.by === 'o') {
        warn = true;
        msg = hit.many ? '원운송장번호입니다. 이 번호로 온 반품이 2건 이상이라 어느 건인지 알 수 없습니다. 라벨의 바코드(반품 송장번호)를 찍어 주세요.'
            : '원운송장번호입니다. 반품 송장번호가 아직 목록에 없습니다. 라벨의 바코드를 찍어 주세요.';
    } else if (hit) {
        if (cur.senderSrc === 'hand' && namesDiffer($('ri-sender').value.trim(), hit.name)) {
            warn = true;
            msg = `넣은 이름이 택배사 목록(${hit.name})과 다릅니다. 앞 건의 이름이 남은 것은 아닌지 확인하세요.`;
        } else {
            const got = [hit.orig ? '원운송장번호' : '', cur.senderSrc === 'list' ? '보내는분' : ''].filter(Boolean).join('와 ');
            msg = got ? `택배사 목록에서 ${got}${got.endsWith('호') ? '를' : '을'} 채웠습니다.` : '';
        }
    } else if (isOther()) msg = '타택배 송장입니다. 택배사 목록에 없어 보내는분이 자동으로 채워지지 않습니다.';
    else if (carFail) msg = '택배사 목록을 못 읽었습니다. 그대로 저장할 수 있고, 원운송장번호와 보내는분은 직접 넣어도 됩니다.';
    else if (carIdx && !carIdx.size) msg = '올린 택배사 목록이 없습니다. 그대로 저장하면 나중에 목록을 올릴 때 원운송장번호와 보내는분이 채워집니다.';
    else if (carIdx) { warn = true; msg = '택배사 목록에 없는 번호입니다. 라벨과 같은지 확인해 주세요. 맞으면 그대로 저장해도 됩니다. 타택배 송장이면 주문번호를 적어 주세요.'; }
    if (cur.pairDup && !cur.dup) {
        warn = true;
        msg = `이 택배의 원운송장번호로 이미 기록된 건이 있습니다(${cur.pairDup.date} · ${cur.pairDup.box} 박스). 두 번 넣는 것이 아닌지 확인하세요. ${msg}`;
    }
    el.className = warn ? 'ri-alert warn' : 'ri-small t-2';
    el.textContent = msg;
    el.hidden = !msg;
    renderOrder();
    renderCheck();
}

// ───────── 주문번호(타택배) — 건마다 하나, 손으로(2026-12-30 사용자 요청) ─────────
function renderOrder() {
    $('ri-ono-row').hidden = !wantOrder();
    $('ri-wb-other').hidden = !offer || !!cur.editing;
}
/** 결과 확인 화면의 주문번호 칸 — 누르면 적는 창이 뜬다(화면이 다시 그려져도 치던 글자가 사라지지 않게 창에서 받는다) */
const orderBox = () => (!wantOrder() ? '' : `<button type="button" class="ri-ono-box${curOno() ? ' on' : ''}" data-go="ono"${feeOff() ? ' disabled' : ''}><span>주문번호</span><b>${curOno() ? esc(curOno()) : '눌러서 적기'}</b></button>`);
async function typeOrder() {
    const seq = parcelSeq, wb = cur.wb;
    if (feeOff() || asking) return;
    asking++;
    let v = null;
    try { v = await askOrder({ ono: curOno(), sub: wbPairText({ ret: wb }) }); } finally { asking--; }
    if (v && seq === parcelSeq && wb === cur.wb && !saving) { $('ri-ono').value = v.ono; renderSave(); }
    focusSearch();
}

// ───────── 상품 찾기(js/return-defect.js 와 같은 방식) ─────────
// 상품 DB 는 불량 칸과 한 번만 받는다(loadCatalog 가 목록을 비우고 다시 채우므로 — js/return-catalog.js)
const ensureCatalog = () => ensureSharedCatalog(db);
/** 상품코드·바코드와 정확히 같은가(상품 DB 를 받은 뒤에만 안다) */
const exactProduct = (t) => PS.products.size > 0 && findCandidates(PS.products, t, { limit: 1 }).items.some(c => c.match !== 'name');
/** 카메라로 읽은 글자. gun = PC 스캐너 칸(찍은 만큼 넣고, 글자면 상품 이름으로도 찾는다) */
async function onCam(text, gun = false) {
    const t = gun ? scanCode(text) : String(text || '').trim(), wb = wbOf(t);   // PC 키보드가 한글이어도 찍은 코드로 읽는다
    if (wb) {
        const act = await onWaybill(wb, gun ? 'gun' : 'cam');
        if (['saveFirst', 'newFirst', 'edit'].includes(act) || (act === 'ask' && cur.wb !== wb)) refused.add(text);
        if (act !== 'product') return;
    }
    const seq = parcelSeq, was = cur.wb;
    if (!PS.meta || !PS.products.size) setScanMsg('상품 DB 불러오는 중…');
    try { await ensureCatalog(); } catch (_) { /* handleCode 가 알린다 */ }
    if (seq !== parcelSeq) return;
    if (was !== cur.wb || check || asking || saving) { if (saving && !check) missedWhileSaving = true; seen.drop(text); if (gun && !check) setScanMsg(GUN_AGAIN, 'warn'); return; }   // 기다리는 사이 운송장을 찍었거나 다른 화면이 떴다 — 늦게 끼어들지 않는다(비추고 있으면 다시 읽힌다)
    const code = normCode(t);
    const named = gun && itemTurn() && !/^[\d\s-]+$/.test(t) && !hangulBarcodeHint(t);   // PC 에서 친 상품 이름
    if (!named && !exactProduct(t) && !(code && UNKNOWN_CODE_RE.test(code))) {   // 카메라는 이름으로 찾지 않는다 — 라벨의 다른 바코드(분류코드 등)
        const other = normOtherWb(t);
        if (other && !itemTurn()) {   // 운송장 차례에 CJ 모양이 아닌 번호 — 타택배 송장일 수 있다. 단계 화면은 결과 확인 화면에서, 전체 입력 화면은 단추로 사람이 확인한다
            if (stage === 'scan') { await onWaybill(other, gun ? 'gun' : 'cam'); return; }
            if (lastSaved.includes(other)) { setScanMsg('방금 저장한 운송장입니다. 다음 운송장을 찍어 주세요.'); return; }
            $('ri-wb').value = other;
            setOffer(other);
            setScanMsg(OFFER_TEXT(t), 'warn');
            buzz();
            return;
        }
        if (gun && hangulBarcodeHint(t)) setScanMsg('바코드가 한글로 들어왔습니다. 한/영 키를 영문으로 바꾼 뒤 다시 찍어 주세요.', 'warn');
        else setScanMsg(`${itemTurn() ? '상품' : '운송장'} 바코드가 아닙니다(${codeShape(t)}).${other ? (cur.wb ? ' 다음 택배의 운송장이면 이 건을 먼저 저장해 주세요.' : ' 운송장이면 [운송장 찍기]를 먼저 눌러 주세요.') : ''}`, 'warn');
        return;
    }
    if (!gun && !itemTurn() && stage === 'scan' && Date.now() < lastTextsTill && lastTexts.has(t)) return;   // 방금 저장한 건의 상품을 아직 비추는 중
    if (!itemTurn()) { setScanMsg('운송장을 먼저 찍어 주세요.', 'warn'); buzz([80, 60, 80]); beep(false); early.add(text); markForm({ kind: 'warn', title: '운송장을 먼저 찍어 주세요' }); speak('운송장 먼저'); return; }
    if (cur.dup) { early.add(text); setScanMsg('이미 기록된 송장이라 상품을 넣지 않았습니다. [다음 운송장]을 눌러 주세요.', 'warn'); return; }
    setScanMsg('');
    if (!gun) camTexts.add(t);
    lastText = t;
    await handleCode(t, gun ? 'manual' : 'scan');
}
async function handleCode(term, src) {
    const t = scanCode(term);
    if (!t) return;
    if (saving) {
        scanWhileSaving = true;   // USB 스캐너·직접 입력 — 글자는 칸에 남는다(카메라는 onText 가 먼저 막는다)
        setFindMsg(SAVING_PICK); return;
    }   // 찍은 글자는 칸에 남겨 둠(저장 뒤 비우기에서도 지키고 안내) — 저장이 끝난 뒤 Enter
    $('ri-search').value = '';
    $('ri-cands').hidden = true;
    if (src === 'manual' && normWaybill(t) && await onWaybill(normWaybill(t), 'search') !== 'product') return;   // 상품 칸에 운송장을 찍음
    const seq = parcelSeq;
    let catOk = true;
    if (!PS.meta || !PS.products.size) setFindMsg('상품 DB 불러오는 중…', true);
    try { await ensureCatalog(); } catch (e) {
        catOk = false;
        console.warn('[교환반품 입고] 상품 DB 읽기 실패:', e && e.code ? e.code : e);
    }
    if (seq !== parcelSeq) return;   // 찾는 사이 [새 건]·저장 — 다음 건에 넣지 않는다
    if (catOk) {
        const r = findCandidates(PS.products, t, { limit: 30 });
        const qp = quickPick(r.items);
        if (qp) {
            const c = r.items[qp.ci], o = c.opts[qp.oi];
            return pick({ c: o.code, n: c.name, o: o.option, s: src, known: true });
        }
        const list = [];
        const seen = new Set();
        r.items.forEach(c => {
            const pre = Array.isArray(c.pre) && c.pre.length ? new Set(c.pre) : null;
            c.opts.forEach(o => {
                if (!o.code || seen.has(o.code) || list.length >= 80 || (pre && !pre.has(o.code))) return;
                seen.add(o.code);
                list.push({ c: o.code, n: c.name, o: o.option, s: src, known: true, gone: !!(o.gone || c.gone) });
            });
        });
        if (list.length) {
            cands = list;
            $('ri-cands').innerHTML = list.map((x, i) => `<button type="button" class="ri-cand" data-cand="${i}">${esc(x.n || '-')}
                <small>${esc(x.o || '옵션 없음')} · ${esc(x.c)}${x.gone ? ' · 사라진 상품' : ''}</small></button>`).join('');
            $('ri-cands').hidden = false;
            if (stage === 'scan') { openCheck('cands'); return; }
            setFindMsg(`${list.length}개${list.length >= 80 || r.more ? ' (더 있음 — 글자를 더 넣으세요)' : ''} — 옵션을 고르세요.`, true);
            return;
        }
    }
    // 상품 DB 에 없음 — 상품코드 모양(S+숫자)일 때만 이름 없이(불량 기록과 같은 규칙)
    const code = normCode(t);
    if (code && UNKNOWN_CODE_RE.test(code)) return pick({ c: code, n: '', o: '', s: src, known: false });
    setFindMsg(catOk ? '찾는 상품이 없습니다 — 상품코드(S…)나 바코드를 넣어 주세요.'
        : '상품 DB 를 읽지 못해 바코드·이름으로 찾을 수 없습니다 — 상품코드(S…)를 그대로 넣으면 이름 없이 넣을 수 있습니다.');
}
function pick(x) {
    if (!canEdit()) return;
    if (saving) { missedWhileSaving = true; setFindMsg(SAVING_PICK); return; }   // 저장이 끝나면 화면을 비우므로(resetParcel) 지금 고른 상품이 조용히 사라진다
    const r = addItem(cur.items, x);
    cands = [];
    $('ri-cands').hidden = true;
    if (!r.ok) { if (check === 'cands') closeCheck(); setFindMsg(r.why); return; }
    lastCode = normCode(x.c);
    lastPrevQ = (cur.items.find(y => y.c === lastCode) || { q: 0 }).q;
    cur.items = r.items;
    if (x.known === false) { unknownCodes.add(normCode(x.c)); fillName(normCode(x.c)); }
    const it = cur.items.find(y => y.c === normCode(x.c));
    setFindMsg(`${it ? itemText(it) : ''} — 넣었습니다.`, true);
    renderItems();
    buzz();
    beep();
    if (it) markForm({ title: it.n || it.c, sub: it.n ? `${it.o ? it.o + ' · ' : ''}${it.c}` : '', note: `상품을 담았습니다. 수량 ${it.q}개` });
    if (stage === 'scan') { speak('상품'); openCheck('item'); }
}
// 상품 DB 에 아직 없는 새 상품(2026-12-29) — 줄은 코드로 바로 넣고 이름·옵션은 로케이션 데이터에서 찾는 대로 채운다. 저장은 찾기가 끝난 뒤(최대 NAME_MS)
const naming = new Map(), NAME_MS = 6000;
const typed = new Set();         // 사람이 이름을 적은 코드 — 다시 고칠 수 있게 단추를 남긴다
const nameInRows = (c) => { const y = rows.flatMap(r => r.items).find(x => x.c === c && x.n); return y ? { n: y.n, o: y.o } : null; };   // 오늘 다른 건·다른 기기에서 적은 이름
function fillName(c) {
    if (naming.has(c) || !cur.items.some(it => it.c === c && !it.n)) return;
    naming.set(c, itemFromLoc(db, c).catch(() => null).then((loc) => {
        const it = loc || nameInRows(c);
        naming.delete(c);
        if (it && (!loc || loc.typed)) typed.add(c);   // 사람이 적은 이름 — 틀렸으면 다시 고칠 수 있게
        if (!cur.items.some(y => y.c === c && !y.n)) return;
        if (it) cur.items = cur.items.map(y => (y.c === c && !y.n ? { ...y, n: it.n, o: it.o } : y));
        renderItems();
    }));
}
/** [상품명 적기] — 이름을 못 찾은 줄. 창이 떠 있는 동안 찍은 것은 받지 않는다(asking) */
async function typeName(c) {
    const it = cur.items.find(y => y.c === c), seq = parcelSeq;
    if (!it || saving || asking) return;
    asking++;
    let v = null;
    try { v = await askItemName({ code: c, n: it.n, o: it.o }); } finally { asking--; }
    if (v) {
        rememberItem(c, v);
        typed.add(c);
        if (seq === parcelSeq && !saving) { cur.items = cur.items.map(y => (y.c === c ? { ...y, ...v } : y)); renderItems(); }
    }
    focusSearch();   // 전체 입력 화면이면 상품 칸, 단계 화면이면 스캐너 칸 — 이어 찍은 것이 사라지지 않게
}
/** 이름을 찾는 중이면 기다린다 — 그동안은 저장 중과 같다(찍은 것은 저장 뒤 안내) */
async function waitNames() {
    if (!naming.size) return;
    saving = true;
    renderSave();
    try { await withTimeout(Promise.all(naming.values()), NAME_MS, '상품명'); } catch (_) { /* 이름 없이 저장 */ } finally { saving = false; renderSave(); }
}
const SAVING_PICK = '저장 중 — 끝난 뒤 찍어 주세요.';
const SAVING_TAP = '저장 중 — 끝난 뒤 다시 눌러 주세요.';   // 줄 ±·✕ — 저장이 끝나면 화면을 비우므로 고친 것이 사라진다
const SAVED_PENDING = '저장 중에 찍은 코드가 칸에 있습니다 — Enter 를 눌러 주세요.';
const GUN_AGAIN = '방금 찍은 것은 넣지 않았습니다 — 다시 찍어 주세요.';
const SAVED_MISSED = '저장 중에 찍은 것은 넣지 않았습니다 — 다시 찍어 주세요.';
const MERGED_TEXT = '입고·불량을 합친 화면에서 저장한 건이라 여기서 고칠 수 없습니다 — 고치려면 관리자가 지운 뒤 입고와 불량을 새로 넣어 주세요.';
let missedWhileSaving = false; // 저장하는 사이 카메라로 찍었거나 고른 상품(칸에 글자가 없음)
let scanWhileSaving = false;   // 저장하는 사이 상품 칸에 찍음 — 저장 뒤 비우기에서 칸 글자를 지키고 안내
const unknownCodes = new Set();   // 상품 DB 에 없던 코드(안내 표시용, 이 화면 동안)

const itemRows = (list) => list.map((it, i) => `<li class="ri-item">
        <div class="ri-item-main">
            <div class="ri-item-name">${esc(it.n || it.c)}</div>
            <div class="ri-item-sub">${esc(it.o || '옵션 없음')} · ${esc(it.c)}${it.n ? '' : naming.has(it.c) ? ' · 상품명 찾는 중' : unknownCodes.has(it.c) ? ' · <span class="warn">상품 DB 에 없는 코드</span>' : ''}</div>
            ${(!it.n && !naming.has(it.c)) || typed.has(it.c) ? `<button type="button" class="ri-name-btn" data-name="${esc(it.c)}">${it.n ? '상품명 고치기' : '상품명 적기'}</button>` : ''}
        </div>
        <button type="button" class="d-btn" data-dec="${i}" aria-label="1개 빼기"${it.q <= 1 ? ' disabled' : ''}>−</button>
        <span class="ri-item-qty num">${it.q}</span>
        <button type="button" class="d-btn" data-inc="${i}" aria-label="1개 더하기">+</button>
        <button type="button" class="d-btn" data-del="${i}" aria-label="이 줄 빼기">✕</button>
    </li>`).join('');
/** 줄의 − · + · ✕ (전체 입력 화면과 결과 확인 화면이 같이 쓴다) */
function onItemTap(e) {
    const b = e.target.closest('[data-inc], [data-dec], [data-del], [data-name]');
    if (!b) return;
    if (b.dataset.name) { typeName(b.dataset.name); return; }
    focusSearch();
    if (saving) { setFindMsg(SAVING_TAP); return; }
    const { inc, dec, del } = b.dataset;
    cur.items = del !== undefined ? removeItem(cur.items, Number(del)) : bumpItem(cur.items, Number(inc !== undefined ? inc : dec), inc !== undefined ? 1 : -1);
    renderItems();
    if (del !== undefined) { prevTexts = camTexts; camTexts = new Set(); }   // 뺀 상품을 다시 비추면 '방금 찍은 상품'이 아니라 다시 넣는다
    if (check === 'item' && !cur.items.length) { forget(lastText); closeCheck(); }   // 다 뺐음 — 상품을 다시 찍는다
}
function renderItems() {
    const list = cur.items;
    $('ri-items').innerHTML = list.length ? itemRows(list) : `<li class="ri-empty">상품 바코드를 찍거나 검색해서 넣어 주세요(${ITEMS_MAX}줄까지).</li>`;
    renderSave();
}

// ───────── 저장 ─────────
function renderSave() {
    const btn = $('ri-save');
    let why = '';
    if (!canEdit()) why = '기록 권한이 없습니다.';
    else if (!isOnline()) why = '연결 필요 — 인터넷이 연결되면 저장할 수 있습니다.';
    else if (!(cur.editing ? cur.editing.box : curBox())) why = '박스번호를 먼저 적어 주세요.';
    else if (!cur.editing && wbPending()) why = offer ? '타택배 송장이면 [타택배 송장번호로 넣기]를 눌러 주세요.' : '반품 송장번호 12자리를 확인해 주세요.';
    else if (!cur.wb) why = '운송장을 찍거나 반품 송장번호 12자리를 넣어 주세요.';
    else if ($('ri-owb').value.trim() && !curOrig()) why = '원운송장번호는 12자리로 넣거나 비워 두세요.';
    else if (curOno() && !normOrderNo(curOno())) why = ORDER_BAD;
    else if (cur.dup) why = '이미 기록된 송장입니다.';
    else if (!cur.items.length) why = '상품을 하나 이상 넣어 주세요.';
    btn.disabled = !!why || saving;
    btn.textContent = cur.editing ? '고친 내용 저장' : '이 건 저장';
    $('ri-save-msg').textContent = saving ? '저장 중…' : (why || `${cur.items.length}줄 · ${itemsQty(cur.items)}개 — 저장하면 다음 건으로 넘어갑니다.`);
    $('ri-offline').hidden = isOnline();
    const fee = $('ri-fee');
    fee.innerHTML = feeLabel();
    fee.classList.toggle('on', cur.fee !== null);
    fee.disabled = feeOff();
    for (const f of FLAGS) {
        const b = $(f.id);
        b.textContent = flagLabel(f);
        b.classList.toggle('on', cur[f.k]);
        b.setAttribute('aria-pressed', cur[f.k] ? 'true' : 'false');
        b.disabled = feeOff();
    }
    emitState();
    renderOrder();
    renderStep();
    renderCheck();
}
// ───────── 동봉(교환반품비) — 건마다 하나(2026-12-29 사용자 요청) ─────────
const feeLabel = () => (cur.fee === null ? '동봉(교환반품비) 추가' : `동봉 ${esc(feeText(cur.fee))} · 고치기`);
const feeOff = () => saving || !!cur.dup || !canEdit();
// 까대기불량(2026-12-29)·반품서 동봉(12-30) — 누르면 켜고 다시 누르면 끈다(건마다 하나, 사용자 요청)
const flagLabel = (f) => `${cur[f.k] ? '✓ ' : ''}${f.label}`;
const flagBtn = (f) => `<button type="button" class="d-btn ${f.id}${cur[f.k] ? ' on' : ''}" data-go="${f.k}" aria-pressed="${cur[f.k]}"${feeOff() ? ' disabled' : ''}>${flagLabel(f)}</button>`;
function toggleFlag(f) {
    if (feeOff() || asking) return;
    cur[f.k] = !cur[f.k];
    renderSave();
    $(f.id).blur();   // 단추에 커서가 남으면 스캐너의 Enter 가 다시 눌러 말없이 꺼진다(카메라가 켜져 있으면 focusSearch 가 옮기지 않는다)
    focusSearch();
}
async function typeFee() {
    const seq = parcelSeq;
    if (feeOff() || asking) return;
    asking++;
    let v = null;
    try { v = await askFee({ fee: cur.fee, sub: cur.wb ? `${cur.editing && cur.editing.old ? '원운송장' : '반품'} ${fmtWaybill(cur.wb)}` : '' }); } finally { asking--; }
    if (v && seq === parcelSeq && !saving) { cur.fee = v.fee; renderSave(); }
    focusSearch();
}
/** 모드 단추(교환반품 스캔)에 '작성 중'·'저장 중' 알리기 — 참거짓만(송장·이름은 넣지 않는다) */
function emitState() {
    const dirty = !!(cur.editing || cur.items.length || marked() || $('ri-wb').value.trim() || $('ri-owb').value.trim() || curOno() || $('ri-sender').value.trim());
    try { window.dispatchEvent(new CustomEvent('return-scan:state', { detail: { dirty, busy: !!saving } })); } catch (_) { /* 표시만 */ }
}
async function save() {
    if (saving || !editOk('dash.defectEdit')) return;
    if (!isOnline()) { renderSave(); showResult('bad', '<b>연결 필요</b> — 인터넷이 연결되면 다시 눌러 주세요.'); return; }
    const named = parcelSeq;
    missedWhileSaving = false;
    if (!$('ri-search').value.trim()) scanWhileSaving = false;   // 앞에서 저장하지 않고 돌아간 경우 — 칸에 남은 글자는 계속 지킨다
    await waitNames();
    if (named !== parcelSeq || saving) return;
    const editing = cur.editing;
    if (!editing) {   // 다른 사람이 오늘 같은 박스에 넣었으면 저장 전에 한 번 묻는다(박스 칸을 화면을 열 때 기억값으로 채웠으면 여기서 처음 묻게 된다)
        const box0 = curBox(), seq0 = parcelSeq;
        if (box0 && !(await askBox(box0))) {
            showResult('info', '저장하지 않았습니다 — 위 박스번호를 바꾼 뒤 다시 눌러 주세요.');
            if (stage === 'scan') goStart('다른 사람이 쓰는 박스입니다 — 박스번호를 바꾼 뒤 [이어서 스캔]을 눌러 주세요.');
            focusBox();
            return;
        }
        if (saving || cur.editing || curBox() !== box0 || seq0 !== parcelSeq) return;   // 묻는 사이 바뀜 — 다시 누르게
    }
    if (!editing && wbPending()) { renderSave(); return; }
    if (!editing && cur.pairDup && !cur.pairOk) {
        const seq = parcelSeq, wb0 = cur.wb, sig = () => cur.items.map(it => `${it.c}:${it.q}`).join(), items0 = sig(), uid0 = uidNow(), p = cur.pairDup;
        const yes = await ask(`이 택배의 원운송장번호로 이미 기록된 건이 있습니다(${p.date} · ${p.box} 박스). 다른 반품이 맞습니까?`, { title: '이 건 저장', okText: '다른 반품 — 저장', enterOk: false });
        if (!yes) return;
        if (seq !== parcelSeq || cur.wb !== wb0 || sig() !== items0 || uid0 !== uidNow() || saving) {
            showResult('bad', '확인하는 사이 내용이 바뀌어 저장하지 않았습니다 — 다시 눌러 주세요.');
            return;
        }
        cur.pairOk = true;
    }
    // 고칠 때는 그 건의 박스 그대로(작업 박스 칸은 지금 여는 박스 — 건드리지 않는다)
    const x = { date: editing ? editing.date : kstDate(), box: editing ? editing.box : curBox(), wb: cur.wb, owb: editing && editing.old ? '' : curOrig(),
        sender: typedSender($('ri-sender').value), items: cur.items, fee: cur.fee, kd: cur.kd, slip: cur.slip, ono: curOno() };
    const err = checkParcel(x);
    if (err) { showResult('bad', esc(err)); return; }
    let d;
    try { d = parcelDocOf(x, { by: me.name, email: me.email }); } catch (e) { showResult('bad', esc(e.message)); return; }
    if (!editing && x.date !== watchDate) startWatch();   // 자정을 넘김 — 새 날짜로 구독
    const ref = doc(db, COL, editing ? editing.id : parcelIdOf(d.wb));
    const pairRef = !editing && d.owb && d.owb !== d.wb && !cur.pairOk ? doc(db, COL, parcelIdOf(d.owb)) : null;
    const what = `${esc(d.box)} 박스 · ${esc(editing && editing.old ? fmtWaybill(d.wb) : wbPairText({ ret: d.wb, orig: d.owb }))} · ${d.nItems}줄 ${d.qty}개${cur.fee === null || (editing && cur.fee === editing.fee) ? '' : ` · 동봉 ${esc(feeText(cur.fee))}`}${FLAGS.filter(f => cur[f.k] && !(editing && editing[f.k])).map(f => ` · ${f.label}`).join('')}`;   // 안 바꾼 동봉은 쓰지 않는다 — 그 사이 다른 기기가 고친 금액과 다를 수 있다
    saving = true;
    if (!editing) cur.tried.push(d.wb);
    // 고칠 때 이 여섯 칸은 바꾼 것만 보낸다 — 고치는 사이 택배사 목록·다른 기기가 넣은 값을 덮지 않게.
    //   한 번 보내 본 칸(sent)은 처음 값으로 되돌려도 보낸다 — 답이 늦어 실패로 보였어도 서버에는 들어갔을 수 있다(2026-12-29 리뷰)
    const send = {};
    if (editing) {
        const put = (k, diff, v) => { if (diff || editing.sent.has(k)) { editing.sent.add(k); send[k] = v; } };
        put('sender', d.sender !== editing.sender, d.sender);
        if (!editing.old) put('owb', d.owb !== editing.owb, d.owb);
        put('fee', (d.fee ?? null) !== editing.fee, d.fee ?? deleteField());
        put('ono', (d.ono || '') !== editing.ono, d.ono || deleteField());
        for (const { k } of FLAGS) put(k, !!d[k] !== editing[k], d[k] ? true : deleteField());
        // 상품도 바꾼 것만, 박스는 안 보낸다 — 데이터 관리 이력에서 고친 박스·상품을 되돌리지 않게(2026-12-31). 보내 본 상품 줄은 sentItems 에 남긴다(답이 늦어 이미 들어갔을 수 있다)
        put('items', itemsKey(d.items) !== editing.items, d.items);
        if (send.items) { send.nItems = d.nItems; send.qty = d.qty; }
    }
    renderSave();
    try {
        const r = await withTimeout(runTransaction(db, async (tx) => {
            const s = await tx.get(ref);
            if (editing) {
                if (!s.exists()) return { gone: true };
                if (normAnyWb(s.data().wb) !== d.wb) return { gone: true };
                if (Number(s.data().v) >= 2) return { merged: true };   // 그 사이 새로고침 안 한 기기(합친 화면)가 고쳤다 — 덮으면 불량 정보가 빠진다(규칙도 막음)
                if (send.items) {
                    const now = itemsKey(parcelRowOf(s.id, s.data()).items);
                    if (now !== editing.items && !editing.sentItems.has(now)) return { moved: true };
                    editing.sentItems.add(itemsKey(d.items));
                }
                tx.update(ref, { at: serverTimestamp(), email: d.email, by: d.by, ...send });
                return { ok: true, box: String(s.data().box || '') };
            }
            if (s.exists()) return { dup: parcelRowOf(s.id, s.data()) || { date: '?', box: '?' } };
            if (pairRef) {
                const q = await tx.get(pairRef), pr = q.exists() ? parcelRowOf(q.id, q.data()) : null;
                if (isLoose(pr)) return { pair: pr };
            }
            tx.set(ref, { ...d, createdAt: serverTimestamp(), at: serverTimestamp(), expireAt: Timestamp.fromMillis(expireAtMs()) });
            return { ok: true };
        }), SAVE_MS, '저장');
        if (r.dup) {
            if (cur.wb === d.wb) { cur.dup = r.dup; renderDup(); if (stage === 'scan') openCheck('dup'); }   // 그 사이 번호를 고쳤으면 안내만
            showResult('bad', `<b>이미 기록된 송장</b> — ${esc(r.dup.date)} · ${esc(r.dup.box)} 박스. 저장하지 않았습니다.`);
            speak('이미 기록된 송장');
            return;
        }
        if (r.pair) {
            if (cur.wb === d.wb) cur.pairDup = r.pair;
            showResult('bad', '이 택배의 원운송장번호로 이미 기록된 건이 있어 저장하지 않았습니다. 다른 반품이 맞으면 다시 눌러 주세요.');
            speak('이미 기록된 송장');
            return;
        }
        if (r.merged) { showResult('bad', MERGED_TEXT); resetKeepScan({ keepResult: true }); return; }
        if (r.moved) { showResult('bad', '그 사이 다른 곳에서 이 건의 상품을 고쳤습니다. 저장하지 않았습니다 — 오늘 기록에서 다시 [수정]을 눌러 주세요.'); resetKeepScan({ keepResult: true }); return; }
        if (r.gone) { showResult('bad', '그 건이 지워졌거나 바뀌었습니다 — 새 건으로 다시 넣어 주세요.'); resetKeepScan({ keepResult: true }); return; }
        showResult('ok', `<b>${editing ? '고쳤습니다' : '저장됨'}</b> — ${editing && !send.items ? `${esc(r.box)} 박스 · 상품은 그대로` : what.replace(`${esc(d.box)} 박스`, `${esc(r.box || d.box)} 박스`)}`);   // 고칠 때 안 보낸 박스·상품은 지금 문서의 값이 맞다
        speak(editing ? '수정 저장' : `저장. ${d.qty}개`);
        buzz([40, 60, 40]);
        lastSaved = editing ? [] : [d.wb, d.owb].filter(Boolean);
        const saved = lastSaved;
        lastTexts = camTexts;
        lastTextsTill = Date.now() + 4000;
        resetKeepScan({ keepResult: true });
        lastSaved = saved;
        if (stage === 'scan') setScanMsg(`저장했습니다(${d.box} 박스 · 상품 ${d.qty}개). 다음 운송장을 찍어 주세요.`, 'ok');
    } catch (e) {
        console.warn('[교환반품 입고] 저장 실패:', e && (e.code || e.message));
        showResult('bad', `${esc(errText(e))}<br><small>${what} — 저장됐는지 오늘 기록에서 확인한 뒤 다시 눌러 주세요.</small>`);
    } finally {
        saving = false;
        if (scanWhileSaving && $('ri-search').value.trim()) setFindMsg(SAVED_PENDING);   // 저장이 안 됐어도 같은 안내(칸 글자 그대로)
        else if (missedWhileSaving) setFindMsg(SAVED_MISSED);
        scanWhileSaving = missedWhileSaving = false;
        renderCarrierMsg();
        if (!cur.dup && !cur.pairDup) lateCarrier();   // 저장하는 사이 번호를 바꿨거나 목록이 온 경우
        renderSave();
        if (!cur.wb) focusWb();   // 저장됨 — 다음 운송장
        if (stage === 'start' && !$('ri-result').hidden) renderHead($('ri-result').textContent);   // 저장하는 사이 화면이 꺼져 처음 화면으로 온 경우 — 그 화면에는 결과 칸이 없다
    }
}
/** 저장 뒤 비우기 — 저장하는 사이 상품 칸에 찍은 글자는 지킨다(안내는 save 의 finally). 자동으로 다시 찾지 않는다(두 번 넣지 않게) */
function resetKeepScan(opts) {
    const keep = scanWhileSaving ? $('ri-search').value : '';
    resetParcel(opts);
    if (keep) $('ri-search').value = keep;
}
function resetParcel({ keepResult = false } = {}) {
    clearTimeout(typeTimer);
    refused.forEach(t => seen.drop(t));
    refused.clear();
    dropEarly();
    cur = newParcel();
    lastSaved = [];
    if (camTexts.size) prevTexts = camTexts;
    camTexts = new Set();
    lastCode = '';
    check = '';
    dupSeq++;
    parcelSeq++;
    $('ri-wb').value = '';
    $('ri-wb').readOnly = false;
    $('ri-owb').value = '';
    $('ri-owb').readOnly = false;
    $('ri-sender').value = '';
    $('ri-ono').value = '';
    offer = offered = '';
    $('ri-edit-tag').hidden = true;
    $('ri-edit-tag').textContent = '수정 중';
    $('ri-search').value = '';
    $('ri-cands').hidden = true;
    setFindMsg('');
    setScanMsg('');
    if (!keepResult) showResult('', '');
    renderScanBtn();
    renderCarrierMsg();
    renderDup();
    renderItems();
    focusGun();
}
function startEdit(id) {
    if (!editOk('dash.defectEdit')) return;
    const r = rows.find(o => o.id === id);
    if (!r || !editableRow(r)) { showResult('bad', r && r.v >= 2 ? MERGED_TEXT : '오늘 기록한 건만 고칠 수 있습니다.'); return; }
    if (saving) return;
    toForm();
    resetParcel();
    cur.editing = { id: r.id, wb: r.wb, owb: r.orig, old: r.old, sender: r.sender, date: r.date, box: r.box, fee: r.fee, kd: r.kd, slip: r.slip, ono: r.ono, items: itemsKey(r.items), sent: new Set(), sentItems: new Set() };
    cur.wb = r.wb;
    cur.items = r.items.map(it => ({ ...it }));
    cur.fee = r.fee;
    for (const { k } of FLAGS) cur[k] = r[k];
    $('ri-wb').value = r.old ? '' : fmtWaybill(r.ret);
    $('ri-wb').readOnly = true;
    $('ri-owb').value = fmtWaybill(r.orig);
    $('ri-owb').readOnly = r.old;   // 옛 건은 송장이 곧 원운송장번호다 — 못 바꾼다(규칙도 막음)
    $('ri-sender').value = r.sender;
    $('ri-ono').value = r.ono;
    renderScanBtn();
    renderCarrierMsg();
    $('ri-edit-tag').textContent = `${r.box} 박스 건 수정 중`;
    $('ri-edit-tag').hidden = false;
    setScanMsg(`송장번호와 박스(${r.box})는 바꿀 수 없습니다. 틀렸으면 관리자에게 지워 달라고 한 뒤 새로 넣어 주세요. 위 박스번호 칸은 지금 작업 박스 그대로입니다.`);
    cur.items.forEach((it) => { if (!it.n && UNKNOWN_CODE_RE.test(it.c)) fillName(it.c); });   // 이름 없이 저장된 줄 — 고쳐 저장하면 이름이 들어간다
    renderItems();
    $('ri-parcel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function removeParcel(id) {
    if (!isAdmin() || view) return;   // 지난 날짜 건은 데이터 관리 '교환반품 입고 이력'에서만 지운다(2026-12-22)
    const r = rows.find(o => o.id === id);
    if (!r) return;
    const nBad = r.items.filter(it => it.g === 'd').length;
    const yes = await ask(`${r.box} 박스 · ${wbPairText(r)} 건을 지울까요?${nBad ? ` 불량 ${nBad}줄도 지웁니다(교환반품 이력에서 빠짐).` : ''} 되돌릴 수 없습니다.`, { title: '건 지우기', okText: '지우기', danger: true });
    if (!yes) return;
    const { step, err } = await deleteParcel(db, r);
    if (step) showResult('bad', step === 'changed' ? '그 사이 새로 저장된 건이라 지우지 않았습니다 — 목록을 다시 확인해 주세요.' : esc(delErrText(err)));
}

// ───────── 오늘 목록(날짜 칸으로 지난 날짜) ─────────
function stopWatch() { if (unwatch) { try { unwatch(); } catch (_) { /* 무시 */ } unwatch = null; } }
function startWatch() {
    stopWatch();
    watchDate = kstDate();
    rows = [];
    unwatch = onSnapshot(query(collection(db, COL), where('date', '==', watchDate)), (snap) => {
        rows = snap.docs.map(d => parcelRowOf(d.id, d.data({ serverTimestamps: 'estimate' }))).filter(Boolean);
        showError('');
        renderList();
        const same = !cur.editing && !saving && cur.wb && !cur.dup && rows.find(r => r.wb === cur.wb);
        if (same) setDup(same);   // 다른 폰이 방금 같은 송장을 넣었을 때
    }, (e) => {
        console.warn('[교환반품 입고] 목록 구독 실패:', e && e.code);
        showError(e && e.code === 'permission-denied' ? '기록을 볼 권한이 없습니다 — 관리자에게 요청하세요.' : '오늘 기록을 불러오지 못했습니다 — 새로고침해 주세요.');
    });
}
let viewSeq = 0;
/** 날짜 고르기 — 오늘(또는 빈칸)이면 실시간 목록, 지난 날짜면 그날 문서를 한 번 읽는다 */
async function setViewDate(date) {
    const seq = ++viewSeq;
    if (!DATE_RE.test(date) || date === kstDate() || !canView()) { view = null; renderList(); return; }
    const v = view = { date, rows: [], msg: '불러오는 중…' };
    renderList();
    try {
        const snap = await withTimeout(getDocs(query(collection(db, COL), where('date', '==', date))), SAVE_MS, '목록 읽기');
        if (seq !== viewSeq) return;   // 그 사이 다른 날짜를 골랐거나 로그아웃
        v.rows = snap.docs.map(d => parcelRowOf(d.id, d.data())).filter(Boolean);
        v.msg = '';
    } catch (e) {
        if (seq !== viewSeq) return;
        console.warn('[교환반품 입고] 지난 날짜 읽기 실패:', e && (e.code || e.message));
        v.msg = e && e.code === 'permission-denied' ? '기록을 볼 권한이 없습니다.' : '불러오지 못했습니다 — 연결을 확인한 뒤 날짜를 다시 골라 주세요.';
    }
    renderList();
}
// 오늘 기록 접기(2026-12-21 사용자 요청) — 화면을 열 때마다 접힘(기기에 기억하지 않음). 접혀 있어도 합계 한 줄(ri-sum)은 보인다.
let listOpen = false;
function setListOpen(on) {
    listOpen = !!on;
    $('ri-list-fold').setAttribute('aria-expanded', listOpen ? 'true' : 'false');
    $('ri-list-body').hidden = !listOpen;
    if (!listOpen && view) { $('ri-list-date').value = kstDate(); setViewDate(''); }   // 접을 때 지난 날짜를 보던 중이면 오늘로
    renderList();
}
function renderListHead() {
    const el = $('ri-list-date');
    if (!el) return;   // 옛 화면 파일
    $('ri-list-fold').textContent = view ? '지난 기록' : '오늘 기록';
    el.hidden = !listOpen;
    $('ri-list-today').hidden = !view || !listOpen;
    el.max = kstDate();
    if (document.activeElement !== el) el.value = view ? view.date : kstDate();   // 날짜를 고르는 중에는 건드리지 않는다
}
function renderList() {
    const list = listRows();
    const t = dayTotals(list);
    const day = view ? view.date : '오늘';
    $('ri-sum').textContent = view && view.msg ? view.msg
        : list.length ? `${day} ${t.boxes}박스 · ${t.parcels}건 · 상품 ${t.qty}개` : (view ? `${day} 기록이 없습니다.` : '오늘 기록이 아직 없습니다.');
    renderListHead();
    const edit = canEdit(), admin = isAdmin();
    $('ri-list').innerHTML = groupByBox(list).map(g => `<div class="ri-group">
        <div class="ri-group-head">${esc(g.box)} 박스 <span class="t-2">${g.n}건 · ${g.qty}개</span></div>
        ${g.parcels.map(r => `<div class="ri-parcel">
            <div class="ri-parcel-main">
                <div class="ri-parcel-wb">${r.ret ? `<span class="t-2">${normOtherWb(r.ret) ? '타택배' : '반품'}</span> ${esc(fmtWaybill(r.ret))} ` : ''}<span class="t-2">${esc(r.sender || '-')}</span></div>
                <div class="ri-parcel-sub">${r.orig ? `원운송장 ${esc(fmtWaybill(r.orig))}` : '원운송장번호 없음'}${r.ono ? ` · 주문번호 ${esc(r.ono)}` : ''}</div>
                <div class="ri-parcel-items">${r.items.map(it => esc(itemText(it))).join(' · ')}</div>${r.fee === null && !flagText(r) ? '' : `
                <div class="ri-parcel-sub"><b>${[...FLAGS.filter(f => r[f.k]).map(f => f.label), r.fee === null ? '' : `동봉 ${esc(feeText(r.fee))}`].filter(Boolean).join(' · ')}</b></div>`}
                <div class="ri-parcel-sub">${esc(r.by || '-')}${r.createdMs ? ' · ' + hhmm(r.createdMs) : ''}${edit && !view && r.v >= 2 ? ' · 합친 화면에서 저장(고치려면 관리자가 지우고 새로)' : ''}</div>
            </div>
            ${edit && editableRow(r) ? `<button type="button" class="d-btn d-btn-sm" data-edit="${esc(r.id)}">수정</button>` : ''}
            ${admin && !view ? `<button type="button" class="d-btn d-btn-sm d-btn-risk" data-remove="${esc(r.id)}">지우기</button>` : ''}
        </div>`).join('')}
    </div>`).join('');
}

// ───────── 카메라 바코드 스캔(html5-qrcode — js/return-defect.js 와 같은 판·SRI, 누를 때 받음) ─────────
const QR_LIB_URL = 'https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js';
const QR_LIB_SRI = 'sha384-c9d8RFSL+u3exBOJ4Yp3HUJXS4znl9f+z66d1y54ig+ea249SpqR+w1wyvXz/lk+';
let qrLibP = null;
const loadQrLib = () => {
    if (window.Html5Qrcode) return Promise.resolve(window.Html5Qrcode);
    if (qrLibP) return qrLibP;
    qrLibP = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = QR_LIB_URL; s.integrity = QR_LIB_SRI; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
        s.onload = () => (window.Html5Qrcode ? resolve(window.Html5Qrcode) : reject(new Error('Html5Qrcode 없음')));
        s.onerror = () => { qrLibP = null; s.remove(); reject(new Error('html5-qrcode 를 불러오지 못함')); };
        document.head.appendChild(s);
    });
    return qrLibP;
};
const makeSteady = () => makeTwice(TWICE_MS, OTHER_READS);
let seen = makeSeen(), twice = makeTwice(), steady = makeSteady();
/** 카메라 단추 — 켜져 있으면 끄기, 꺼져 있으면 지금 차례(운송장·상품) */
function renderScanBtn() {
    const on = $('ri-scan').getAttribute('aria-pressed') === 'true';
    $('ri-scan').textContent = on ? '스캔 끄기' : itemTurn() ? '상품 스캔' : '운송장 스캔';
    $('ri-turn').textContent = itemTurn() ? '상품 바코드를 네모 안에 비추세요.' : '운송장 바코드 전체가 네모 안에 들어오게 비추세요.';
}
function setScanUi(on) {
    mark.hide();
    $('ri-scan').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('ri-reader-wrap').hidden = !on;
    renderScanBtn();
}
// 켜기·끄기와 폰 화면이 꺼졌다 켜진 뒤 되살리기는 js/lib/camera-session.js
const scanCam = cameraSession({
    reader: 'ri-reader',
    lib: loadQrLib,
    options: () => {
        const F = window.Html5QrcodeSupportedFormats;
        const formats = F ? [F.CODE_128, F.ITF, F.CODE_39, F.EAN_13, F.QR_CODE].filter(v => v !== undefined) : undefined;
        return { formatsToSupport: formats, verbose: false, experimentalFeatures: { useBarCodeDetectorIfSupported: true } };
    },
    constraints: { facingMode: 'environment' },
    // 도구가 이 네모의 화면 크기로 줄여서 읽는다 — 운송장처럼 긴 바코드는 네모가 넓어야 읽힌다
    config: { fps: 10, qrbox: (w, h) => ({ width: Math.floor(w * 0.96), height: Math.max(100, Math.min(170, Math.floor(h * 0.5))) }) },
    allow: () => canEdit(),
    onText: (text) => {
        const now = Date.now(), wb = !!wbOf(text), other = !wb && !itemTurn() && !!normOtherWb(text);
        if (check) { if (seen.has(text, now)) seen(text, now, true); return; }   // 결과 확인 화면(저장하는 사이 포함) — 받지 않고, 놓쳤다는 안내도 하지 않는다
        if (now < dropped.till && String(text).trim() === dropped.text) return;
        if (saving) {   // 카메라로 읽은 글자는 칸에 남지 않는다 — 저장 뒤 '다시 찍어' 안내(SAVED_MISSED)
            const id = wbOf(text);
            if (id ? id === cur.wb || id === curOrig() : seen.has(text, now)) { if (!id) seen(text, now, true); return; }   // 이 건 라벨·앞에서 찍은 상품을 계속 비추는 중
            missedWhileSaving = true; setFindMsg(SAVING_PICK);
            return;
        }
        if (asking) { if (seen.has(text, now)) seen(text, now, true); return; }   // 확인창이 떠 있는 동안 — 받지 않고, 비추던 것은 창을 닫아도 바로 또 넣지 않게
        const still = steady(text, now);   // 읽을 때마다 센다 — 사이에 다른 바코드가 읽히면 처음부터
        if (wb && !seen.has(text, now) && !twice(text, now)) return;
        if (other && !seen.has(text, now) && !still && !exactProduct(String(text).trim())) return;
        if (seen(text, now, true)) {   // 같은 바코드를 비추는 동안은 한 번만 — 뗐다가 2.5초 뒤 다시 비추면 한 개 더(2026-12-30 전에는 계속 비추면 2.5초마다 늘었다)
            if (!itemTurn()) return;
            if (!camTexts.has(String(text).trim())) {
                if (stage !== 'scan' && !wb && prevTexts.has(String(text).trim()) && !mark.on()) markForm({ kind: 'warn', title: '앞에서 찍은 상품입니다. 이 건에 넣으려면 잠깐 뗐다가 다시 비춰 주세요.' });
                return;
            }
            if (stage === 'scan') setScanMsg('방금 찍은 상품입니다. 같은 상품이 더 있으면 [담은 상품]을 눌러 수량을 늘려 주세요.');
            else if (!mark.on()) markForm({ kind: 'warn', title: '이미 담은 상품입니다. 더 있으면 [+]를 누르거나 잠깐 뗐다가 다시 비춰 주세요.' });
            return;
        }
        onCam(text);
    },
    onOff: (why, err) => {
        setScanUi(false);
        const pc = stage === 'scan' && !isTouch(), steps = stage === 'scan' && !pc;   // PC 는 카메라가 꺼져도 스캐너 칸으로 계속한다
        if (steps) goStart(); else if (pc) { renderStep(); focusGun(); }
        if (why === 'gone' || why === 'denied') return;
        console.warn('[교환반품 입고] 카메라 꺼짐:', why, err && (err.name || err.message || err));
        showAlert(why === 'lib' ? '스캐너 도구를 불러오지 못했습니다. 네트워크를 확인한 뒤 다시 눌러 주세요.'
            : why === 'lost' ? (steps ? LOST_TEXT.replace('[스캔]', `[${$('ri-start-btn').textContent}]`) : pc ? LOST_TEXT.replace('[스캔]', '[카메라로 찍기]') : LOST_TEXT)
            : steps ? '카메라를 시작할 수 없습니다 — 카메라 권한을 확인해 주세요. 카메라 없이 넣으려면 [직접 입력]을 누르세요.'
            : pc ? '카메라를 시작할 수 없습니다 — 카메라 권한을 확인해 주세요. USB 스캐너로는 그대로 찍을 수 있습니다.'
            : '카메라를 시작할 수 없습니다 — 카메라 권한을 확인해 주세요. USB 스캐너는 송장 칸이나 상품 칸에 바로 찍으면 됩니다.', { title: paneHidden() ? '입고 스캔' : '스캔', isError: true });
    }
});
function startScan() {
    if (scanCam.wanted() || !editOk('dash.defectEdit')) return;
    seen = makeSeen(); twice = makeTwice(); steady = makeSteady();
    setScanUi(true);
    scanCam.start();
}
function stopScan() {
    scanCam.stop();
    setScanUi(false);
}

// ───────── 단계 화면(휴대폰 2026-12-23 · PC 2026-12-24) ─────────
const DROP_MS = 1500;
function setStage(v) {
    stage = v;
    $('ri-main').dataset.view = v;
    $('ri-main').toggleAttribute('data-steps', canEdit());
    renderStep();
    window.scrollTo(0, 0);
}
/** 처음 화면으로 — 카메라를 끈다. 찍던 건은 그대로 두고 [이어서 스캔]으로 돌아온다 */
function goStart(msg = '') {
    if (!cur.wb && !loadText()) cur.skip = cur.first = false;   // 담은 것이 없으면 다음 시작은 다시 운송장부터
    check = '';
    setStage('start');
    if (scanCam.wanted()) stopScan();
    setScanMsg('');
    renderHead(msg);
    renderCheck();
    focusStart();
}
/** 전체 입력 화면으로(직접 입력·오늘 기록·수정) */
function toForm() {
    check = '';
    if (stage !== 'form') { if (scanCam.wanted()) stopScan(); setStage('form'); setScanMsg(''); }
    renderCheck();
}
async function startFlow() {
    if (saving || !editOk('dash.defectEdit')) return;
    if (cur.editing) {
        if (!(await ask('고치던 내용을 저장하지 않고 스캔 화면으로 갈까요?', { title: '스캔 화면으로', okText: '저장 안 함', enterOk: false })) || saving) return;
        resetParcel();
    }
    commitBox();
    const b = curBox();
    if (!b) { if (stage !== 'start') goStart(); focusBox(); return; }
    if ($('ri-owb').value.trim() && !curOrig()) { toForm(); showResult('bad', '원운송장번호는 숫자 12자리입니다. 고치거나 지운 뒤 스캔 화면으로 가 주세요.'); $('ri-owb').focus(); return; }
    $('ri-box').blur();   // 자판 내리기
    if (cur.wb && !fieldWaybill($('ri-wb').value, cur.wb)) { $('ri-wb').value = fmtWaybill(cur.wb); renderSave(); }   // 덜 친 송장 칸 — 스캔 화면에는 칸이 없어 [확인]이 잠긴 채가 된다
    showResult('', '');
    setStage('scan');
    if (isTouch()) startScan(); else focusGun();
    if (!(await askBox(b))) { goStart('다른 사람이 쓰는 박스입니다 — 박스번호를 바꿔 주세요.'); focusBox(); return; }
    if (stage !== 'scan') return;
    if (cur.dup) openCheck('dup'); else if (itemTurn() && cur.items.length) openItems(); else focusGun();   // 운송장이 아직 없으면 운송장부터 찍는다
}
function renderStep() {
    $('ri-start-btn').textContent = cur.wb || cur.items.length ? '이어서 스캔' : '스캔 시작';
    $('ri-step-title').textContent = itemTurn() ? '상품을 찍어 주세요' : '운송장을 찍어 주세요';
    $('ri-step-sub').textContent = `${curBox() || '-'} 박스${cur.wb ? ` · 반품 ${fmtWaybill(cur.wb)}` : cur.skip ? ' · 운송장은 저장 전에 찍습니다' : cur.items.length ? ` · 담은 상품 ${itemsQty(cur.items)}개` : ''}`;
    $('ri-gun-row').hidden = isTouch();
    $('ri-step-cam').textContent = $('ri-scan').getAttribute('aria-pressed') === 'true' ? '카메라 끄기' : '카메라로 찍기';
    $('ri-step-redo').hidden = !itemTurn();
    $('ri-step-redo').textContent = cur.wb ? '운송장 다시' : '운송장 찍기';
    $('ri-step-skip').hidden = itemTurn();
    $('ri-step-items').hidden = !itemTurn() || !cur.items.length;
    $('ri-step-items').textContent = `담은 상품 ${itemsQty(cur.items)}개 — 확인하고 ${cur.wb ? '저장' : '운송장 찍기'}`;
}
/** 결과 확인 열기 — kind 'wb' 운송장 · 'item' 상품 · 'dup' 이미 기록됨 · 'cands' 옵션 고르기 */
function openCheck(kind) {
    if (stage !== 'scan') return;
    check = kind;
    checkNote = busyNote;
    busyNote = '';
    $('ri-gun').value = '';   // 찍는 도중 열림 — 앞부분이 남아 다음 바코드에 붙지 않게
    showResult('', '');   // 앞 결과를 지우고 다시 그린다(renderCheck)
    $('ri-check-body').scrollTop = 0;
    try { $('ri-check').focus({ preventScroll: true }); } catch (_) { /* 표시만 */ }   // 단추에 두면 블루투스 스캐너의 Enter 가 [확인]을 누른다
}
/** 담아 둔 상품 보기 — 방금 찍은 것이 아니라 [다시 스캔]이 없다 */
function openItems() { lastCode = ''; openCheck('item'); }
/** 운송장부터 다시 — 담은 상품이 있으면 묻는다 */
async function redoWb() {
    if (saving) return;
    const seq = parcelSeq, wb = cur.wb;
    if (keepLoad()) { dropWb(); return; }   // 상품부터 찍은 건 — 번호만 버린다
    const had = loadText();
    if (had && !(await ask(`${had}${marked() ? '을' : '를'} 저장하지 않고 운송장부터 다시 찍을까요?`, { title: '운송장 다시', okText: '저장 안 함', enterOk: false }))) { focusGun(); return; }
    if (seq !== parcelSeq || saving) { focusGun(); return; }
    forget(wb);
    resetParcel();
}
/** [상품 먼저 찍기] — 운송장을 뒤로 미룬다 */
function itemsFirst() {
    if (saving || asking || cur.wb) return;
    cur.skip = cur.first = true;
    freshTurn();
}
/** 미뤄 둔 운송장을 찍을 차례로 — 담은 상품·동봉은 그대로 */
function wbTurn() {
    if (saving) return;
    cur.skip = false;
    freshTurn();
    setScanMsg('운송장을 찍으면 담은 상품을 확인하고 저장할 수 있습니다. 바코드가 안 찍히면 [직접 입력]에서 번호를 적어 주세요.');
}
function freshTurn() { seen = makeSeen(); twice = makeTwice(); closeCheck(); renderScanBtn(); renderStep(); }   // 안내만 하고 넘긴 바코드를 계속 비추고 있어도 바로 받게
/** 상품부터 찍은 건의 운송장만 버리고 다시 */
function dropWb() {
    const wb = cur.wb;
    if (cur.senderSrc === 'hand' && cur.handWb === wb) { $('ri-sender').value = ''; cur.senderSrc = ''; }   // 그 번호를 보고 넣은 이름
    setWb('');
    cur.had = '';
    wbTurn();
    forget(wb);
}
/** 버린 바코드 — 잠깐 막았다가 다시 받는다 */
function forget(text) {
    dropped = { text: String(text || ''), till: Date.now() + DROP_MS };
    seen = makeSeen(); twice = makeTwice();
}
function closeCheck() {
    check = '';
    setScanMsg('');
    renderCheck();
    focusGun();
}
// ── PC 스캐너 칸 ──
const gunKeys = makeGunKeys();
let gunBusy = false;       // 앞에 찍은 것을 처리하는 중(상품 DB 를 받는 동안 등)
let checkNote = '';        // 결과 화면이 떠 있을 때 찍었다는 안내
let busyNote = '';         // 앞에 찍은 것을 처리하는 사이 또 찍음 — 곧 열릴 결과 화면에 보인다
/** 이 화면 위에 다른 창(확인창·알림 팝업·메뉴)이 떠 있나 — 그 창에 누른 Enter 가 뒤에 가린 [확인]을 누르지 않게 */
const covered = () => !!findOpenModal(document, { except: ['ri-check'] });
/** 커서를 스캐너 칸으로 — 결과 화면이 떠 있으면 그 화면으로(단추에 두면 스캐너의 Enter 가 누른다) */
function focusGun() {
    if (isTouch() || paneHidden() || stage !== 'scan' || asking || covered()) return;
    try { $(check ? 'ri-check' : 'ri-gun').focus({ preventScroll: true }); } catch (_) { /* 표시만 */ }
}
async function onGun() {
    const t = $('ri-gun').value.trim();
    $('ri-gun').value = '';
    if (stage !== 'scan' || check || asking) return;
    const cut = gunKeys.cut(Date.now());   // 글자는 결과 화면에서 다 받고 Enter 만 온 것(빈칸)도 알린다
    if (!t && !cut) return;
    if (cut || gunBusy || saving || covered()) { if (gunBusy) busyNote = GUN_AGAIN; setScanMsg(GUN_AGAIN, 'warn'); speak('다시 찍어 주세요'); return; }
    gunBusy = true;
    try { await onCam(t, true); } finally { gunBusy = false; busyNote = ''; }
}
/** 단계 화면의 키 — 어디에 커서가 있든 스캐너 글자는 칸으로, 결과 화면에서는 받지 않고 알린다. 사람이 누른 Enter = [확인] */
function onPcKey(e) {
    if (isTouch() || stage === 'form' || paneHidden() || e.ctrlKey || e.altKey || e.metaKey) return;
    const el = e.target, box = el && el.closest ? el : document.body;
    const kind = gunKeys.key(keyChar(e), Date.now(), !!check);   // 막아 둔 동안에도 센다 — 이어 온 Enter 를 사람이 누른 것으로 보지 않게
    if (asking) return;
    if (covered()) { if (box.id === 'ri-gun' && kind === 'char') e.preventDefault(); return; }   // 다른 창에 가려진 칸에 글자가 쌓이지 않게
    if (stage === 'start') {   // 처음 화면에서 바로 찍음 — [스캔 시작]만 눌리고 바코드가 사라지지 않게
        if (kind !== 'tail' || box.closest('input, textarea, select')) return;
        e.preventDefault();
        renderHead('방금 찍은 것은 넣지 않았습니다. 박스번호를 확인하고 [스캔 시작]을 누른 뒤 찍어 주세요.');
        speak('스캔 시작을 눌러 주세요');
        return;
    }
    if (box.id !== 'ri-gun' && box.closest('input, textarea, select, [contenteditable="true"]')) return;   // 다른 칸(퀵메뉴 찾기 등)에 치는 중
    if (!check) {
        if (kind === 'char' && e.key !== ' ' && box.id !== 'ri-gun') focusGun();   // 이 글자부터 칸에 들어간다
        else if (kind === 'tail' && box.id !== 'ri-gun') e.preventDefault();
        return;
    }
    if (kind !== 'enter' && kind !== 'stray' && kind !== 'tail') return;
    if (kind === 'enter' && !e.repeat && box.closest('button, a')) return;   // Tab 으로 고른 단추는 그대로
    e.preventDefault();
    if (kind === 'stray') {
        if (saving) { missedWhileSaving = true; return; }
        checkNote = check === 'cands' ? '방금 찍은 것은 넣지 않았습니다. 옵션을 먼저 골라 주세요.' : `방금 찍은 것은 넣지 않았습니다. ${check === 'dup' ? (keepLoad() ? '[운송장 다시 찍기]' : '[다음 운송장 스캔]') : check === 'item' ? `[${cur.wb ? '확인' : '운송장 찍기'}]이나 [상품 더 스캔]` : '[확인]'}을 먼저 눌러 주세요.`;
        renderCheck();
        speak('확인 먼저');
    } else if (kind === 'enter' && !e.repeat) {
        const b = $('ri-check-acts').querySelector('.ri-check-ok');
        if (b && !b.disabled) b.click();
    }
}
const setHtml = (el, html) => { if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; } };   // 같은 내용이면 그대로 — 누르는 사이 단추가 바뀌지 않게
/** 방금 찍은 상품을 제목 자리에 크게 — 상품명 · 옵션 · 코드(2026-12-29 사용자 요청) */
const itemTop = (it) => `<div class="ri-check-top ok item"><span class="ri-check-mark" aria-hidden="true">✓</span><h2 id="ri-check-title">${esc(it.n || (naming.has(it.c) ? '상품명 찾는 중' : '상품명 모름'))}</h2>
        ${it.n || it.o ? `<div class="ri-check-opt">${esc(it.o || '옵션 없음')}</div>` : ''}<div class="ri-check-code">${esc(it.c)}</div></div>`;
function renderCheck() {
    $('ri-check').hidden = !check;
    if (!check) { setHtml($('ri-check-body'), ''); setHtml($('ri-check-acts'), ''); return; }
    const top = (cls, mark, title) => `<div class="ri-check-top ${cls}"><span class="ri-check-mark" aria-hidden="true">${mark}</span><h2 id="ri-check-title">${title}</h2></div>`;
    const btn = (act, text, cls = '', off = false) => `<button type="button" class="d-btn ${cls}" data-go="${act}"${off ? ' disabled' : ''}>${text}</button>`;
    const okCls = 'd-btn-primary ri-check-ok', key = isTouch() ? '' : ' (Enter)';
    let body = '', acts = '';
    if (check === 'wb') {
        const m = $('ri-carrier-msg');
        body = `${top('ok', '✓', isOther() ? '타택배 송장을 찍었습니다' : '운송장을 찍었습니다')}<div class="ri-check-in">
            <div class="ri-check-big">${esc(fmtWaybill(cur.wb))}</div><div class="ri-check-sub">${isOther() ? 'CJ 송장(숫자 12자리)이 아닙니다. 라벨의 송장번호와 같은지 확인하고, 다르면 [다시 스캔]을 눌러 주세요.' + (PS.products.size ? '' : ' 상품 DB 를 아직 못 받아 상품 바코드인지 확인하지 못했습니다.') : '반품 송장번호'}</div>${orderBox()}
            <dl class="ri-check-dl"><dt>보내는분</dt><dd>${esc($('ri-sender').value.trim() || '모름')}</dd><dt>원운송장번호</dt><dd>${esc(fmtWaybill(curOrig()) || '모름')}</dd><dt>박스</dt><dd>${esc(curBox())}</dd></dl>
            ${cur.items.length ? `<div class="ri-alert warn">담은 상품 ${itemsQty(cur.items)}개${curOno() ? '와 적어 둔 주문번호' : ''}에 이 송장번호를 붙입니다. 같은 택배가 맞는지 확인해 주세요.</div>` : ''}
            ${m.hidden ? '' : `<div class="${m.classList.contains('warn') ? 'ri-alert warn' : 'ri-small t-2'}">${esc(m.textContent)}</div>`}</div>`;
        acts = btn('ok', '확인<small>' + (cur.items.length ? '담은 상품 확인으로' : '상품 스캔으로') + key + '</small>', okCls) + btn('again', '다시 스캔');
    } else if (check === 'dup') {
        const d = cur.dup || {};
        body = `${top('bad', '!', '이미 기록된 송장입니다')}<div class="ri-check-in">
            <div class="ri-check-big">${esc(fmtWaybill(cur.wb))}</div><div class="ri-check-sub">${esc(d.date)} · ${esc(d.box)} 박스에 저장돼 있습니다. 같은 송장은 한 번만 저장합니다.</div></div>`;
        const keep = keepLoad();   // 상품부터 찍은 건 — 라벨을 잘못 찍었을 수 있어 담은 상품을 말없이 지우지 않는다
        acts = (keep ? btn('again', `운송장 다시 찍기<small>${esc(loadText())} 그대로${key}</small>`, okCls) + btn('next', '담은 것 지우고 다음 운송장') : btn('next', '다음 운송장 스캔', okCls)) + (d.id && editableRow(d) && rows.some(r => r.id === d.id) ? btn('fix', '그 건 고치기') : '');
    } else if (check === 'cands') {
        body = `${top('ask', '?', '옵션을 골라 주세요')}<div class="ri-check-in"><div class="ri-cands">${$('ri-cands').innerHTML}</div></div>`;
        acts = btn('again', '다시 스캔');
    } else {
        const it = lastCode ? cur.items.find(x => x.c === lastCode) : null;   // 방금 찍은 상품(줄을 뺐으면 없음)
        const late = !cur.wb;   // 상품부터 찍음 — [확인] 자리가 운송장 차례로 가는 단추가 된다
        const why = $('ri-save').disabled && !saving && !(late && isOnline()) ? $('ri-save-msg').textContent : '', bad = $('ri-result');
        body = `${it ? itemTop(it) : top('ok', '✓', '담은 상품')}<div class="ri-check-in">
            <ul class="ri-items">${itemRows(cur.items)}</ul>
            <div class="ri-small t-2">${esc(curBox())} 박스 · ${late ? '송장번호 아직 없음' : `반품 ${esc(fmtWaybill(cur.wb))} · ${esc($('ri-sender').value.trim() || '보내는분 모름')}`}</div>
            ${orderBox()}
            ${bad.hidden ? '' : `<div class="${esc(bad.className)}" role="alert">${bad.innerHTML}</div>`}
            ${why ? `<div class="ri-alert warn">${esc(why)}</div>` : ''}</div>`;
        acts = flagBtn(FLAGS[0]) + btn('fee', feeLabel(), `ri-fee${cur.fee === null ? '' : ' on'}`, feeOff())
            + flagBtn(FLAGS[1])
            + (late ? btn('wb', `운송장 찍기<small>송장번호를 넣어야 저장됩니다${key}</small>`, okCls, saving) : btn('ok', saving ? '저장 중…' : `확인<small>저장하고 다음 운송장으로${key}</small>`, okCls, saving || $('ri-save').disabled)) + (it ? btn('undo', '다시 스캔', '', saving) : '') + btn('more', '상품 더 스캔', '', saving);
    }
    setHtml($('ri-check-body'), body);
    setHtml($('ri-check-acts'), (checkNote ? `<div class="ri-alert warn ri-check-note" role="alert">${esc(checkNote)}</div>` : '') + acts);
}
async function onCheckTap(e) {
    const c = e.target.closest('[data-cand]');
    if (c) { const x = cands[Number(c.dataset.cand)]; if (x) pick(x); return; }
    const b = e.target.closest('[data-go]');
    if (!b) { if (check === 'item') onItemTap(e); return; }
    const act = b.dataset.go, kind = check;
    if (saving) return;
    if (act === 'fee') { await typeFee(); return; }
    if (act === 'ono') { await typeOrder(); return; }
    const flag = FLAGS.find(f => f.k === act);
    if (flag) { toggleFlag(flag); return; }
    if (act === 'ok' && kind === 'item') { await save(); return; }   // 저장되면 resetParcel 이 이 화면을 닫고 운송장 차례가 된다. 실패하면 까닭이 여기 보인다
    if (act === 'wb') { wbTurn(); return; }
    if (act === 'ok' && cur.items.length) { openItems(); return; }   // 상품을 먼저 담은 건 — 이제 저장할 수 있다
    if (act === 'ok') { seen = makeSeen(); twice = makeTwice(); closeCheck(); return; }   // 상품 차례 — 앞 건과 같은 상품이어도 바로 받게
    if (act === 'more') { closeCheck(); return; }
    if (act === 'fix') { if (await dropOk()) startEdit(cur.dup.id); return; }
    if (act === 'next') { resetParcel(); return; }
    if (kind === 'dup') { dropWb(); return; }
    if (kind === 'wb') { redoWb(); return; }
    // 다시 스캔 — 방금 찍은 상품 줄만 찍기 전 수량으로(다른 줄에서 고친 것은 그대로)
    if (kind === 'item') {
        cur.items = cur.items.map(x => (x.c === lastCode ? { ...x, q: Math.min(x.q, lastPrevQ) } : x)).filter(x => x.q > 0);
        lastCode = '';
        renderItems();
    }
    $('ri-cands').hidden = true;
    camTexts.delete(lastText);
    forget(lastText);
    closeCheck();
}

// ───────── 권한에 따라 보이기 ─────────
function renderPerm() {
    $('ri-parcel').hidden = !canEdit();
    if (!canEdit()) { if (stage !== 'form') toForm(); }   // 보기만 — 오늘 기록
    else if (!viewReady) { viewReady = true; setStage('start'); focusStart(); }
    renderHead();
    renderSave();
    renderList();
}

// ───────── 이벤트 ─────────
function wire() {
    setStage('start');   // 권한이 나오면 renderPerm 이 다시 정한다
    $('ri-box').value = boxOf(lsGet(BOX_KEY));
    $('ri-box').addEventListener('change', () => commitBox());
    $('ri-box').addEventListener('keydown', (e) => { if (e.key !== 'Enter' || e.isComposing) return; e.preventDefault(); if (stage === 'start' && !isTouch()) { startFlow(); return; } commitBox(true); $('ri-box').blur(); });
    $('ri-box').addEventListener('input', () => { boxWarn = ''; renderHead(); renderSave(); });
    $('ri-wb').addEventListener('input', () => {
        if (cur.editing) return;
        const v = $('ri-wb').value, f = fmtWaybillTyping(v);
        if (f !== v) $('ri-wb').value = f;
        clearTimeout(typeTimer);
        offer = '';
        if (normOtherWb(f) && normOtherWb(f) !== cur.wb) typeTimer = setTimeout(() => commitField(), 1500);   // 타택배 — 다 친 것인지 알 수 없어 더 기다린다
        if (normWaybill(f) && normWaybill(f) !== cur.wb) typeTimer = setTimeout(() => commitField(), 700);   // 휴대폰은 저장 단추를 눌러도 칸을 벗어나지 않는다. 스캐너가 더 긴 바코드를 치는 중일 수 있어 잠깐 기다린다
        renderSave();
    });
    $('ri-wb').addEventListener('focus', () => { if (!cur.editing) try { $('ri-wb').select(); } catch (_) { /* 표시만 */ } });   // 번호가 든 칸에 스캐너로 찍으면 이어 붙지 않게
    $('ri-wb').addEventListener('change', () => commitField());
    $('ri-wb').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitField(true); } });
    $('ri-wb-other').addEventListener('click', async () => {
        const wb = offer;
        if (!wb || saving || asking || cur.editing || normOtherWb($('ri-wb').value) !== wb) return;
        await onWaybill(wb, 'field');
    });
    $('ri-ono').addEventListener('input', () => renderSave());
    $('ri-ono').addEventListener('change', () => { const v = normOrderNo(curOno()); if (v) $('ri-ono').value = v; renderSave(); });
    $('ri-ono').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        const t = scanCode(curOno());
        if ((cur.wb && normAnyWb(t) === cur.wb) || carrierLookup(carIdx, t) || exactProduct(t) || UNKNOWN_CODE_RE.test(normCode(t) || '')) { $('ri-ono').value = ''; setScanMsg('주문번호 칸에 바코드가 찍혔습니다. 넣지 않았으니 상품 칸에 다시 찍어 주세요.', 'warn'); renderSave(); return; }
        focusSearch();
    });
    $('ri-owb').addEventListener('input', () => {
        const v = $('ri-owb').value, f = fmtWaybillTyping(v);
        if (f !== v) $('ri-owb').value = f;
        cur.owbSrc = v.trim() ? 'hand' : '';
        cur.pairDup = null; cur.pairOk = false;   // 저장할 때 transaction 이 다시 본다
        renderCarrierMsg();
        renderSave();
    });
    $('ri-owb').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('ri-sender').focus(); } });
    // 직접 넣은 두 글자(홍동)는 가운데 *(홍*동) — typedSender. 칸을 벗어날 때(Enter·저장 단추 누름 포함) 바로 보이게
    $('ri-sender').addEventListener('change', () => { const v = $('ri-sender').value; if (v.trim()) $('ri-sender').value = typedSender(v); });
    $('ri-sender').addEventListener('input', () => { cur.senderSrc = 'hand'; cur.handWb = cur.wb; renderCarrierMsg(); emitState(); });
    $('ri-sender').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('ri-search').focus(); } });
    $('ri-dup').addEventListener('click', async (e) => {
        const b = e.target.closest('[data-dup-edit]'), next = e.target.closest('[data-dup-next]');
        if ((!b && !next) || saving || asking || !(await dropOk())) return;
        if (b) startEdit(b.dataset.dupEdit);
        else { resetParcel(); focusWb(); }
    });
    $('ri-scan').addEventListener('click', () => (scanCam.wanted() ? stopScan() : startScan()));
    $('ri-search').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        handleCode($('ri-search').value, 'manual');
    });
    $('ri-cands').addEventListener('click', (e) => { const b = e.target.closest('[data-cand]'); if (b && cands[Number(b.dataset.cand)]) { pick(cands[Number(b.dataset.cand)]); focusSearch(); } });
    $('ri-items').addEventListener('click', onItemTap);
    $('ri-save').addEventListener('click', save);
    $('ri-reset').addEventListener('click', () => { if (saving) return; resetParcel(); focusWb(); });
    $('ri-list').addEventListener('click', (e) => {
        const ed = e.target.closest('[data-edit]'); if (ed) { startEdit(ed.dataset.edit); return; }
        const rm = e.target.closest('[data-remove]'); if (rm) removeParcel(rm.dataset.remove);
    });
    $('ri-list-date')?.addEventListener('change', () => setViewDate($('ri-list-date').value));
    $('ri-list-today')?.addEventListener('click', () => { $('ri-list-date').value = kstDate(); setViewDate(''); });   // 날짜 칸에 커서가 있어도 오늘로
    $('ri-list-fold')?.addEventListener('click', () => setListOpen(!listOpen));
    window.addEventListener('online', renderSave);
    window.addEventListener('offline', renderSave);
    window.addEventListener('pagehide', () => { if (stage === 'scan') goStart(); else if (scanCam.wanted()) stopScan(); });
    $('ri-start-btn').addEventListener('click', startFlow);
    $('ri-to-scan').addEventListener('click', startFlow);
    ['ri-to-form', 'ri-step-form'].forEach(id => $(id).addEventListener('click', () => { toForm(); focusStart(); }));
    $('ri-step-end').addEventListener('click', () => goStart());
    $('ri-step-redo').addEventListener('click', () => (cur.wb ? redoWb() : wbTurn()));
    $('ri-step-skip').addEventListener('click', itemsFirst);
    $('ri-step-items').addEventListener('click', openItems);
    $('ri-check').addEventListener('click', onCheckTap);
    $('ri-fee').addEventListener('click', typeFee);
    for (const f of FLAGS) $(f.id).addEventListener('click', () => toggleFlag(f));
    $('ri-gun').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); onGun(); } });
    $('ri-step-cam').addEventListener('click', () => { if (scanCam.wanted()) stopScan(); else startScan(); renderStep(); focusGun(); });
    document.addEventListener('keydown', onPcKey, true);
    // 자정이 지나면 오늘 목록을 새 날짜로(1분마다 날짜만 본다 — 읽기 없음). 고치는 중인 어제 건은 그대로 저장할 수 있다(36시간)
    setInterval(() => {
        if (carDocs.some(d => d.exp <= Date.now())) { carDocs = carDocs.filter(d => d.exp > Date.now()); indexCarrier(); }   // 10일이 지난 목록은 화면이 켜져 있어도 안 쓴다
        if (!unCarrier && carFail && carFail !== 'permission-denied') startCarrier();
        if (!unwatch || kstDate() === watchDate) return;
        startWatch();
        renderListHead();
    }, 60000);
}

function loadMemberName(user) {
    getDoc(CONFIG_REF).then((snap) => {
        if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
        const name = memberNameFor(snap.exists() ? snap.data().memberEmails : null, user.email);
        me = { ...me, name: name || '' };
        if (name) shellCtx({ signedIn: true, uid: user.uid, memberName: name });
    }).catch((e) => console.warn('[교환반품 입고] 설정 읽기 실패:', e && e.code));
}

wire();
renderHead();
renderItems();
// 권한 판정이 나오면 목록 구독·기록 칸(로그인 바뀜 포함)
onPerm(() => {
    if (!auth.currentUser) return;
    if (canView() && !unwatch) startWatch();
    if (!canView()) { stopWatch(); rows = []; view = null; viewSeq++; }
    if (canEdit()) startCarrier(); else stopCarrier();
    renderPerm();
});
let lastUid = '';
onAuthStateChanged(auth, async (user) => {
    const uid = user ? user.uid : '';
    if (lastUid !== uid) stopCarrier();
    if (lastUid && lastUid !== uid) { view = null; viewSeq++; if (uid) resetParcel(); renderList(); }   // 로그아웃·다른 계정 — 앞 사람이 보던 지난 날짜 목록·적던 건을 남기지 않는다
    lastUid = uid;
    shellCtx(user ? { signedIn: true, uid: user.uid } : { signedIn: false });
    $('ri-loading').hidden = true;
    if (!user) {
        stopWatch();
        rows = [];
        resetParcel();
        renderList();   // 가려진 목록에도 앞 사람 기록을 남기지 않는다
        $('ri-gate').hidden = false;
        $('ri-main').hidden = true;
        if (scanCam.wanted()) stopScan();
        viewReady = false;
        return;
    }
    me = { email: String(user.email || '').toLowerCase(), name: '' };
    loadMemberName(user);
    $('ri-gate').hidden = true;
    $('ri-main').hidden = false;
    if (canView() && !unwatch) startWatch();
    startCarrier();
    renderPerm();
    ensureCatalog().catch(() => { /* 찾을 때 다시 시도 */ });   // 첫 스캔 전에 미리 받아 둔다
    focusStart();
});

// ───────── 교환반품 스캔 모드(js/return-scan.js 가 부른다) ─────────
function focusStart() {
    if (paneHidden() || isTouch() || !canEdit() || $('ri-main').hidden) return;
    if (stage === 'scan') { focusGun(); return; }
    if (stage === 'start') { $(curBox() ? 'ri-start-btn' : 'ri-box').focus(); return; }
    if (!$('ri-box').value) $('ri-box').focus(); else if (cur.wb) $('ri-search').focus(); else $('ri-wb').focus();
}
/** 누른 단추가 사라지거나 다시 그려지면 커서가 바탕으로 떨어져 USB 스캐너의 다음 바코드가 사라진다 — PC 는 상품 칸으로 */
function focusSearch() {
    if (stage === 'scan') { focusGun(); return; }
    if (!paneHidden() && !isTouch() && !scanCam.wanted()) $('ri-search').focus();
}
/** PC — 다음 운송장을 찍을 수 있게 송장 칸으로 */
function focusWb() {
    if (stage === 'scan') { focusGun(); return; }
    if (!paneHidden() && !isTouch() && !scanCam.wanted()) $('ri-wb').focus();
}
/** [불량]으로 바꿀 때 — 카메라만 끈다. 작성 중인 건·저장은 그대로(돌아오면 이어서) */
export function leaveMode() {
    if (stage === 'scan') goStart();
    if (scanCam.wanted()) stopScan();
}
/** [입고]로 돌아올 때 — 저장 단추 다시 판정(그 사이 연결됨), PC 는 입력칸에 커서 */
export function enterMode() {
    startCarrier();
    renderSave();
    focusStart();
}
