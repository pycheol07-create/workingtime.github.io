// === js/return-intake.js — 교환반품 입고 스캔(return-scan.html, 2026-12-11 1차 · 2026-12-14 한 화면으로 · 2026-12-21 불량 합침) ===
// 교환반품 스캔(return-scan.html, js/return-scan.js)이 불러온다. 작성 중·읽는 중은 'return-scan:state' 이벤트(참거짓만)로 알린다(새로고침 안내 때 묻기).
// 박스번호를 정해 두고 건(택배)마다 ① [라벨 찍기] → 폰 안 글자 인식으로 송장번호·보내는분 → 사람이 확인·고침(자동 확정 없음)
//   ② 든 상품을 바코드 스캔·검색으로 고르면 사유 패널(js/return-reason.js) — [정상] 또는 불량 사유 → 수선가능/수선불가 를 골라야 줄이 들어간다(수량 ±)
//   ③ [이 건 저장] → 다음 건.
//   입고·불량 합치기(2026-12-21 사용자 결정 — 옛 [불량] 칸 없앰): 줄마다 정상(g 'n')/불량(g 'd' + 사유·메모·수선·분류). 반품서 줄은 '사유 미선택'으로
//     들어오고 줄의 [사유 고르기]나 [남은 줄 모두 정상]으로 정한다 — 미선택 줄이 있으면 저장 막음. 사유를 고르는 중 다른 상품을 찍으면 앞 상품은 미선택 줄로 남긴다
//     (수량을 잃지 않게), [취소]·Esc 는 넣지 않는다. 저장 transaction 에서 불량 줄을 ReturnDefects 건 연결 줄(p = 이 건 문서 id)로 같이 쓴다
//     (js/lib/return-intake.js defectPlan — 수량이 바뀐 줄만, 빠진 줄은 0). 관리자 [지우기]는 그 줄들도 같이 지운다.
//   저장: ReturnParcels/{parcelIdOf(송장)}(js/lib/return-intake.js) — runTransaction 으로 '없을 때만 만들기'(같은 송장 두 번 못 넣음).
//     연결이 없으면 transaction 이 안 되므로 '연결 필요'로 멈춘다(대기열에 쌓지 않음 — 중복 검사를 서버에서 해야 해서).
//   송장을 넣으면 먼저 오늘 목록·서버 문서로 '이미 기록됨(날짜·박스)'을 알리고 멈춘다.
//   사진: 파일 칸에서 받은 Blob → 원본 canvas(js/ocr-engine.js photoSource, 긴 변 3200 까지) → 저장용 JPEG(js/return-photos.js makeShot)
//     → 판마다 영역 canvas(ocrView) → 인식 → canvas 비움·파일 칸 비움. 글자 인식은 폰 안에서만 한다.
//   사진 저장(2026-12-16): 글자를 읽기 전에 저장용 사진을 먼저 만든다(못 읽거나 직접 입력해도 남게). [이 건 저장] 때 그 문서 id 로 대기열에 넘기고 바로 다음 건
//     — 회사 저장소(Storage returnParcels/{문서 id}/)에 뒤에서 올린다. 사진이 안 돼도 글자 인식·기록 저장은 그대로 된다. 교환반품 권한이 있는 직원만 본다.
//     저장 전 사진은 cur.shots(화면 메모리)에만 — [새 건]·로그아웃이면 버린다. 놓친 사진은 목록의 [+ 송장]·[+ 반품서](36시간 안)로 붙인다.
//     버킷 수명주기 규칙(returnParcels/ 90일)을 콘솔에서 켜야 실제로 지워진다 — 2026-12-16 현재 안 켬(그래서 화면에 지우는 날을 적지 않는다).
//     넣을 번호는 '원운송장번호'(2026-12-11 실사) — 최대 3판(readLabel 위 설명). 원운송장 라벨 글자를 못 찾으면 라벨 오른쪽에 두 번 찍힌 번호로 짐작(guessOrig, 꼭 확인 안내), 그것도 없으면 후보 단추만.
//   상품: 1차 = [반품서 찍기](교환반품서 사진 → 상품코드·수량, readSlip) — 상품 DB 에 있는 코드만 s 'ocr' 줄로(자동 저장 없음, 줄마다 확인·±·빼기).
//     반품서가 없거나 못 읽은 줄은 바코드 스캔·검색(대체 길). 같은 코드가 이미 있으면 더하지 않고 반품서 수량으로 덮는다(이중 입력 방지).
//     사람이 ±·✕ 로 고친 줄은 반품서를 다시 찍어도 덮지 않는다. 반품서 줄에 같은 코드 바코드를 찍으면 수량은 그대로(확인만). 읽는 동안 저장 막음.
//     인식 도구는 [라벨 찍기]를 처음 누를 때 받는다(화면을 열 때 미리 받지 않음).
//   기기에 남기는 것은 박스번호뿐(localStorage 'returnIntake.box') — 송장·이름·사진은 남기지 않는다. 인식 글자는 콘솔에도 찍지 않는다.
//   엑셀 받기는 2026-12-21 사용자 요청으로 이 화면에서 뺐다 — 데이터 관리 '교환반품 입고 이력'(2026-12-22, js/ui-history-intake.js)에서 받는다. 사진의 엑셀용 사본(_x)은 그 엑셀이 쓴다.
//   오늘 기록은 처음엔 접혀 있다(합계 한 줄만, 제목을 누르면 펼침 — setListOpen).
//   오늘 목록: 오늘(한국 날짜) 문서를 onSnapshot, 박스별 묶음. 기록 권한이면 같은 날 건을 [수정](송장·날짜는 못 바꿈), 관리자는 [지우기](사진 → 문서).
//     날짜 칸으로 지난 날짜를 고르면 그날 문서를 한 번만 읽어 보여 준다(view). 오늘 구독은 중복 확인에 쓰므로 계속 둔다.
//   상품 찾기: 상품 DB ProductCatalog — products-store loadCatalog + lib/insp-manual findCandidates·quickPick.
// 권한: 보기 dash.defect · 기록 dash.defectEdit(교환반품 불량 기록과 같은 기능, 규칙도 같음). 지우기는 관리자.
// 반품서 OCR(3차)은 아직 없다 — 그때 [반품서 찍기] 단추와 lib 의 상품 줄 후보 함수를 더한다(줄의 s = 'ocr').
import { initializeFirebase } from './config.js?v=f37aaf429f84-7da08469';
import { setShellContext, onBeforeLeave, leaveAlreadyConfirmed } from './app-shell-bridge.js?v=46a1a2e45ae0-82102f28';
import { memberNameFor } from './app-shell-data.js?v=c8375d47ba04-36c9f418';
import { escapeHtml as esc, showAlert, showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';
import { S as PS } from './products-store.js?v=242b0d96a46a-cc078cfc';
import { ensureCatalog as ensureSharedCatalog } from './return-catalog.js?v=f8146c61ae2d-54464d01';
import { findCandidates, quickPick } from './lib/insp-manual.js?v=25e0bc0396d2-21f87941';
import { cameraSession, LOST_TEXT } from './lib/camera-session.js?v=2054c0def202-ae8dd5ee';
import {
    normBox, normCode, kstDate, DATE_RE, normWaybill, fmtWaybill, fmtWaybillTyping, parseWaybill, mergeWaybill, guessOrig, pickWaybill, parseSender, parseSenderEx, SENDER_WEAK, normSender, typedSender, nameFromLine, nameFromTap, parseSlipLines, mergeSlip, applySlip,
    parcelIdOf, addUnit, assignLine, allNormal, unassignedCount, gradeText, lineKey, defectPlan, bumpItem, removeItem, itemsQty, checkParcel, parcelDocOf, parcelRowOf, editableRow, expireAtMs, EDIT_HOURS,
    groupByBox, dayTotals, itemText, ITEMS_MAX,
    PHOTO_KINDS, PHOTO_MAX, SHOT_SLIP_MAX, addShot, photosOf, photoAddable, photoTiles, wbSwapped
} from './lib/return-intake.js?v=641b7f9d30b7-867f0b66';
import { boxGate } from './lib/return-defect.js?v=ff3355ae6eed-bbbeca0d';
import { reasonPanel } from './return-reason.js?v=025f0446d20c-2d2b498a';
import { makeShot, onQueue, enqueue, retryAll, queueState, pendingOf, clearLost, clearQueue, holdQueue, releaseQueue, dropQueued, thumbUrl, thumbNow, clearThumbs, fullUrl, deletePhotos } from './return-photos.js?v=7e6d708105a6-2138d619';
import { recognize, photoSource, ocrView, measureSkew, releaseCanvas, stopOcr, ocrReady, withTimeout } from './ocr-engine.js?v=2b0a6caba7e6-83a247db';
import { labelRoi, subArea, senderLines, lineScaleLong, wordLines, medianLineH, viewToArea, LINE_PAD, inkLines, lineRank } from './lib/ocr-layout.js?v=a92ed1a111bd-f3aecb3a';
import { preloadRec, waitRec, recEnabled, recReady, readRecLine, stopRec, recStored, recDiag, recMB, REC_WAIT_MS, REC_LINE_WAIT_MS } from './paddle-engine.js?v=d35781916595-23ff6baa';
import { nameConf, nameMinConf, shouldSwapName, recGood, pickLineName, REC_SWAP_MIN } from './lib/paddle-rec.js?v=9b31d928e173-2b8f7efd';
import { passReport, areaText, errKind } from './lib/ocr-diag.js?v=cce6bcc350be-618cd3db';
import {
    doc, getDoc, getDocs, collection, query, where, onSnapshot, runTransaction, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { canFeature, currentPerm, editOk, onPerm } from './feature-gate.js?v=4f86d5c8b729-cda21766';

const { db, auth } = initializeFirebase();
const COL = 'ReturnParcels';
const DEFECT_COL = 'ReturnDefects';   // 불량 줄(건 연결 줄 — 저장 transaction 에서 같이 씀)
const CONFIG_REF = doc(db, 'artifacts', 'team-work-logger-v2', 'config', 'mainConfig');
const BOX_KEY = 'returnIntake.box';
const UNKNOWN_CODE_RE = /^S[0-9]{4,12}$/;   // 상품 DB 에 없을 때 이름 없이 받아 주는 모양(불량 기록과 같음)
const SAVE_MS = 15000;                      // 저장(transaction) 한도 — 넘으면 '연결 필요'
// 인식 진단(2026-12-14) — return-scan.html?diag=1 로 켜면 이 기기에 기억(?diag=0 끔). 읽은 글자를 모양만(이름·번호는 ㅁ·9) 화면에 보여 준다(js/lib/ocr-diag.js).
//   실제 사진을 AI 에 보내지 않고 어디서 못 읽는지 찾으려고. 기기에 저장하거나 보내지 않는다(화면 칸에만, 사람이 복사).
const DIAG_KEY = 'returnScan.diag';

const $ = (id) => document.getElementById(id);
const paneHidden = () => { const p = $('rs-pane-intake'); return !!(p && p.hidden); };   // 입고 칸이 아직 안 보임(불러오는 중)
// 상단바 연결 — 같은 계정이면 이미 있는 이름(memberName)을 합쳐서 넘긴다(늦게 온 {signedIn, uid} 가 이름을 지우지 않게, 12/14 리뷰)
const shellCtx = (ctx) => {
    const prev = window.__appShellCtx;
    if (ctx && ctx.signedIn && !ctx.memberName && prev && prev.signedIn && prev.uid === ctx.uid && prev.memberName) ctx = { ...ctx, memberName: prev.memberName };
    setShellContext(ctx);
};
const canView = () => canFeature('dash.defect') || canFeature('dash.defectEdit');
const canEdit = () => canFeature('dash.defectEdit');
const isAdmin = () => !!(currentPerm() && currentPerm().isAdmin);
const isOnline = () => navigator.onLine !== false;
const uidNow = () => (auth.currentUser ? auth.currentUser.uid : '');   // 사진을 만들거나 저장하는 사이 계정이 바뀌었나

let me = { email: '', name: '' };
let rows = [];             // 오늘 건(parcelRowOf)
// 같은 박스번호를 오늘 다른 사람이 쓰고 있으면 묻는다(2026-12-21 — 막지는 않음, 나눠 하는 박스일 수 있어서). 오늘 구독(rows)만 본다 — 더 읽지 않음
const askBox = boxGate({ rows: () => rows, me: () => me.email, date: () => watchDate || kstDate(), kind: 'intake',
    confirm: (msg) => showConfirm(msg, { title: '박스번호 확인', okText: '같은 박스 맞음', cancelText: '박스번호 바꾸기', enterOk: false }) });
let watchDate = '';
let view = null;           // 지난 날짜 보기 { date, rows, msg } — null 이면 오늘
const listRows = () => (view ? view.rows : rows);   // 지금 보이는 목록
let unwatch = null;
// 지금 만드는(또는 고치는) 건 — 송장·이름은 이 변수와 입력칸에만(기기 저장 없음)
//   shots = 저장 때 같이 올릴 사진(js/return-photos.js makeShot 결과, 화면 메모리에만) · lastWb = 이 건에 마지막으로 들어 있던 12자리 송장번호
//   wbAsk = 라벨을 새로 찍었는데 번호를 못 읽음(다음에 넣는 번호가 새 라벨 번호) · swap = 송장번호가 바뀌었다는 안내 { from, slips(그때 있던 앞 건일 수 있는 사진) }
//   swapAll = 이미 기록된 번호를 손으로 지우고 다른 번호를 넣는 중 — 찍어 둔 송장 사진도 앞 건 것일 수 있어 함께 묻는다(라벨을 새로 찍으면 풀림)
//   dupLate = '이미 기록됨' 답이 늦게 와서 그 사이 사진이 바뀜([붙이기] 전에 묻는다)
const newParcel = () => ({ editing: null, items: [], dup: null, wbCands: [], shots: [], lastWb: '', wbAsk: false, swapAll: false, swap: null, dupLate: false });
let cur = newParcel();
let cands = [];            // 상품 옵션 고르기 후보
let saving = false;
let ocrBusy = false;
let dupSeq = 0;
let parcelSeq = 0;         // 건이 바뀔 때마다(새 건·수정) +1 — 인식 도중 바뀌면 끝난 결과를 버린다

// ───────── 작은 도구 ─────────
const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* 저장 막힘 — 이 화면 동안만 기억 */ } };
let diagMem = '';   // localStorage 가 막힌 기기 — 이 화면 동안만
(() => {
    try {
        const v = new URLSearchParams(location.search).get('diag');
        if (v === '1') { diagMem = '1'; lsSet(DIAG_KEY, '1'); }
        else if (v === '0') { diagMem = '0'; try { localStorage.removeItem(DIAG_KEY); } catch (_) { /* 무시 */ } }
    } catch (_) { /* 주소 못 읽음 — 끈 채로 */ }
})();
const diagOn = () => (diagMem || lsGet(DIAG_KEY)) === '1';
let diagLog = null;   // 읽는 동안 판마다 {n, tag, psm, w, h, angle, conf, text} — 진단이 꺼져 있으면 null
// cut = 읽는 도중 [새 건]·[수정]이 눌려 남은 판을 건너뜀(2026-12-14 리뷰 — 결과 줄을 '못 읽음'으로 오해하지 않게)
function showDiag(kind, head, cut = false) {
    const log = diagLog;
    diagLog = null;
    if (!log || !$('ri-diag')) return;   // 꺼짐, 또는 옛 화면 파일(진단 칸 없음)
    const body = [`${kind === 'slip' ? '반품서' : '라벨'} 진단(이름·주소·번호는 ㅁ·9 로 가림)`,
        ...(cut ? ['※ 읽는 도중 [새 건]·[수정]이 눌려 남은 판은 건너뜀 — 이 진단은 다시 찍어서 보세요'] : []),
        ...head, '', ...log.map(p => passReport(p, kind))].join('\n');
    $('ri-diag-text').value = body;
    $('ri-diag-old').hidden = true;
    $('ri-diag').hidden = false;
    $('ri-diag').open = true;
    $('ri-diag-msg').textContent = '';
}
/** [새 건]·저장 뒤 — 진단 칸은 남기되 '앞 건' 표시(지금 건 진단으로 오해하지 않게) */
function markDiagOld() { const o = $('ri-diag-old'); if (o && $('ri-diag') && !$('ri-diag').hidden) o.hidden = false; }
const isTouch = () => { try { return matchMedia('(pointer: coarse)').matches; } catch (_) { return false; } };
const hhmm = (ms) => { if (!ms) return ''; const d = new Date(ms + 9 * 3600 * 1000); return d.toISOString().slice(11, 16); };
const errText = (e) => (e && e.code === 'permission-denied'
    ? '권한이 없습니다 — 이 기기 시계(날짜·시각)가 맞는지 먼저 확인하고, 맞으면 관리자에게 교환반품 기록 권한을 요청하세요.'
    : '연결 필요 — 저장하지 못했습니다. 연결을 확인한 뒤 다시 눌러 주세요.');

function setFindMsg(text, ok = false) {
    const el = $('ri-find-msg');
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
    el.hidden = !text;
}
function showResult(cls, html) {
    const box = $('ri-result');
    box.className = `ri-result ${cls}`;
    box.innerHTML = html;
    box.hidden = !html;
}
function showError(text) { $('ri-error').textContent = text || ''; $('ri-error').hidden = !text; }
const setOcrMsg = (text) => { $('ri-ocr-msg').textContent = text || ''; };

// 음성 안내 — 아이폰은 화면을 누른 순간 한 번 풀어야 나중 음성이 난다(js/supplies-io.js 와 같은 방법)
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
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'ko-KR'; u.rate = 1.1;
        lastUtter = u;
        if (speechSynthesis.speaking || speechSynthesis.pending) {
            speechSynthesis.cancel();
            setTimeout(() => { try { if (lastUtter === u) speechSynthesis.speak(u); } catch (_) { /* 무시 */ } }, 120);
        } else speechSynthesis.speak(u);
    } catch (_) { /* 음성 없음 */ }
}
const buzz = (p = 40) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (_) { /* 없음 */ } };

// ───────── 박스 ─────────
const curBox = () => normBox($('ri-box').value);
// ask = Enter 로 정했을 때만 겹침을 묻는다 — 칸을 벗어날 때(change)는 묻지 않는다: 바로 [이 건 저장]을 누르면 그 탭 사이에 창이 끼어 저장 탭이 사라져서(12/21 리뷰). 저장 전에 다시 본다
function commitBox(ask = false) {
    const raw = $('ri-box').value;
    const b = normBox(raw);
    if (b) { $('ri-box').value = b; lsSet(BOX_KEY, b); }
    renderHead(raw && !b ? '박스번호는 영문·숫자·하이픈 20자까지입니다(예: 10-4).' : '');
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
const curWb = () => normWaybill($('ri-wb').value);
function setWb(v, { check = false } = {}) {   // 라벨에서 읽은(또는 고른) 번호
    $('ri-wb').value = fmtWaybillTyping(v);
    $('ri-wb').classList.toggle('check', !!check && !!curWb());
    noteSwap();
    onWbChange();
}
/** 새 라벨의 번호가 이 건에 들어 있던 번호와 다르고 반품서 사진이 이미 있으면 안내 — 같은 번호·첫 번호·손으로 고친 것에는 안 뜬다 */
function noteSwap() {
    const wb = curWb(), slips = cur.shots.filter(s => cur.swapAll || s.kind === 's');
    cur.wbAsk = false;
    cur.swapAll = false;
    // 앞 번호로 돌아왔으면 그때 사진은 맞고, 안내 뒤에 찍은 것만 다시 확인 대상
    const back = cur.swap && cur.swap.from === wb ? cur.swap.slips : [];
    const ask = slips.filter(s => !back.includes(s));
    if (wbSwapped(cur.lastWb, wb, ask.length)) cur.swap = { from: cur.lastWb, slips: ask };
    renderSwap();
}
/** 아직 확인할 것이 남았나 — 앞 번호로 돌아왔거나 그 반품서 사진을 뺐으면 아님 */
const swapSlips = () => (cur.swap && curWb() !== cur.swap.from ? cur.shots.filter(s => cur.swap.slips.includes(s)) : []);
/** 안내에 적을 이름 — 송장 사진까지 앞 건 것일 수 있으면 '찍은 사진'. 확인할 것이 없으면 '' */
const swapWhat = () => { const l = swapSlips(); return !l.length ? '' : l.some(s => s.kind === 'l') ? '찍은 사진' : '반품서 사진'; };
function renderSwap() {
    const el = $('ri-swap');
    if (!el) return;   // 옛 화면 파일에는 없다
    const what = swapWhat();
    el.hidden = !what;
    if (what && $('ri-swap-text')) { $('ri-swap-text').textContent = `송장번호가 바뀌었습니다 — ${what}·상품이 이 건 것인지 확인하세요.`; $('ri-swap-drop').textContent = `${what} 빼기`; }
}
function dropSwapSlips() {
    const bad = swapSlips(), what = swapWhat();
    if (!bad.length) return;
    cur.swap = null;
    setShots(cur.shots.filter(s => !bad.includes(s)), `${what} ${bad.length}장을 뺐습니다 — 상품 줄도 이 건 것인지 확인하세요.`);
}
function renderWbCands() {
    const list = cur.wbCands || [];
    $('ri-wb-cands').innerHTML = list.map((c, i) => `<button type="button" class="ri-chip" data-wbc="${i}">${esc(c.text)}${c.fixed ? ' <small>보정</small>' : ''}</button>`).join('');
    $('ri-wb-cands').hidden = !list.length;
}
/** 송장이 바뀌면 — 오늘 목록 먼저, 없으면 서버 문서로 '이미 기록됨'을 본다(고치는 중에는 안 봄) */
async function onWbChange() {
    const wb = curWb(), shots0 = cur.shots;
    cur.dup = null;
    cur.dupLate = false;
    if (wb && !cur.editing) cur.lastWb = wb;
    renderSwap();
    renderDup();
    renderSave();
    if (!wb || cur.editing) return;
    const local = rows.find(r => r.wb === wb);
    if (local) { cur.dup = local; renderDup(); renderSave(); return; }
    if (!canView()) return;
    const seq = ++dupSeq;
    try {
        const s = await withTimeout(getDoc(doc(db, COL, parcelIdOf(wb))), 10000, '확인');
        if (seq !== dupSeq || curWb() !== wb) return;
        cur.dup = s.exists() ? (parcelRowOf(s.id, s.data()) || { date: '?', box: '?' }) : null;
        cur.dupLate = ocrBusy || cur.shots !== shots0;
    } catch (e) {
        if (seq !== dupSeq) return;
        console.warn('[교환반품 입고] 중복 확인 실패:', e && (e.code || e.message));
        // 확인을 못 해도 저장 때 transaction 이 다시 본다
    }
    renderDup();
    renderSave();
}
function renderDup() {
    const d = cur.dup;
    $('ri-dup').hidden = !d;
    if (!d) { $('ri-dup').innerHTML = ''; return; }
    const fix = d.id && canEdit() && editableRow(d) ? ` <button type="button" class="d-btn d-btn-sm" data-dup-edit="${esc(d.id)}">그 건 고치기</button>` : '';
    // 저장이 시간 초과로 보였지만 실제로는 저장된 건 — 찍어 둔 사진을 그 건에 붙일 수 있게(2026-12-16)
    const add = cur.shots.length && canEdit() && !cur.editing && photoAddable(d, Date.now(), pendingOf(d.id).length)
        ? ` <button type="button" class="d-btn d-btn-sm" data-dup-photo="${esc(d.id)}"${ocrBusy || saving ? ' disabled' : ''}>찍은 사진 ${cur.shots.length}장을 그 건에 붙이기</button>` : '';
    $('ri-dup').innerHTML = `<b>이미 기록된 송장입니다</b> — ${esc(d.date)} · ${esc(d.box)} 박스. 같은 송장은 한 번만 저장합니다.${fix}${add}`;
}

// ───────── 저장할 사진(2026-12-16) ─────────
// 찍은 사진 줄 — 송장은 마지막 1장, 반품서는 3장까지(lib addShot). ✕ 로 뺄 수 있다. 미리보기는 작은 사본으로만
let shotsNote = '';   // 사진을 못 만들었거나 반품서가 넘쳤을 때 안내
function dropShotUrls(list) { for (const s of (list || [])) if (s && s.url) { URL.revokeObjectURL(s.url); s.url = ''; } }
function setShots(next, note = '') {
    dropShotUrls(cur.shots.filter(s => !next.includes(s)));
    cur.shots = next;
    shotsNote = note;
    renderShots();
}
function renderShots() {
    if ($('ri-shots')) {   // 옛 화면 파일이 남은 기기에는 없다
        $('ri-shots-list').innerHTML = cur.shots.map((s, i) => {
            if (!s.url) s.url = URL.createObjectURL(s.thumb);
            return `<div class="ri-shot-item"><img src="${esc(s.url)}" alt="찍은 ${PHOTO_KINDS[s.kind]} 사진"><span>${PHOTO_KINDS[s.kind]}</span>
                <button type="button" class="d-btn d-btn-sm" data-shot-del="${i}" aria-label="${PHOTO_KINDS[s.kind]} 사진 빼기">✕</button></div>`;
        }).join('');
        $('ri-shots-msg').textContent = shotsNote;
        $('ri-shots-msg').hidden = !shotsNote;
        $('ri-shots').hidden = !cur.shots.length && !shotsNote;
    }
    renderSwap();
    renderDup();   // [찍은 사진을 그 건에 붙이기]
    emitState();
}
/** 이미 기록된 송장이 떠 있는데 [새 건] 없이 다음 사진을 고름 — 앞 건 사진·번호가 새 건에 섞이지 않게 먼저 비운다(박스는 그대로, 2026-12-16 리뷰) */
function freshAfterDup() {
    if (!cur.dup || cur.editing) return;
    const had = cur.items.length || cur.shots.length;
    resetParcel();
    if (had) showResult('bad', '이미 기록된 송장이라 새 건으로 비웠습니다 — 찍어 둔 사진·상품은 저장하지 않았습니다.');
}
/** 펼친 원본 → 저장할 사진 줄에 넣기. 글자 인식 전에 부른다 — 못 만들어도 안내만 하고 던지지 않는다(인식·기록은 계속) */
async function keepShot(src, kind, mySeq, dh) {
    const uid = uidNow();
    try {
        const shot = await makeShot(src, kind);
        dh.push(`저장 사진 ${shot.w}x${shot.h} ${Math.round(shot.full.size / 1024)}KB · 목록용 ${Math.round(shot.thumb.size / 1024)}KB · 엑셀용 ${Math.round(shot.xlsx.size / 1024)}KB`);
        if (mySeq !== parcelSeq || uid !== uidNow()) return;   // 만드는 사이 [새 건]·[수정]·계정 바뀜 — 다른 건에 끼우지 않고 버린다
        const r = addShot(cur.shots, shot);
        setShots(r.shots, r.dropped ? `반품서 사진은 ${SHOT_SLIP_MAX}장까지라 가장 먼저 찍은 ${r.dropped}장을 뺐습니다.` : '');
    } catch (e) {
        console.warn('[교환반품 입고] 저장할 사진 만들기 실패:', e && e.message);
        dh.push(`저장 사진 만들기 실패: ${errKind(e)}`);
        if (mySeq !== parcelSeq || uid !== uidNow()) return;
        if (kind === 'l') setShots(cur.shots.filter(s => s.kind !== 'l'));   // 앞 라벨 사진이 새 번호에 붙지 않게
        shotsNote = `${PHOTO_KINDS[kind]} 사진을 저장용으로 만들지 못했습니다 — 글자 인식·기록은 그대로 됩니다. 다시 찍거나, 저장한 뒤 목록에서 붙여 주세요.`;
        renderShots();
    }
}
/** '이미 기록된 송장' 의 그 건에 지금 찍은 사진 붙이기 — 읽는·저장하는 중에는 안 됨(그 사이 다른 건 사진이 들어온다) */
async function attachShots(id) {
    const d = cur.dup, shots = cur.shots, uid = uidNow();   // 누른 순간의 건과 사진
    const same = () => cur.dup === d && cur.shots === shots && uid === uidNow() && !ocrBusy && !saving;
    if (!d || d.id !== id || cur.editing || !shots.length || !same() || !editOk('dash.defectEdit')) return;
    const swapped = swapWhat();
    if (swapped || cur.wbAsk || cur.dupLate) {   // wbAsk = 마지막 라벨에서 번호를 못 읽음 — 칸의 번호는 앞 라벨 것일 수 있다
        const yes = await showConfirm(swapped ? `송장번호가 바뀌었습니다 — ${swapped}도 이 송장 것이 맞나요?`
            : `번호를 확인하는 사이 사진이 바뀌었습니다 — 찍은 사진이 모두 ${fmtWaybill(d.wb)} 것이 맞나요?`, { title: '사진 붙이기', okText: '맞음, 붙이기' });
        if (!yes || !same()) return;
    }
    const row = rows.find(r => r.id === id) || d;
    const wait = pendingOf(id).length;
    if (!photoAddable(row, Date.now(), wait)) { showResult('bad', `그 건에는 사진을 더 붙일 수 없습니다(처음 저장 뒤 ${EDIT_HOURS}시간까지, ${PHOTO_MAX}장까지).`); return; }
    const take = shots.slice(0, PHOTO_MAX - photosOf(row.photos).length - wait);
    const left = shots.length - take.length;
    enqueue(id, take, { box: d.box, wb: d.wb });
    setShots([]);
    showResult('ok', `<b>사진 ${take.length}장</b>을 ${esc(d.date)} · ${esc(d.box)} 박스 건에 붙입니다.${left ? ` 한 건 ${PHOTO_MAX}장까지라 ${left}장은 뺐습니다.` : ''}`);
}
// 올리기 상태 줄 — 기록은 이미 저장됐고 사진만 뒤에서 올라간다
let addBusy = false;   // 목록의 [+ 송장]·[+ 반품서] 사진을 만드는 중
let addNote = '';
function renderUp() {
    if (!$('ri-up')) return;
    const q = queueState();
    const parts = [];
    if (addBusy) parts.push('사진 준비 중…');
    if (addNote) parts.push(addNote);
    if (q.left > q.failed) parts.push(`사진 올리는 중… 남은 ${q.left - q.failed}장 — 다 올라갈 때까지 이 화면을 닫지 마세요(다음 건은 계속해도 됩니다).`);
    if (q.failed) parts.push(`사진 ${q.failed}장을 아직 못 올렸습니다 — 기록은 저장됐습니다. 연결되면 저절로 다시 올립니다.`);
    $('ri-up-text').textContent = parts.join(' ');
    $('ri-up').classList.toggle('warn', !!(q.failed || addNote));
    $('ri-up-retry').hidden = !q.failed;
    $('ri-up').hidden = !parts.length;
    renderLost(q.lost);
}
/** 더는 올릴 수 없는 사진 — 어느 건인지 적고 사람이 ✕ 로 닫을 때까지 남긴다 */
function renderLost(lost) {
    if (!$('ri-lost')) return;
    const by = new Map();
    for (const w of lost) { const k = w ? `${w.box} 박스 ${fmtWaybill(w.wb)}` : '알 수 없는 건'; by.set(k, (by.get(k) || 0) + 1); }
    $('ri-lost-text').textContent = lost.length ? `사진 ${lost.length}장은 올리지 못했습니다(${[...by].map(([k, n]) => `${k} ${n}장`).join(' · ')}) — 건이 지워졌거나, ${EDIT_HOURS}시간이 지났거나, 이미 ${PHOTO_MAX}장입니다.` : '';
    $('ri-lost').hidden = !lost.length;
}
onQueue((done) => {
    if (done && view) {   // 지난 날짜 목록은 구독이 아니라 — 방금 올라간 이름을 직접 더한다
        const r = view.rows.find(x => x.id === done.id);
        if (r) r.photos = photosOf([...r.photos, done.name]);
    }
    renderUp();
    renderList();
    emitState();
});
// 목록의 [+ 송장]·[+ 반품서] — 사진을 잃은 건에 다시 찍어 붙이기(글자 인식 없음). 누른 건의 id 를 들고 있다가 그 건에만 붙인다
let addTo = null;   // { id, kind, uid, where }
function onAddPhoto(id, kind) {
    if (!editOk('dash.defectEdit') || !$('ri-add-file')) return;
    const r = listRows().find(o => o.id === id);
    addNote = ocrBusy || addBusy ? '사진을 읽는 중입니다 — 끝나면 다시 눌러 주세요.'
        : !r || !PHOTO_KINDS[kind] || !photoAddable(r, Date.now(), pendingOf(id).length) ? `이 건에는 사진을 더 붙일 수 없습니다(처음 저장 뒤 ${EDIT_HOURS}시간까지, ${PHOTO_MAX}장까지).` : '';
    renderUp();
    if (addNote) return;
    addTo = { id, kind, uid: uidNow(), where: { box: r.box, wb: r.wb } };
    $('ri-add-file').value = '';
    $('ri-add-file').click();
}
async function addPhoto(file) {
    const to = addTo;
    addTo = null;
    if (!to || !file || addBusy) return;
    addBusy = true;
    renderUp();
    let src = null, shot = null;
    try {
        src = await photoSource(file);
        file = null;
        shot = await makeShot(src, to.kind);
    } catch (e) { console.warn('[교환반품 입고] 붙일 사진 만들기 실패:', e && e.message); }
    finally {
        releaseCanvas(src);
        src = null;
        $('ri-add-file').value = '';
        addBusy = false;
    }
    if (to.uid !== uidNow()) { renderUp(); return; }   // 그 사이 로그아웃·계정 바뀜
    addNote = shot ? '' : '사진을 만들지 못했습니다 — 다시 찍어 주세요.';
    if (shot) enqueue(to.id, [shot], to.where); else renderUp();
}
/** 로그아웃·계정 바뀜 — 대기열·받아 둔 그림·크게 보기·지난 날짜 목록을 비운다(저장 전 사진은 resetParcel) */
function dropPhotos() {
    addTo = null;
    addNote = '';
    view = null;
    viewSeq++;
    closeBig();
    clearThumbs();
    clearQueue();   // 끝에 — 화면(상태 줄·목록)을 다시 그린다
}

// ───────── 라벨 찍기(폰 안 글자 인식) ─────────
function onShot() {
    if (!editOk('dash.defectEdit') || ocrBusy || cur.editing) return;
    $('ri-file').value = '';
    $('ri-file').click();
}
// 라벨 읽기 판(2026-12-11 실사 → 2026-12-14 실사 다시) — 최대 3판. 넣을 번호는 '원운송장번호'(라벨 오른쪽 작은 글씨)이고 메인 송장번호가 아니다.
//   12/14 실사: 세로로 찍은 사진에서 라벨은 가운데 1/3 쯤이고 1~2도 기울어 있다 → 송장·이름을 하나도 못 읽었다.
//   원인 ① 기울기 — 1도만 기울어도 인식이 작은 글씨 줄을 통째로 놓친다 → 판마다 기울기를 재서 바로 세운다(ocr-engine measureSkew·ocrView angle)
//        ② 전체를 줄여 읽어 작은 글씨가 뭉갬 → 첫 판 낱말 자리로 라벨 영역을 잡아(lib/ocr-layout.js labelRoi) 2·3판은 그 안만 확대
//        ③ '보내는분' 칸이 파란 바탕 흰 글씨 → 회색을 세 색 중 밝은 값으로(maxGray) 만들어 파란 칸을 지우고, 이름은 휴대폰 번호 앞 글자로(parseSender ②)
//   ⓐ 전체(psm 11 — 흩어진 글자) → 송장 후보·보내는분·라벨 영역 ⓑ 원운송장을 못 찾으면 라벨 오른쪽 확대 → 후보 합치기 ⓒ 보내는분을 못 찾았으면 라벨 왼쪽 확대.
//   라벨 영역을 못 잡으면 세로 사진은 가운데(LABEL_GUESS), 가로 사진은 전체. 판마다 [새 건]·[수정]이 눌렸는지(parcelSeq) 보고, 바뀌었으면 남은 판은 건너뛴다.
const PART_RIGHT = { x0: 0.45, x1: 1 };
const PART_LEFT = { x0: 0, x1: 0.65 };
const LABEL_GUESS = { x0: 0, x1: 1, y0: 0.2, y1: 0.85 };
const PSM_ALL = '11';
const PSM_RETRY = '3';   // 오른쪽 판에서 번호를 하나도 못 읽었을 때 한 번 더
const PSM_PART = '6';   // 확대 판 — 3 과 견준 실사 모양 가짜 라벨 8가지에서 6 이 원운송장을 더 잘 읽었다(12/14)
const PSM_LINE = '7';   // 한 줄만 — 이름 줄 다시 읽기·이름 자리 누르기(2026-12-14)
const LINE_MAX = 2;     // 이름 줄 다시 읽기 최대 몇 줄
const PASS_N = 3;
const LABEL_VIEW = { maxGray: true, skew: true };
const ZOOM_VIEW = { maxGray: true, skew: true };   // 억지로 키워 그리지 않는다(원본 화소 이상은 흐려질 뿐 — 12/14 시험)
// 한 판 읽기. viewOpt.skew = 기울기를 재서 바로 세움 · viewOpt.words = 낱말 자리도 받음(→ {text, words, w, h})
async function readPass(src, area, psm, tag, n, mySeq, onProg, say = setOcrMsg, what = '글자 읽는 중', viewOpt = {}) {
    if (mySeq === parcelSeq && ocrReady('kor+eng')) say(`${what}… (${n}/${PASS_N})`);
    const { skew = false, words = false, angle: fixedAngle = 0, ...opt } = viewOpt || {};
    let view = null;
    try {
        const angle = skew ? measureSkew(src, area) : fixedAngle;   // 한 줄 판은 좁아 기울기를 못 재니 첫 판 각도를 받는다
        view = ocrView(src, area, { ...opt, angle });
        const log = diagLog;
        const r = await recognize(view, { lang: 'kor+eng', psm, onProg, tag, words });
        if (log) {
            const ws = words && r && Array.isArray(r.words) ? r.words : null;
            log.push({ n, tag, psm, w: view.width, h: view.height, angle, text: words ? r.text : r,
                conf: ws && ws.length ? ws.reduce((a, x) => a + (Number(x.conf) || 0), 0) / ws.length : null });
        }
        return words ? { ...r, w: view.width, h: view.height, angle } : r;
    } finally { releaseCanvas(view); view = null; }
}
// PaddleOCR 한 줄 판(2026-12-14, js/paddle-engine.js) — 이름 줄 다시 읽기·이름 자리 누르기에서 tesseract 한 줄 판보다 먼저.
//   pick = 읽은 글자 → 이름(nameFromLine·nameFromTap). → { name, conf, min } — conf = 이름 글자 확률 평균, min = 가장 낮은 글자 확률(0~1, lib/paddle-rec.js).
//   고르는 규칙은 lib/paddle-rec.js pickLineName(믿을 만하면 paddle → 아니면 tesseract → 둘 다 못 읽으면 낮은 확률 paddle). 글자는 진단 모양으로만.
async function readRecPass(src, area, angle, tag, n, mySeq, say, what, pick, maxW = 0) {
    if (say && mySeq === parcelSeq) say(`${what}… (${n}/${PASS_N})`);
    const log = diagLog;
    const r = await readRecLine(src, area, { angle, maxGray: true, tag, maxW });
    if (log) log.push({ n, tag, eng: 'paddle', psm: '', w: r.w, h: r.h, angle, conf: r.conf * 100, text: r.text });
    const name = pick(r.text);
    return { name, conf: name ? nameConf(r.chars, name) : 0, min: name ? nameMinConf(r.chars, name) : 0 };
}
const SRC_TEXT = { paddle: 'paddle', tesseract: 'tesseract', 'paddle-low': 'paddle-낮음' };
// ③ 이름 줄 찾기(잉크, 2026-12-14) — 첫 판 낱말로 이름 줄을 하나도 못 찾았거나 그 줄들에서 이름을 못 얻었을 때. 라벨 왼쪽(PART_LEFT)을 바로 세운 흑백 그림에서
//   글자 내용과 상관없이 글자 줄 자리만 찾아(lib/ocr-layout.js inkLines) 위에서부터 PaddleOCR 한 줄로 읽고, 가린 휴대폰 번호·휴대폰 번호·'보내는' 이 읽힌 줄
//   (lineRank — 이름 줄 후보와 같은 규칙)에서만 nameFromLine. 가린 번호 줄(또는 가린 이름)에서 믿을 만한 이름이 나오면 바로 그만.
//   고르기: 차례(가린 번호 → 번호 → '보내는') → 가린 이름(* 있음) 먼저 → 위쪽. 확률이 낮으면 그 줄을 tesseract 한 줄로 한 번 더(pickLineName 기준 그대로).
//   읽는 차례: 가림 글자(*) 모양이 셋 넘게 잇달아 있는 줄(inkLines star — 가린 번호 ****) 먼저, 나머지는 위에서부터(차례만 바꾸고 거르지 않는다).
//   한 줄 계산은 화면 스레드를 막는다 — INK_MAX 줄·INK_MS 안에서만(느린 폰은 더 적게 읽는다), 줄 그림 폭은 INK_REC_W 까지(왼쪽부터).
//   여러 줄을 묶어 한 번에 돌려도 빨라지지 않았다(wasm 1 스레드: PC 6줄 묶음 1.77초 vs 하나씩 1.61초) — 하나씩 읽고 찾으면 멈춘다.
const INK_MAX = 16;
const INK_MS = 2500;        // 이 시간이 지나면 다음 줄을 읽지 않는다
const INK_REC_W = 1024;     // 줄 그림 폭 상한(높이 48 기준 — 이름 + 휴대폰 번호가 들어갈 만큼, PC 한 줄 약 0.2초)
const INK_VIEW_LONG = 1200; // 줄 자리 찾을 그림 크기(긴 변)
const inkOrder = (a) => (a.star >= 3 ? 0 : 1);   // * 세 개 이상(가린 번호) — 둘은 한글 자모에서도 흔해 차례에 안 씀
/** 원본 src 의 영역(비율)을 바로 세운 흑백 그림에서 글자 줄 자리 → 원본 비율 영역 [{x0,x1,y0,y1,lh,star}](위에서 아래).
 *  lhF = 짐작한 글자 높이(src 높이 비율, 0 = 모름) — 주면 inkLines 의 긴 선·큰 덩어리 기준이 글자 높이 배수(몇 줄짜리 좁은 영역 — ① 누르기) */
function inkAreas(src, area, angle, lhF = 0) {
    let v = null;
    try {
        v = ocrView(src, area, { angle, maxGray: true, minLong: INK_VIEW_LONG, maxLong: INK_VIEW_LONG });
        const px = v.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, v.width, v.height).data;
        const A = area || { y0: 0, y1: 1 };
        const lh = lhF > 0 ? lhF / Math.max(1e-6, A.y1 - A.y0) * v.height : 0;
        return inkLines(px, v.width, v.height, { lh }).map(l => { const a = viewToArea(l, v.width, v.height, angle, area, { padY: LINE_PAD }); return a && { ...a, star: l.star }; }).filter(Boolean);
    } finally { releaseCanvas(v); }
}
const yieldUi = () => new Promise(r => setTimeout(r, 0));   // 줄 계산 사이 화면에 양보(문구 갱신·누르기 — 계산 중에는 화면이 멈춘다)
/**
 * 잉크 줄을 차례로 PaddleOCR 로 읽어 이름 → pickLineName 모양 { name, src, min }.
 *   verify = 1판 이름(옛 라벨 '성명:' 근거) 확인 길(12/14 리뷰): 가린 번호 줄(lineRank 0)만 보고, paddle 이름 글자 확률이 모두 REC_SWAP_MIN 이상일 때만
 *   이름을 돌려준다(엄격한 check 길과 같은 확률 기준 · tesseract 다시 읽기 없음). 아니면 지금처럼 차례(0·1·2)·tesseract 한 줄.
 */
async function readInkLines(src, area, angle, mySeq, say, onProg, dh, { verify = false } = {}) {
    const t0 = performance.now();
    const left = () => INK_MS - (performance.now() - t0);
    const rows = inkAreas(src, area, angle);
    const found = [];
    let nRead = 0;
    const strict = (p) => recGood(p) && Number(p.min) >= REC_SWAP_MIN;
    for (const a of rows.slice().sort((x, y) => inkOrder(x) - inkOrder(y)).slice(0, INK_MAX)) {
        if (mySeq !== parcelSeq || left() < 0) break;
        if (nRead) { await yieldUi(); if (mySeq !== parcelSeq) break; }
        let k = -1;
        let p = null;
        try { p = await readRecPass(src, a, angle, 'ink', 3, mySeq, say, verify ? '이름 확인 중' : '이름 줄 찾는 중', (t) => { k = lineRank(t); return k >= 0 ? nameFromLine(t) : ''; }, INK_REC_W); }
        catch (e) { console.warn('[교환반품 입고] 이름 줄 찾기(paddle) 실패:', e && e.message); dh.push(`이름 줄 찾기 paddle 실패: ${errKind(e)}`); break; }
        nRead++;
        if (verify ? k === 0 : k >= 0) found.push({ a, k, p });
        if (verify ? (k === 0 && strict(p)) : (recGood(p) && (k === 0 || p.name.includes('*')))) break;
    }
    const head = `줄 찾기(잉크${verify ? ' · 확인' : ''}) ${rows.length}줄(* 모양 ${rows.filter(a => inkOrder(a) === 0).length}) · paddle 읽음 ${nRead} · 이름 줄 ${found.length} · `;
    if (verify) {
        const ok = found.find(x => strict(x.p));
        dh.push(`${head}${Math.round(performance.now() - t0)}ms · ${ok ? '이름 읽음(paddle, 글자 확률 모두 기준 이상)' : '기준 넘는 이름 없음'}`);
        return ok ? { name: ok.p.name, src: 'paddle', min: ok.p.min } : { name: '', src: '', min: 0 };
    }
    // 두 줄만 남길 때는 이름을 얻은 줄 먼저(이름 못 읽은 가린 번호 줄이 이름 읽은 줄을 밀어내지 않게) → 차례 → 가린 이름(*) → 위쪽
    const got = (x) => (x.p.name ? 0 : 1), star = (x) => (x.p.name.includes('*') ? 0 : 1);
    const cands = found.slice().sort((x, y) => got(x) - got(y) || x.k - y.k || star(x) - star(y)).slice(0, LINE_MAX);
    const rs = [];
    for (const c of cands) {
        if (mySeq !== parcelSeq) break;
        const x = { p: c.p, t: '' };
        rs.push(x);
        if (!recGood(x.p) && left() > 0) {   // tesseract 다시 읽기도 시간 상한 안에서만
            try {
                await yieldUi();
                if (mySeq !== parcelSeq) break;
                const L = lineScaleLong(c.a, src.width, src.height);
                let tl = await readPass(src, c.a, PSM_LINE, 'ink', 3, mySeq, onProg, say, '이름 다시 읽는 중', { maxGray: true, angle, minLong: L, maxLong: L, minSpan: 0.005 });
                x.t = nameFromLine(tl);
                tl = '';
            } catch (e) { console.warn('[교환반품 입고] 이름 줄 찾기(tesseract) 실패:', e && e.message); dh.push(`이름 줄 찾기 tesseract 실패: ${errKind(e)}`); }
        }
        if (['paddle', 'tesseract'].includes(pickLineName(rs).src)) break;
    }
    const pk = pickLineName(rs);
    dh.push(`${head}${Math.round(performance.now() - t0)}ms · ${pk.name ? `이름 읽음(${SRC_TEXT[pk.src]})` : '이름 못 읽음'}`);
    return pk;
}
// ───────── ① 사진에서 이름 자리 누르기(2026-12-14) ─────────
// 라벨 읽기가 끝나면 원본에서 라벨 영역만(원본 해상도, 회전 없이) 새 canvas 로 옮겨 화면에 둔다 — 원본 전체 canvas(약 30MB)는 지금처럼 바로 비운다.
//   사람이 이름 위를 누르면 그 둘레(라벨 폭 ±25%, 줄 높이 ×5)를 크게 잘라 psm 6 + 낱말 자리로 읽고, 누른 높이에 가장 가까운 줄에서 이름을 고른다
//   (손가락 오차가 줄 하나보다 커서 한 줄 읽기(psm 7)는 엉뚱한 줄을 읽기 쉽다 — 12/14 계획 점검).
//   이 누르기용 그림은 화면에만 — 저장·전송하지 않는다(이 파일에서는 그림을 파일·주소로 바꾸지 않는다. 건과 함께 저장하는 사진은 js/return-photos.js 가 따로 만든다). [사진 닫기]·[새 건]·저장·[수정]·다른 사진·화면 숨김·3분이면 비운다.
const PEEK_MS = 3 * 60 * 1000;
const PEEK_X = 0.25;    // 누른 자리 좌우로 라벨 폭의 몇
const PEEK_LINES = 5;   // 위아래로 줄 높이 몇 개만큼
const PSM_TAP = '6';
const TAP_REC_MAX = 2;  // PaddleOCR 로 다시 읽을 가까운 줄 수(2026-12-14)
const TAP_BAND = 0.8;   // 줄을 못 찾았을 때 누른 높이 ± 줄 높이의 몇 배를 PaddleOCR 로
let peek = null;        // { cv, seq, angle, lh, timer }
const setPeekMsg = (t) => { const m = $('ri-peek-msg'); if (m) m.textContent = t || ''; };
function hidePeekUi() {
    const p = $('ri-peek'); if (p) p.hidden = true;
    const o = $('ri-peek-open'); if (o) o.hidden = true;
    const k = $('ri-peek-mark'); if (k) k.hidden = true;
}
function dropPeek() {
    const pk = peek;
    peek = null;
    hidePeekUi();
    if (!pk) return;
    clearTimeout(pk.timer);
    if (pk.cv && pk.cv.parentNode) pk.cv.remove();
    releaseCanvas(pk.cv);
}
/** 원본 src 에서 라벨 영역(없으면 전체)만 긴 변 PEEK_LONG 까지 새 canvas 로 옮겨 둔다 — 원본은 부르는 쪽이 지금처럼 비운다. open = 바로 펼침(이름 못 읽음).
 *  angle = null 이면 누를 때 잰다. 그림을 못 만들면(기기 메모리 한도) 던진다 — 부르는 쪽이 따로 잡는다 */
const PEEK_LONG = 2400;   // 원본 전체(약 30MB)를 몇 분 쥐지 않게(12/14 리뷰) — 2400×1800 이 약 17MB
function keepPeek(src, area, angle, lh, seq, open) {
    dropPeek();
    if (document.hidden || !src || !src.width || !$('ri-peek-box')) return;   // 읽는 사이 다른 앱으로 넘어갔으면 남기지 않는다(12/14 재리뷰)
    const A = area || { x0: 0, x1: 1, y0: 0, y1: 1 };
    const sx = Math.round(src.width * A.x0), sy = Math.round(src.height * A.y0);
    const sw = Math.max(1, Math.round(src.width * A.x1) - sx), sh = Math.max(1, Math.round(src.height * A.y1) - sy);
    const k = Math.min(1, PEEK_LONG / Math.max(sw, sh));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(sw * k)); cv.height = Math.max(1, Math.round(sh * k));
    const g = cv.getContext('2d');
    if (!g) { releaseCanvas(cv); throw new Error('사진을 남기지 못함'); }
    g.drawImage(src, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    lh = lh > 0 ? lh * k : 0;
    cv.className = 'ri-peek-cv';
    cv.setAttribute('aria-label', '라벨 사진 — 보내는분 이름 위를 누르세요');
    $('ri-peek-box').prepend(cv);
    peek = { cv, seq, angle: angle == null ? null : (Number(angle) || 0), lh: lh > 0 ? lh : Math.round(cv.height * 0.03), timer: setTimeout(dropPeek, PEEK_MS) };
    $('ri-peek').hidden = !open;
    $('ri-peek-open').hidden = !!open;
    setPeekMsg(open ? '이름을 못 읽었습니다 — 사진에서 보내는분 이름 위를 누르면 그 자리만 크게 다시 읽습니다.' : '');
}
function openPeek() {
    if (!peek || peek.seq !== parcelSeq) { dropPeek(); return; }
    $('ri-peek').hidden = false;
    $('ri-peek-open').hidden = true;
    setPeekMsg('사진에서 보내는분 이름 위를 누르면 그 자리만 크게 다시 읽습니다.');
}
async function onPeekTap(e) {
    const pk = peek;
    if (!pk || e.target !== pk.cv) return;
    if (ocrBusy) { setPeekMsg('읽는 중입니다 — 끝나면 다시 눌러 주세요.'); return; }
    if (pk.seq !== parcelSeq) { dropPeek(); return; }
    const rc = pk.cv.getBoundingClientRect();
    const fx = (e.clientX - rc.left) / rc.width, fy = (e.clientY - rc.top) / rc.height;
    if (!(fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1)) return;
    const lhF = pk.lh / pk.cv.height, half = Math.max(lhF * PEEK_LINES / 2, 0.01);
    const area = { x0: Math.max(0, fx - PEEK_X), x1: Math.min(1, fx + PEEK_X), y0: Math.max(0, fy - half), y1: Math.min(1, fy + half), lh: lhF };
    const mk = $('ri-peek-mark');
    if (mk) { Object.assign(mk.style, { left: `${area.x0 * 100}%`, width: `${(area.x1 - area.x0) * 100}%`, top: `${area.y0 * 100}%`, height: `${(area.y1 - area.y0) * 100}%` }); mk.hidden = false; }
    const mySeq = parcelSeq;
    ocrBusy = true;
    setOcrButtons(true);
    setPeekMsg('이름 자리 읽는 중…');
    diagLog = diagOn() ? [] : null;
    let name = '', nLines = 0, failed = false, from = '';
    try {
        if (pk.angle == null) pk.angle = measureSkew(pk.cv, null);   // 이름을 바로 읽은 건은 라벨 사진을 남길 때 기울기를 재지 않았다
        const L = lineScaleLong(area, pk.cv.width, pk.cv.height);
        // 자른 그림은 readPass 안에서 첫 await 전에 만든다 — 읽는 사이 [새 건]이 사진을 비워도 안전
        const r = await readPass(pk.cv, area, PSM_TAP, 'tap', 1, mySeq, null, () => {}, '', { maxGray: true, angle: pk.angle, minLong: L, maxLong: L, minSpan: 0.005, words: true });
        const ty = ((fy - area.y0) / Math.max(1e-6, area.y1 - area.y0)) * r.h;
        // 누른 높이에서 줄 높이 약 1.2개 안의 줄만 — 그보다 멀면 이름이 아닌 주소 낱말을 이름으로 넣기 쉽다(12/14 리뷰)
        const all = wordLines(r.words);
        const lhV = all.length ? all.map(l => l.h).sort((a, b) => a - b)[Math.floor(all.length / 2)] : 0;
        const dist = (l) => Math.abs((l.y0 + l.y1) / 2 - ty);
        const lines = all.filter(l => dist(l) <= Math.max(lhV * 1.2, 8)).sort((a, b) => dist(a) - dist(b));
        nLines = lines.length;
        // 줄 자리는 위 tesseract 낱말로 찾고, 가까운 줄(TAP_REC_MAX 개)은 PaddleOCR 한 줄로 먼저 읽는다(2026-12-14 — 고르는 기준은 이름 줄 다시 읽기와 같음)
        //   tesseract 가 줄을 하나도 못 찾으면 누른 높이 ± 줄 높이 TAP_BAND 배 띠를 PaddleOCR 로
        const live = () => mySeq === parcelSeq && peek === pk;
        const recOk = recEnabled() && await waitRec(REC_WAIT_MS, (pct) => setPeekMsg(`이름 인식 도구 받는 중… ${pct}%`), () => !live());
        const rs = [];
        const recTap = async (la) => {
            try { return await readRecPass(pk.cv, la, pk.angle, 'tap-line', 2, mySeq, null, '', nameFromTap); }
            catch (e) { console.warn('[교환반품 입고] 이름 자리(paddle) 읽기 실패:', e && e.message); return null; }
        };
        for (let i = 0; i < lines.length; i++) {
            const x = { p: null, t: nameFromTap(lines[i].text) };
            const la = recOk && i < TAP_REC_MAX && live() ? viewToArea(lines[i], r.w, r.h, pk.angle, area, { padY: LINE_PAD }) : null;
            if (la) x.p = await recTap(la);
            rs.push(x);
            if (['paddle', 'tesseract'].includes(pickLineName(rs).src)) break;
        }
        if (!all.length && recOk && live()) {
            const lhF = pk.lh / pk.cv.height;
            // 글자 줄 자리(잉크, lib/ocr-layout.js inkLines)에서 누른 높이에 가까운 줄(줄 높이 1.2개 안) 먼저 — 없으면 누른 높이 ± TAP_BAND 띠
            let near = [];
            try {
                const cy = (a) => (a.y0 + a.y1) / 2;
                near = inkAreas(pk.cv, area, pk.angle, lhF).filter(a => Math.abs(cy(a) - fy) <= lhF * 1.2).sort((a, b) => Math.abs(cy(a) - fy) - Math.abs(cy(b) - fy)).slice(0, TAP_REC_MAX);
            } catch (e) { console.warn('[교환반품 입고] 이름 자리 줄 찾기 실패:', e && e.message); }
            for (const la of near) {
                if (!live()) break;
                rs.push({ p: await recTap(la), t: '' });
                if (pickLineName(rs).src === 'paddle') break;
            }
            if (!near.length && live()) rs.push({ p: await recTap({ x0: area.x0, x1: area.x1, y0: Math.max(0, fy - lhF * TAP_BAND), y1: Math.min(1, fy + lhF * TAP_BAND), lh: lhF }), t: '' });
        }
        ({ name, src: from } = pickLineName(rs));
        if (!name && !all.length) name = nameFromTap(r.text);   // 낱말 자리가 없을 때만(시험 엔진 등)
    } catch (err) {
        console.warn('[교환반품 입고] 이름 자리 읽기 실패:', err && err.message);
        failed = true;
    } finally {
        ocrBusy = false;
        setOcrButtons(false);
    }
    const log = diagLog;
    diagLog = null;
    if (log && $('ri-diag-text') && !$('ri-diag').hidden) {
        $('ri-diag-text').value += '\n\n' + ['이름 자리 누름 진단', `결과: 이름 ${name ? '읽음' : '없음'}${name && SRC_TEXT[from] ? `(${SRC_TEXT[from]})` : ''}${failed ? ' · 실패' : ''} · 줄 ${nLines}`,
            recDiag(), ...log.map(p => passReport(p, 'label'))].join('\n');
    }
    if (mySeq !== parcelSeq || peek !== pk) return;   // 읽는 사이 [새 건]·[수정]·다른 사진 — 버린다
    if (name) {
        $('ri-sender').value = normSender(name);   // 글자 인식 값 — 붙은 두 글자(가리지 않은 실명)는 가* (사람이 친 두 글자만 typedSender)
        emitState();
        setPeekMsg('이름 읽음 — 라벨과 같은지 확인하세요. 다르면 다른 자리를 누르거나 직접 고쳐 주세요.');
        buzz();
    } else setPeekMsg(failed ? '읽지 못했습니다 — 다시 누르거나 직접 넣어 주세요.' : '이 자리에서 이름을 못 읽었습니다 — 이름 글자 한가운데를 누르거나 직접 넣어 주세요.');
}
async function readLabel(file) {
    if (!file || ocrBusy) return;
    freshAfterDup();   // parcelSeq 가 바뀌므로 mySeq 보다 먼저
    dropPeek();
    ocrBusy = true;
    const mySeq = parcelSeq;
    setOcrButtons(true);
    cur.wbCands = []; renderWbCands();
    // 인식 도구(약 9MB)는 화면을 열 때 받지 않고 처음 누를 때 받는다(저사양 폰·데이터 아끼기, 2026-12-11 리뷰)
    setOcrMsg(ocrReady('kor+eng') ? '글자 읽는 중…' : '글자 인식 도구를 처음 한 번 받습니다(약 9MB, 이 기기에 저장 — 다음부터는 빠름)…');
    // 이름 인식 도구(PaddleOCR, 2026-12-14)도 같이 받기 시작한다(기다리지 않음). 저장분이 없을 때만 진행 문구 뒤에 '처음 한 번' 안내를 붙인다
    let recNote = '';
    const say = (t) => setOcrMsg(recNote && t ? `${t} · ${recNote}` : t);
    preloadRec();
    if (recEnabled()) recStored().then((ok) => { if (!ok && ocrBusy && mySeq === parcelSeq) recNote = `이름 인식 도구도 처음 한 번 받습니다(약 ${recMB()}MB · 와이파이 권장 · 이 기기에 저장)`; });
    let src = null;
    let wbs = [], sender = '', failed = false, nameFrom = '';
    let peekArea = null, peekAngle = 0, peekLh = 0;   // ① 이름 자리 누르기에 넘길 라벨 영역·각도·줄 높이(원본 픽셀)
    diagLog = diagOn() ? [] : null;
    const dh = [];   // 진단 머리 줄
    try {
        src = await photoSource(file);
        dh.push(`사진 ${src.width}x${src.height}`);
        file = null;
        $('ri-file').value = '';   // 사진은 canvas 로 옮긴 뒤 바로 놓는다
        await keepShot(src, 'l', mySeq, dh);   // 저장할 사진은 읽기 전에 — 못 읽어도 남는다(2026-12-16)
        const onProg = (m) => {
            if (mySeq === parcelSeq && m && typeof m.progress === 'number' && /load|init/i.test(m.status || '')) say(`글자 인식 도구 받는 중(처음 한 번)… ${Math.round(m.progress * 100)}%`);
        };
        const r1 = await readPass(src, null, PSM_ALL, 'all', 1, mySeq, onProg, say, '글자 읽는 중', { ...LABEL_VIEW, words: true });
        wbs = parseWaybill(r1.text);
        const p1 = parseSenderEx(r1.text);
        sender = p1.name;
        if (sender) nameFrom = '1판';
        // 1판 이름이 약한 근거(③ 옛 라벨 '성명:' · ④ 가린 이름 하나 — SENDER_WEAK)에서 나왔으면 아래 잉크 줄로 확인(2026-12-14 실사 모양 E:
        //   밑에 깔린 옛 라벨 이름을 보내는분으로 넣었다). 그 밖(① '보내는'·② 가린 번호 앞·⑤ 번호 앞)은 지금처럼 엄격한 'check' 길(리뷰 12/14)
        const weak1 = !!sender && SENDER_WEAK.includes(p1.why);
        const roi0 = labelRoi(r1.words, r1.w, r1.h);
        const roi = roi0 || (src.height > src.width * 1.15 ? LABEL_GUESS : null);
        dh.push(`라벨 영역: ${roi0 ? '찾음 ' + areaText(roi0) : (roi ? '못 찾음 → 가운데 짐작 ' + areaText(roi) : '못 찾음 → 전체')} · 1판 낱말 ${r1.words.length}개 · 1판 후 이름 ${sender ? '읽음' : '없음'} · 송장 후보 ${wbs.length}(원운송장 ${wbs.filter(x => x.orig).length})`);
        const lines = sender ? [] : senderLines(r1.words, r1.w, r1.h, { angle: r1.angle, roi: roi0 || roi, max: LINE_MAX });
        // 1판에서 이름을 읽었어도 이름 인식 도구(PaddleOCR)가 이미 준비돼 있으면(기다리지 않음) 첫 이름 줄을 한 번 확인한다(2026-12-14)
        const chk = sender && !weak1 && recReady() ? senderLines(r1.words, r1.w, r1.h, { angle: r1.angle, roi: roi0 || roi, max: 1 }) : [];
        // 줄을 바로 세울 각도는 라벨 영역에서 다시 잰다 — 사진 전체로 잰 값은 1% 규칙으로 0 이 되기 쉽다(1도면 긴 줄 끝이 줄 높이만큼 어긋남, 12/14 계획 점검)
        const lineAngle = (lines.length || chk.length) ? (roi ? measureSkew(src, roi) : (r1.angle || 0)) : null;   // 줄 판이 없으면 재지 않는다(누를 때 잰다)
        peekArea = roi; peekAngle = lineAngle;
        peekLh = Math.round(medianLineH(r1.words) * src.width / Math.max(1, r1.w));
        dh.push(`이름 줄 후보 ${lines.length}(${lines.map(x => x.kind).join(',') || '없음'}) · 줄 기울기 ${lineAngle == null ? '안 잼' : lineAngle + '도'}`);
        r1.text = ''; r1.words = [];
        if (!wbs.some(x => x.orig) && mySeq === parcelSeq) {
            const ra = subArea(roi, PART_RIGHT);
            let t2 = await readPass(src, ra, PSM_PART, 'right', 2, mySeq, onProg, say, '글자 읽는 중', ZOOM_VIEW);
            let r2 = parseWaybill(t2);
            t2 = '';
            // 번호를 하나도 못 읽었으면 같은 자리를 쪽 나누기만 바꿔(psm 3) 한 번 더 — 바코드 옆 줄을 6 은 통째로 놓칠 때가 있다(12/14 시험)
            if (!r2.length && mySeq === parcelSeq) {
                t2 = await readPass(src, ra, PSM_RETRY, 'right2', 2, mySeq, onProg, say, '글자 읽는 중', ZOOM_VIEW);
                r2 = parseWaybill(t2);
                t2 = '';
            }
            wbs = mergeWaybill(wbs, guessOrig(r2, wbs));   // 작은 라벨 글자를 못 읽어도 오른쪽에 두 번 찍힌 번호로 짐작
        }
        // ② 이름 줄만 크게 다시 읽기(2026-12-14) — 첫 판에서 가린 휴대폰 번호·'보내는' 글자가 보인 줄을 원본 해상도로 잘라 한 줄(psm 7)로.
        //   이름 글자가 작아 첫 판·왼쪽 판이 뭉갠다. 번호(숫자)는 이름보다 잘 읽혀 줄 자리를 알려 준다
        // 줄 판이 실패해도(시간 초과 등) 앞 판에서 읽은 송장은 그대로 — 따로 잡는다(12/14 리뷰)
        //   2026-12-14 PaddleOCR: 줄마다 PaddleOCR 한 줄(이름 글자 확률 ≥ 기준이면 그 이름) → 아니면 지금처럼 tesseract 한 줄(psm 7).
        //   그다음 왼쪽 판, 왼쪽 판도 못 읽으면 낮은 확률 PaddleOCR 이름(후보로만 들고 있다가 — 12/14 리뷰).
        //   이름 인식 도구가 아직 받는 중이면 REC_LINE_WAIT_MS(짧게)만 기다린다 — 송장 칸이 이름 때문에 늦어지지 않게(12/14 리뷰)
        // 1판 이름 확인 — 1판 psm 11 은 작은 이름 글자를 비슷한 글자로 잘못 읽기 쉽다. 맞는 이름을 틀린 이름으로 바꾸지 않게 엄격하게(lib/paddle-rec.js shouldSwapName:
        //   모양(글자 수·* 자리)이 같고 다른 글자가 꼭 1개, 글자마다 확률 ≥ REC_SWAP_MIN — 빈 칸 채우기 기준보다 높다)
        if (chk.length && mySeq === parcelSeq && recReady()) {
            try {
                const p = await readRecPass(src, chk[0], lineAngle, 'check', 3, mySeq, say, '이름 확인 중', nameFromLine);
                const swap = !!p.name && shouldSwapName(sender, p);
                if (swap) { sender = p.name; nameFrom = 'paddle 확인'; }
                dh.push(`1판 이름 확인(paddle, ${chk[0].kind}): ${!p.name ? '이름 없음' : swap ? '바꿈' : normSender(p.name) === normSender(sender) ? '같음' : '모양 다름 또는 확률 낮음 — 그대로'}`);
            } catch (e) { console.warn('[교환반품 입고] 1판 이름 확인(paddle) 실패:', e && e.message); dh.push(`1판 이름 확인 실패: ${errKind(e)}`); }
        }
        const rs = [];
        let ln0 = null;
        let recOk = null;   // 이름 인식 도구 기다린 결과(한 건에 한 번만 기다린다 — 줄 판·잉크 줄 찾기 공통)
        const recWait = () => waitRec(REC_LINE_WAIT_MS, (pct) => { if (mySeq === parcelSeq) say(`이름 인식 도구 받는 중… ${pct}%`); }, () => mySeq !== parcelSeq);
        try {
        if (!sender && lines.length && mySeq === parcelSeq && recEnabled()) recOk = await recWait();
        for (const ln of (sender ? [] : lines)) {
            if (mySeq !== parcelSeq) break;
            const x = { p: null, t: '' };
            if (recOk) {
                try { x.p = await readRecPass(src, ln, lineAngle, 'line', 3, mySeq, say, '이름 다시 읽는 중', nameFromLine); }
                catch (e) { console.warn('[교환반품 입고] 이름 줄(paddle) 읽기 실패:', e && e.message); dh.push(`이름 줄 paddle 실패: ${errKind(e)}`); }
            }
            rs.push(x);
            ln0 = ln;
            if (!recGood(x.p) && mySeq === parcelSeq) {
                const L = lineScaleLong(ln, src.width, src.height);
                let tl = await readPass(src, ln, PSM_LINE, 'line', 3, mySeq, onProg, say, '이름 다시 읽는 중',
                    { maxGray: true, angle: lineAngle, minLong: L, maxLong: L, minSpan: 0.005 });
                x.t = nameFromLine(tl);
                tl = '';
            }
            if (['paddle', 'tesseract'].includes(pickLineName(rs).src)) break;
        }
        } catch (e) { console.warn('[교환반품 입고] 이름 줄 읽기 실패:', e && e.message); dh.push(`이름 줄 다시 읽기 실패: ${errKind(e)}`); }
        let lowName = '';   // 확률 낮은 PaddleOCR 이름 — 왼쪽 판도 못 읽었을 때만 쓴다
        if (!sender && lines.length) {
            const pk1 = pickLineName(rs);   // tesseract 판이 실패해도 앞서 읽은 PaddleOCR 결과는 쓴다
            if (pk1.src === 'paddle-low') { lowName = pk1.name; dh.push(`이름 줄 다시 읽기: 확률 낮은 이름만(${ln0 ? ln0.kind : '?'}) — 왼쪽 판 다음 후보`); }
            else if (pk1.name) { sender = pk1.name; nameFrom = SRC_TEXT[pk1.src]; dh.push(`이름 줄 다시 읽기: 읽음(${ln0 ? ln0.kind : '?'} · ${SRC_TEXT[pk1.src]})`); }
            else dh.push(`이름 줄 다시 읽기: 못 읽음(${lines.map(x => x.kind).join(',')})`);
        }
        // ③' 1판 이름이 약한 근거(성명 칸·가린 이름 하나)면 — 이름 인식 도구가 이미 준비됐을 때만(기다리지 않음) 잉크 줄 확인 길(readInkLines verify)을 돌려,
        //   가린 번호 줄(lineRank 0)에서 PaddleOCR 이름 글자 확률이 모두 REC_SWAP_MIN 이상일 때만 그 이름으로(tesseract 만으로는 안 바꿈 — 리뷰 12/14).
        //   아니면 1판 이름 그대로
        if (sender && weak1 && mySeq === parcelSeq && recReady()) {
            const WHY = { name: '성명 칸', lone: '가린 이름만' };
            try {
                const ang = lineAngle != null ? lineAngle : (roi ? measureSkew(src, roi) : (r1.angle || 0));
                peekAngle = ang;
                const pk3 = await readInkLines(src, subArea(roi, PART_LEFT), ang, mySeq, say, onProg, dh, { verify: true });
                const swap = mySeq === parcelSeq && pk3.src === 'paddle' && !!pk3.name && Number(pk3.min) >= REC_SWAP_MIN;
                const same = swap && normSender(pk3.name) === normSender(sender);
                if (swap && !same) { sender = pk3.name; nameFrom = `잉크 줄 확인 ${SRC_TEXT[pk3.src]}`; }
                dh.push(`1판 이름(${WHY[p1.why] || p1.why}) → 잉크 줄 확인: ${same ? '같음 — 유지' : swap ? '바꿈' : '기준 넘는 이름 줄 없음 — 유지'}`);
            } catch (e) { console.warn('[교환반품 입고] 1판 이름 잉크 줄 확인 실패:', e && e.message); dh.push(`1판 이름 잉크 줄 확인 실패: ${errKind(e)} — 유지`); }
        }
        // ③ 이름 줄 찾기(잉크) — 위 줄 판이 없거나 이름을 못 얻었고 이름 인식 도구가 준비됐을 때(받는 중이면 REC_LINE_WAIT_MS 만, 위에서 기다렸으면 다시 안 기다림).
        //   찾으면 왼쪽 판(tesseract)은 건너뛴다. 확률 낮은 이름은 위 줄 판의 낮은 이름이 없을 때만 후보로
        if (!sender && mySeq === parcelSeq && recEnabled()) {
            try {
                if (recOk === null) recOk = await recWait();
                if (recOk && mySeq === parcelSeq) {
                    const ang = lineAngle != null ? lineAngle : (roi ? measureSkew(src, roi) : (r1.angle || 0));
                    peekAngle = ang;
                    const pk2 = await readInkLines(src, subArea(roi, PART_LEFT), ang, mySeq, say, onProg, dh);
                    if (pk2.src === 'paddle-low') { if (!lowName) lowName = pk2.name; }
                    else if (pk2.name) { sender = pk2.name; nameFrom = `잉크 줄 ${SRC_TEXT[pk2.src]}`; }
                }
            } catch (e) { console.warn('[교환반품 입고] 이름 줄 찾기 실패:', e && e.message); dh.push(`이름 줄 찾기(잉크) 실패: ${errKind(e)}`); }
        }
        dh.push(recDiag());
        if (!sender && mySeq === parcelSeq) {
            // 왼쪽 판도 실패해도(시간 초과 등) 앞 판에서 읽은 송장은 그대로(12/14 재리뷰 참고)
            try {
                let t3 = await readPass(src, subArea(roi, PART_LEFT), PSM_PART, 'left', 3, mySeq, onProg, say, '글자 읽는 중', ZOOM_VIEW);
                sender = parseSender(t3);
                if (sender) nameFrom = '왼쪽 판';
                t3 = '';
            } catch (e) { console.warn('[교환반품 입고] 왼쪽 판 실패:', e && e.message); dh.push(`왼쪽 판 실패: ${errKind(e)}`); }
        }
        if (!sender && lowName) { sender = lowName; nameFrom = SRC_TEXT['paddle-low']; }
        // ① 라벨 부분만 화면에 잠깐 남겨 이름 자리를 누를 수 있게(이 그림은 저장·전송 없음, 3분·[새 건]·저장·다른 사진이면 비움)
        if (mySeq === parcelSeq && $('ri-peek')) {
            try { keepPeek(src, peekArea, peekAngle, peekLh, mySeq, !sender); }
            catch (e) { console.warn('[교환반품 입고] 라벨 사진 남기기 실패:', e && e.message); dropPeek(); dh.push('라벨 사진 남기기 실패'); }
        }
    } catch (e) {
        console.warn('[교환반품 입고] 글자 인식 실패:', e && e.message);
        failed = true;
        dh.push(`실패: ${errKind(e)}`);
        if (mySeq === parcelSeq) setOcrMsg(isOnline() ? '라벨을 읽지 못했습니다 — 다시 찍거나 송장번호를 직접 넣어 주세요.'
            : '연결 필요 — 글자 인식 도구를 처음 받을 때는 인터넷이 필요합니다. 송장번호를 직접 넣어도 됩니다.');
        wbs = [];
    } finally {
        releaseCanvas(src);
        src = null;
        $('ri-file').value = '';
        ocrBusy = false;
        setOcrButtons(false);
    }
    if (!failed) { const pk0 = pickWaybill(wbs); dh.push(`결과: 송장 ${pk0.auto ? (pk0.auto.guess ? '짐작 자동' : '자동') : (pk0.list.length ? `후보 ${pk0.list.length}개` : '없음')} · 이름 ${sender ? `읽음(${nameFrom || '?'})` : '없음'}`); }
    showDiag('label', dh, mySeq !== parcelSeq);
    if (mySeq !== parcelSeq) return;   // 인식하는 사이 [새 건]·[수정] — 다른 건에 끼우지 않고 버린다
    if (sender && !$('ri-sender').value.trim()) { $('ri-sender').value = normSender(sender); emitState(); }
    cur.swapAll = false;   // 송장 사진은 방금 찍은 것
    cur.wbAsk = true;   // 아래에서 번호를 넣으면 풀린다 — 못 읽었으면 다음에 직접 넣는 번호가 이 라벨 번호다
    if (failed) return;
    // 원운송장번호가 하나 읽혔을 때만 칸에 넣는다. 메인 송장번호만 읽혔으면 1개라도 넣지 않고 단추로(사람이 라벨과 맞춰 누름)
    const pk = pickWaybill(wbs);
    if (pk.auto) {
        setWb(pk.auto.wb, { check: true });
        setOcrMsg(pk.auto.guess ? `원운송장번호로 보이는 번호 읽음${pk.auto.fixed ? '(헷갈리는 글자 보정)' : ''} — 라벨 오른쪽 원운송장번호와 같은지 꼭 확인하세요.`
            : `원운송장번호 ${pk.auto.fixed ? '(헷갈리는 글자 보정) ' : ''}읽음 — 라벨과 같은지 확인하세요. 다르면 고쳐 주세요.`);
        buzz();
    } else if (pk.list.length) {
        cur.wbCands = pk.list;
        renderWbCands();
        setOcrMsg('원운송장번호를 찾지 못했습니다 — 라벨 오른쪽의 원운송장번호와 같은 번호를 누르거나 직접 넣어 주세요.');
        buzz();
    } else {
        setOcrMsg('송장번호를 찾지 못했습니다 — 라벨을 가까이·밝게 다시 찍거나 원운송장번호를 직접 넣어 주세요.');
        $('ri-wb').focus();
    }
}

// ───────── 반품서 읽기(상품 1차, 2026-12-11) ─────────
// 반품서는 표 — kor+eng psm 6 + 표 칸 선 지우기(ocrView lines — 선 옆 한 자리 수량이 빠지던 것). 1판 전체에서 상품코드를 하나도 못 찾으면 위·아래 반씩(10% 겹침) 확대해 2·3판.
//   상품 DB 에 있는 코드만 넣는다(이름·옵션은 DB 값). 헷갈리는 글자 하나를 고쳐 맞은 코드는 '보정됨'.
const SLIP_PSM = '6';
const SLIP_TOP = { y0: 0, y1: 0.55 };
const SLIP_BOTTOM = { y0: 0.45, y1: 1 };
const SLIP_VIEW = { lines: true, skew: true };   // 반품서도 기울기 바로 세우기(2026-12-14 — 라벨과 같은 까닭)
const slipFixed = new Set();   // 이 건에서 반품서 보정으로 넣은 코드(표시만 — 저장하지 않음)
const handEdited = new Set();  // 이 건에서 사람이 ±·✕ 로 고친 코드 — 반품서를 다시 찍어도 덮지 않는다(2026-12-11 리뷰)
const setSlipMsg = (text) => { $('ri-slip-msg').textContent = text || ''; };
function lookupCode(code) {
    const pid = PS.owner && PS.owner.get(code);
    const p = pid && PS.products.get(pid);
    const o = p && Array.isArray(p.o) ? p.o.find(x => x && x[0] === code) : null;
    return o ? { n: p.name || '', o: o[1] || '' } : null;
}
function setOcrButtons(dis) { $('ri-shot').disabled = dis; $('ri-slip').disabled = dis; renderSave(); renderDup(); }   // 읽는 동안 저장도 막는다
function onSlip() {
    if (!editOk('dash.defectEdit') || ocrBusy || cur.editing) return;
    $('ri-slip-file').value = '';
    $('ri-slip-file').click();
}
async function readSlip(file) {
    if (!file || ocrBusy) return;
    const dupWb = cur.dup && !cur.editing ? cur.dup.wb : '';
    freshAfterDup();
    if (dupWb) { cur.lastWb = dupWb; cur.wbAsk = true; }   // 방금 그 송장의 반품서일 수도 있다 — 다음에 다른 번호가 오면(라벨이든 손 입력이든) 확인 안내
    dropPeek();
    ocrBusy = true;
    const mySeq = parcelSeq;
    setOcrButtons(true);
    setSlipMsg(ocrReady('kor+eng') ? '반품서 읽는 중…' : '글자 인식 도구를 처음 한 번 받습니다(약 9MB, 이 기기에 저장 — 다음부터는 빠름)…');
    let src = null, res = null, failed = '';
    diagLog = diagOn() ? [] : null;
    const dh = [];
    try {
        src = await photoSource(file);
        dh.push(`사진 ${src.width}x${src.height}`);
        file = null;
        $('ri-slip-file').value = '';
        await keepShot(src, 's', mySeq, dh);   // 상품 DB 보다 먼저 — DB 를 못 읽어도 사진은 남는다(2026-12-16)
        try { await ensureCatalog(); } catch (e) { failed = 'catalog'; throw e; }
        dh.push(`상품 DB: 상품 ${PS.products.size} · 옵션코드 ${PS.owner ? PS.owner.size : 0}`);
        const onProg = (m) => {
            if (mySeq === parcelSeq && m && typeof m.progress === 'number' && /load|init/i.test(m.status || '')) setSlipMsg(`글자 인식 도구 받는 중(처음 한 번)… ${Math.round(m.progress * 100)}%`);
        };
        let t = await readPass(src, null, SLIP_PSM, 'slip', 1, mySeq, onProg, setSlipMsg, '반품서 읽는 중', SLIP_VIEW);
        res = parseSlipLines(t, { lookup: lookupCode });
        t = '';
        if (!res.items.length && mySeq === parcelSeq) {
            let t2 = await readPass(src, SLIP_TOP, SLIP_PSM, 'slipTop', 2, mySeq, onProg, setSlipMsg, '반품서 읽는 중', SLIP_VIEW);
            const a = parseSlipLines(t2, { lookup: lookupCode });
            t2 = '';
            let t3 = mySeq === parcelSeq ? await readPass(src, SLIP_BOTTOM, SLIP_PSM, 'slipBottom', 3, mySeq, onProg, setSlipMsg, '반품서 읽는 중', SLIP_VIEW) : '';
            const b = parseSlipLines(t3, { lookup: lookupCode });
            t3 = '';
            res = mergeSlip(a, b);
        }
    } catch (e) {
        console.warn('[교환반품 입고] 반품서 읽기 실패:', e && (e.code || e.message));
        if (!failed) failed = 'ocr';
        dh.push(`실패(${failed}): ${errKind(e)}`);
    } finally {
        releaseCanvas(src);
        src = null;
        $('ri-slip-file').value = '';
        ocrBusy = false;
        setOcrButtons(false);
    }
    if (res) dh.push(`결과: 상품 DB 맞음 ${res.found}줄(상품 ${res.items.length}개) · 코드 모양인데 못 맞춤 ${res.unread}줄 · 코드 모양 전체 ${(res.rows || []).length}`);
    showDiag('slip', dh, mySeq !== parcelSeq);
    if (mySeq !== parcelSeq) return;   // 읽는 사이 [새 건]·[수정] — 다른 건에 끼우지 않는다
    if (failed) {
        setSlipMsg(failed === 'catalog' ? '상품 DB 를 읽지 못해 반품서 줄을 맞출 수 없습니다 — 바코드로 찍거나 검색해 주세요.'
            : (isOnline() ? '반품서를 읽지 못했습니다 — 다시 찍거나 바코드로 찍어 주세요.'
                : '연결 필요 — 글자 인식 도구를 처음 받을 때는 인터넷이 필요합니다. 바코드로 찍어도 됩니다.'));
        return;
    }
    const r = applySlip(cur.items, res.items, { keep: handEdited });
    cur.items = r.items;
    for (const it of res.items) { if (it.fixed) slipFixed.add(it.c); else slipFixed.delete(it.c); }
    const parts = [];
    if (r.added + r.replaced) parts.push(`반품서에서 ${r.added + r.replaced}줄 읽음 — 줄마다 반품서와 같은지 확인하세요(수량 ± 로 고침).`);
    else if (r.kept) parts.push('반품서에서 새로 넣을 줄이 없습니다.');
    else parts.push('반품서에서 상품을 찾지 못했습니다 — 바코드로 찍거나 검색해 주세요.');
    if (r.replaced) parts.push(`이미 넣은 ${r.replaced}줄은 더하지 않고 반품서 수량으로 맞췄습니다.`);
    if (r.kept) parts.push(`직접 고친 ${r.kept}줄은 그대로 두었습니다.`);
    if (res.unread) parts.push(`반품서에서 ${res.unread}줄을 못 읽었습니다 — 바코드로 찍어 주세요.`);
    if (r.full) parts.push(`${ITEMS_MAX}줄이 넘어 ${r.full}줄은 넣지 못했습니다.`);
    setSlipMsg(parts.join(' '));
    renderItems();
    if (r.added + r.replaced) buzz();
}

// ───────── 상품 찾기 ─────────
// 상품 DB 는 한 번만 받는다(loadCatalog 가 목록을 비우고 다시 채우므로 — js/return-catalog.js)
const ensureCatalog = () => ensureSharedCatalog(db);
async function handleCode(term, src) {
    const t = String(term || '').trim();
    if (!t) return;   // 빈 칸 Enter(사유를 고르는 중 스캐너 Enter 포함)는 아무것도 안 함
    if (saving) { scanWhileSaving = true; setFindMsg(SAVING_PICK); return; }   // 찍은 글자는 칸에 남겨 둠(저장 뒤 비우기에서도 지키고 안내) — 저장이 끝난 뒤 Enter
    const parked = parkPick();   // 사유를 고르는 중 다른 상품 — 앞 상품은 '사유 미선택' 줄로 남긴다(안내는 남겨 둠)
    $('ri-search').value = '';
    $('ri-cands').hidden = true;
    let catOk = true;
    if (!PS.meta || !PS.products.size) setFindMsg('상품 DB 불러오는 중…', true);
    try { await ensureCatalog(); } catch (e) {
        catOk = false;
        console.warn('[교환반품 입고] 상품 DB 읽기 실패:', e && e.code ? e.code : e);
    }
    if (catOk) {
        const r = findCandidates(PS.products, t, { limit: 30 });
        const qp = quickPick(r.items);
        if (qp) {
            const c = r.items[qp.ci], o = c.opts[qp.oi];
            return pick({ c: o.code, n: c.name, o: o.option, s: src, known: true, sibs: c.opts.map(y => y.code) }, parked);
        }
        const list = [];
        const seen = new Set();
        r.items.forEach(c => {
            const pre = Array.isArray(c.pre) && c.pre.length ? new Set(c.pre) : null;
            c.opts.forEach(o => {
                if (!o.code || seen.has(o.code) || list.length >= 80 || (pre && !pre.has(o.code))) return;
                seen.add(o.code);
                list.push({ c: o.code, n: c.name, o: o.option, s: src, known: true, gone: !!(o.gone || c.gone), sibs: c.opts.map(y => y.code) });
            });
        });
        if (list.length) {
            cands = list;
            $('ri-cands').innerHTML = list.map((x, i) => `<button type="button" class="ri-cand" data-cand="${i}">${esc(x.n || '-')}
                <small>${esc(x.o || '옵션 없음')} · ${esc(x.c)}${x.gone ? ' · 사라진 상품' : ''}</small></button>`).join('');
            $('ri-cands').hidden = false;
            setFindMsg(`${list.length}개${list.length >= 80 || r.more ? ' (더 있음 — 글자를 더 넣으세요)' : ''} — 옵션을 고르세요.${parked ? " (앞 상품은 '사유 미선택' 줄로 넣었습니다)" : ''}`, true);
            return;
        }
    }
    // 상품 DB 에 없음 — 상품코드 모양(S+숫자)일 때만 이름 없이(불량 기록과 같은 규칙)
    const code = normCode(t);
    if (code && UNKNOWN_CODE_RE.test(code)) return pick({ c: code, n: '', o: '', s: src, known: false }, parked);
    setFindMsg(catOk ? '찾는 상품이 없습니다 — 상품코드(S…)나 바코드를 넣어 주세요.'
        : '상품 DB 를 읽지 못해 바코드·이름으로 찾을 수 없습니다 — 상품코드(S…)를 그대로 넣으면 이름 없이 넣을 수 있습니다.');
}
/** 상품을 골랐다 — 줄을 바로 넣지 않고 사유 패널을 연다([정상] 또는 사유 → 수선 여부를 눌러야 줄이 들어감).
 *  parked = 바로 앞에서 고르던 상품을 '사유 미선택' 줄로 남겼음(그 안내를 지우지 않는다) */
function pick(x, parked = false) {
    if (!canEdit()) return;
    if (saving) { setFindMsg(SAVING_PICK); return; }   // 저장이 끝나면 화면을 비우므로(resetParcel) 지금 고른 상품이 조용히 사라진다
    cands = [];
    $('ri-cands').hidden = true;
    const c = normCode(x.c);
    if (!c) { setFindMsg('이 상품코드는 넣을 수 없는 모양입니다(영문·숫자·하이픈만).'); return; }
    if (parkPick()) parked = true;
    if (x.known === false) unknownCodes.add(c);
    if (!parked) setFindMsg('');
    reason.open({ kind: 'new', x: { ...x, c } });
    renderSave();
    buzz();
}
const unknownCodes = new Set();   // 상품 DB 에 없던 코드(안내 표시용, 이 화면 동안)
const SAVING_PICK = '저장 중 — 끝난 뒤 찍어 주세요.';
const SAVING_TAP = '저장 중 — 끝난 뒤 다시 눌러 주세요.';   // 줄 ±·✕·[사유 고르기]·[남은 줄 모두 정상] — 저장이 끝나면 화면을 비우므로 고친 것이 사라진다
const SAVED_PENDING = '저장 중에 찍은 코드가 칸에 있습니다 — Enter 를 눌러 주세요.';
let scanWhileSaving = false;   // 저장하는 사이 상품 칸에 찍음 — 저장 뒤 비우기에서 칸 글자를 지키고 안내
/** 사유를 고르는 중 다른 상품을 찍음 — 앞 상품(새로 고른 것)은 '사유 미선택' 줄로 남긴다(입고 수량을 잃지 않게). 줄 대상이면 그냥 닫음.
 *  안내를 남겼으면 true */
function parkPick() {
    const t = reason.target();
    if (!t) return false;
    reason.close();
    if (t.kind !== 'new') { renderSave(); return false; }
    const r = addUnit(cur.items, t.x, null);
    if (!r.ok) { setFindMsg(`${t.x.n || t.x.c} — ${r.why}`); renderSave(); return true; }
    cur.items = r.items;
    setFindMsg(r.kept ? `${t.x.n || t.x.c} — 반품서 줄이 있어 그대로 두었습니다(사유 미선택).`
        : r.opened ? `${t.x.n || t.x.c} — 사유를 고르지 않아 반품서 정상 줄에서 1개를 '사유 미선택' 줄로 돌렸습니다(수량은 그대로). 줄의 [사유 고르기]로 정해 주세요.`
            : `${t.x.n || t.x.c} — 사유를 고르지 않아 '사유 미선택' 줄로 넣었습니다. 줄의 [사유 고르기]로 정해 주세요.`);
    renderItems();
    return true;
}
/** 사유 패널에서 골랐다 — 새 상품이면 1개 넣기(반품서 미선택 줄이 있으면 거기서 1개 떼어 옴), 줄이면 그 줄의 n 개를 옮김 */
function onPicked(t, grade, n) {
    if (!canEdit()) return;
    let r;
    if (t.kind === 'new') r = addUnit(cur.items, t.x, grade);
    else {
        const it = cur.items[t.idx];
        if (!it || lineKey(it) !== t.key) { setFindMsg('그 사이 줄이 바뀌었습니다 — 줄을 다시 눌러 주세요.'); focusSearch(); return; }
        r = assignLine(cur.items, t.idx, grade, n);
    }
    if (!r.ok) { setFindMsg(`${t.x.n || t.x.c} — ${r.why}`); focusSearch(); return; }
    cur.items = r.items;
    const label = grade === 'n' ? '정상' : gradeText({ g: 'd', rl: grade.rl, r: grade.r, rp: grade.rp });
    const name = `${t.x.n || t.x.c}${t.x.o ? ` [${t.x.o}]` : ''}`;
    setFindMsg(t.kind !== 'new' ? `${name} — ${n}개를 ${label}(으)로 정했습니다.`
        : r.kept ? `${name} — 반품서 줄에 이미 있어 그대로 두었습니다(${label}).`
            : r.split ? `${name} — 반품서 줄에서 1개를 ${label}(으)로 옮겼습니다(수량은 그대로).`
                : `${name} — ${label} 1개 넣었습니다.`, true);
    renderItems();
    buzz();
    focusSearch();
}
function onPickCancel(t) {
    setFindMsg(t.kind === 'new' ? `${t.x.n || t.x.c} — 취소됨, 넣지 않았습니다.` : '');
    renderSave();
}
/** 사유 고르는 동안에도 커서는 상품 칸 — 스캐너의 다음 바코드 Enter 가 단추를 누르지 않게(PC 만, 카메라를 켰으면 그대로) */
function focusSearch() {
    if (isTouch() || paneHidden() || !canEdit() || scanCam.wanted()) return;
    try { $('ri-search').focus({ preventScroll: true }); } catch (_) { /* 표시만 */ }
}
const reason = reasonPanel({ db, canEdit, isAdmin, email: () => me.email, focus: () => focusSearch(), onDone: onPicked, onCancel: onPickCancel });

function renderItems() {
    const list = cur.items;
    $('ri-items').innerHTML = list.length ? list.map((it, i) => `<li class="ri-item${it.g ? '' : ' open'}">
        <div class="ri-item-main">
            <div class="ri-item-name">${esc(it.n || it.c)}</div>
            <div class="ri-item-sub">${esc(it.o || '옵션 없음')} · ${esc(it.c)}${unknownCodes.has(it.c) && !it.n ? ' · <span class="warn">상품 DB 에 없는 코드</span>' : ''}${it.s === 'ocr'
                ? ` · <span class="ri-ocr-tag">반품서에서 읽음${slipFixed.has(it.c) ? '(보정됨)' : ''}, 확인</span>` : ''}${it.g === 'd' && it.m ? ` · ${esc(it.m)}` : ''}</div>
            <button type="button" class="ri-grade ${it.g === 'd' ? 'bad' : it.g === 'n' ? 'ok' : 'open'}" data-pick="${i}">${esc(gradeText(it) || '사유 고르기')}</button>
        </div>
        <button type="button" class="d-btn" data-dec="${i}" aria-label="1개 빼기"${it.q <= 1 ? ' disabled' : ''}>−</button>
        <span class="ri-item-qty num">${it.q}</span>
        <button type="button" class="d-btn" data-inc="${i}" aria-label="1개 더하기">+</button>
        <button type="button" class="d-btn" data-del="${i}" aria-label="이 줄 빼기">✕</button>
    </li>`).join('') : `<li class="ri-empty">반품서를 찍거나, 상품 바코드를 찍거나 검색해서 넣어 주세요(${ITEMS_MAX}줄까지).</li>`;
    const open = unassignedCount(list);
    $('ri-all-normal').hidden = !open;
    $('ri-all-normal').textContent = `남은 줄 모두 정상 (${open}줄)`;
    renderSave();
}
/** [남은 줄 모두 정상] — 사유를 고르지 않은 줄을 한 번에 정상으로 */
function setAllNormal() {
    if (!canEdit()) return;
    if (saving) { setFindMsg(SAVING_TAP); return; }
    const r = allNormal(cur.items);
    if (!r.ok) { setFindMsg(r.why); return; }
    if (!r.n) return;
    cur.items = r.items;
    setFindMsg(`${r.n}줄을 정상으로 정했습니다.`, true);
    renderItems();
}
/** 줄의 [사유 고르기] — 같은 패널을 그 줄 대상으로(개수 기본 = 그 줄 수량) */
function pickLine(idx) {
    const it0 = cur.items[idx];
    if (!it0 || !canEdit()) return;
    if (saving) { setFindMsg(SAVING_TAP); return; }
    const key = lineKey(it0);
    parkPick();
    // 앞 상품을 미선택 줄로 넣으면 목록이 새 사본이 되고 자리가 바뀔 수 있다 — 줄 키로 다시 찾는다(같은 키 줄에 합쳐졌으면 수량도 새 값)
    const at = cur.items.findIndex(y => lineKey(y) === key);
    if (at < 0) { setFindMsg('그 사이 줄이 바뀌었습니다 — 줄을 다시 눌러 주세요.'); focusSearch(); return; }
    const it = cur.items[at];
    reason.open({ kind: 'line', idx: at, item: it, key, sibs: sibsOf(it.c), known: !unknownCodes.has(it.c) });
    renderSave();
}
/** 같은 상품의 옵션 코드들(분류 자동 — 그 옵션이 로케이션에 없어도 다른 옵션으로 정함). 상품 DB 를 아직 못 받았으면 [] */
function sibsOf(code) {
    try {
        if (!PS.products || !PS.products.size) return [];
        const r = findCandidates(PS.products, code, { limit: 5 });
        const qp = quickPick(r.items);
        return qp ? r.items[qp.ci].opts.map(y => y.code) : [];
    } catch (_) { return []; }
}

// ───────── 저장 ─────────
function renderSave() {
    const btn = $('ri-save');
    const wb = curWb();
    let why = '';
    if (!canEdit()) why = '기록 권한이 없습니다.';
    else if (ocrBusy) why = '글자 읽는 중 — 끝나면 저장할 수 있습니다.';
    else if (!isOnline()) why = '연결 필요 — 인터넷이 연결되면 저장할 수 있습니다.';
    else if (!(cur.editing ? cur.editing.box : curBox())) why = '박스번호를 먼저 적어 주세요.';
    else if (!wb) why = '송장번호 12자리를 넣어 주세요.';
    else if (cur.dup) why = '이미 기록된 송장입니다.';
    else if (reason.isOpen()) why = '고르는 중인 상품의 사유를 먼저 골라 주세요([취소]하면 넣지 않음).';
    else if (!cur.items.length) why = '상품을 하나 이상 넣어 주세요.';
    else if (unassignedCount(cur.items)) why = `사유를 고르지 않은 줄 ${unassignedCount(cur.items)}개 — 줄의 [사유 고르기]를 누르거나 [남은 줄 모두 정상]을 눌러 주세요.`;
    btn.disabled = !!why || saving;
    $('ri-shot').disabled = $('ri-slip').disabled = ocrBusy || saving;   // 저장하는 사이 다음 건을 찍으면 앞 건 결과(비우기·중복 안내)가 다음 건에 온다
    btn.textContent = cur.editing ? '고친 내용 저장' : '이 건 저장';
    $('ri-save-msg').textContent = saving ? '저장 중…' : (why || `${cur.items.length}줄 · ${itemsQty(cur.items)}개 — 저장하면 다음 건으로 넘어갑니다.`);
    $('ri-offline').hidden = isOnline();
    emitState();
}
/** 모드 단추(교환반품 스캔)에 '작성 중'·'읽는 중'·'사진 올리는 중' 알리기 — 참거짓만(송장·이름은 넣지 않는다) */
function emitState() {
    const dirty = !!(cur.editing || cur.items.length || cur.shots.length || $('ri-wb').value.trim() || $('ri-sender').value.trim());
    try { window.dispatchEvent(new CustomEvent('return-scan:state', { detail: { dirty, busy: !!(ocrBusy || saving), up: queueState().left > 0 } })); } catch (_) { /* 표시만 */ }
}
async function save() {
    if (saving || ocrBusy || !editOk('dash.defectEdit')) return;
    if (!isOnline()) { renderSave(); showResult('bad', '<b>연결 필요</b> — 인터넷이 연결되면 다시 눌러 주세요.'); return; }
    const editing = cur.editing;
    if (!editing) {   // 다른 사람이 오늘 같은 박스에 넣었으면 저장 전에 한 번 묻는다(박스 칸을 화면을 열 때 기억값으로 채웠으면 여기서 처음 묻게 된다)
        const box0 = curBox();
        if (box0 && !(await askBox(box0))) {
            showResult('info', '저장하지 않았습니다 — 위 박스번호를 바꾼 뒤 다시 눌러 주세요.');
            focusBox();
            return;
        }
        if (saving || ocrBusy || cur.editing || curBox() !== box0) return;   // 묻는 사이 바뀜 — 다시 누르게
    }
    // 앞 건 사진이 이 건에 붙기 전에 한 번 묻는다 — '송장번호가 바뀌었습니다' 안내를 그냥 지나쳤거나, 마지막 라벨에서 번호를 못 읽었는데 칸에 앞 번호가 남아 있음
    const swapped = editing ? '' : swapWhat();
    if (swapped || (!editing && cur.wbAsk && cur.shots.some(s => s.kind === 'l'))) {
        const seq = parcelSeq, shots0 = cur.shots, wb0 = curWb(), uid0 = uidNow();
        const yes = await showConfirm(swapped ? `송장번호가 바뀌었습니다(지금 ${fmtWaybill(wb0)}) — ${swapped}이 이 송장 것이 맞습니까?`
            : `마지막에 찍은 라벨에서 송장번호를 못 읽었습니다 — 그 라벨의 번호가 ${fmtWaybill(wb0)} 이 맞습니까?`, { title: '이 건 저장', okText: '맞음 — 저장' });
        if (!yes) return;
        if (seq !== parcelSeq || cur.shots !== shots0 || curWb() !== wb0 || uid0 !== uidNow() || saving || ocrBusy) {
            showResult('bad', '확인하는 사이 내용이 바뀌어 저장하지 않았습니다 — 다시 눌러 주세요.');
            return;
        }
        cur.wbAsk = false;
        cur.swap = null;   // 사람이 맞다고 했다 — 저장이 실패해 다시 눌러도 또 묻지 않는다
        renderSwap();
    }
    // 고칠 때는 그 건의 박스 그대로(작업 박스 칸은 지금 여는 박스 — 건드리지 않는다)
    const x = { date: editing ? editing.date : kstDate(), box: editing ? editing.box : curBox(), wb: editing ? editing.wb : curWb(),
        sender: typedSender($('ri-sender').value), items: cur.items };
    const err = checkParcel(x);
    if (err) { showResult('bad', esc(err)); return; }
    let d;
    try { d = parcelDocOf(x, { by: me.name, email: me.email }); } catch (e) { showResult('bad', esc(e.message)); return; }
    if (!editing && x.date !== watchDate) startWatch();   // 자정을 넘김 — 새 날짜로 구독
    const ref = doc(db, COL, editing ? editing.id : parcelIdOf(d.wb));
    const nBad = d.items.reduce((n, it) => n + (it.g === 'd' ? it.q : 0), 0);
    const what = `${esc(d.box)} 박스 · ${esc(fmtWaybill(d.wb))} · ${d.nItems}줄 ${d.qty}개${nBad ? ` (불량 ${nBad})` : ''}`;
    const shots = editing ? [] : cur.shots, uid = uidNow();   // 지금 누른 건의 사진 — 저장하는 사이 화면이 바뀌어도 이것만 이 문서에 붙인다
    saving = true;
    renderSave();
    renderDup();
    try {
        // 불량 줄(ReturnDefects 건 연결 줄)도 같은 transaction — 읽기를 모두 먼저(건 → 바뀔 불량 줄), 그다음 쓰기
        const r = await withTimeout(runTransaction(db, async (tx) => {
            const s = await tx.get(ref);
            let oldItems = [];
            if (editing) {
                if (!s.exists()) return { gone: true };
                if (normWaybill(s.data().wb) !== d.wb) return { gone: true };
                oldItems = (parcelRowOf(s.id, s.data()) || { items: [] }).items;   // 화면이 아니라 저장돼 있던 줄과 비교(다른 폰이 고쳤을 수 있다)
            } else if (s.exists()) return { dup: parcelRowOf(s.id, s.data()) || { date: '?', box: '?' } };
            const plan = defectPlan(oldItems, d.items, { date: d.date, box: d.box, p: ref.id, by: d.by, email: d.email });
            const refs = plan.map(x => doc(db, DEFECT_COL, x.id));
            const snaps = [];
            for (const dr of refs) snaps.push(await tx.get(dr));
            if (editing) {
                tx.update(ref, { v: d.v, box: d.box, sender: d.sender, items: d.items, nItems: d.nItems, qty: d.qty,   // v 2 로 올림(옛 v 1 건도)
                    at: serverTimestamp(), email: d.email, by: d.by });
            } else {
                tx.set(ref, { ...d, createdAt: serverTimestamp(), at: serverTimestamp(), expireAt: Timestamp.fromMillis(expireAtMs()) });
            }
            // 수량 > 0 → 쓰기(merge — 수선 진행 fix 는 남음), 0 이고 있으면 0 으로(이력은 0 줄을 숨김), 0 이고 없으면 건너뜀
            plan.forEach((x, i) => {
                if (!x.qty && !snaps[i].exists()) return;
                tx.set(refs[i], { ...x.data, qty: x.qty, at: serverTimestamp() }, { merge: true });
            });
            return { ok: true };
        }), SAVE_MS, '저장');
        if (r.dup) {
            if (curWb() === d.wb) { cur.dup = r.dup; renderDup(); }   // 그 사이 번호를 고쳤으면 안내만
            showResult('bad', `<b>이미 기록된 송장</b> — ${esc(r.dup.date)} · ${esc(r.dup.box)} 박스. 저장하지 않았습니다.`);
            speak('이미 기록된 송장');
            return;
        }
        if (r.gone) { showResult('bad', '그 건이 지워졌거나 바뀌었습니다 — 새 건으로 다시 넣어 주세요.'); resetKeepScan(); return; }
        showResult('ok', `<b>${editing ? '고쳤습니다' : '저장됨'}</b> — ${what}`);
        speak(editing ? '수정 저장' : `저장. ${d.qty}개`);
        buzz([40, 60, 40]);
        if (uid && uid === uidNow()) enqueue(ref.id, shots, { box: d.box, wb: d.wb });   // 문서 id 로 대기열에 — 올라가기를 기다리지 않고 다음 건
        resetKeepScan({ keepResult: true });
    } catch (e) {
        console.warn('[교환반품 입고] 저장 실패:', e && (e.code || e.message));
        showResult('bad', `${esc(errText(e))}<br><small>${what} — 저장됐는지 오늘 기록에서 확인한 뒤 다시 눌러 주세요.</small>`);
    } finally {
        saving = false;
        if (scanWhileSaving && $('ri-search').value.trim()) setFindMsg(SAVED_PENDING);   // 저장이 안 됐어도 같은 안내(칸 글자 그대로)
        scanWhileSaving = false;
        renderSave();
        renderDup();
    }
}
/** 저장 뒤 비우기 — 저장하는 사이 상품 칸에 찍은 글자는 지킨다(안내는 save 의 finally). 자동으로 다시 찾지 않는다(두 번 넣지 않게) */
function resetKeepScan(opts) {
    const keep = scanWhileSaving ? $('ri-search').value : '';
    resetParcel(opts);
    if (keep) $('ri-search').value = keep;
}
function resetParcel({ keepResult = false } = {}) {
    dropPeek();
    dropShotUrls(cur.shots);
    shotsNote = '';
    cur = newParcel();
    dupSeq++;
    parcelSeq++;
    $('ri-wb').value = '';
    $('ri-wb').readOnly = false;
    $('ri-wb').classList.remove('check');
    $('ri-sender').value = '';
    $('ri-file').value = '';
    $('ri-edit-tag').hidden = true;
    $('ri-edit-tag').textContent = '수정 중';
    $('ri-shot').hidden = false;
    $('ri-slip').hidden = false;
    $('ri-search').value = '';
    $('ri-cands').hidden = true;
    reason.close();
    setFindMsg('');
    setOcrMsg('');
    setSlipMsg('');
    slipFixed.clear();
    handEdited.clear();
    $('ri-slip-file').value = '';
    markDiagOld();
    if (!keepResult) showResult('', '');
    renderWbCands();
    renderShots();   // renderDup 도 여기서
    renderItems();
}
function startEdit(id) {
    if (!editOk('dash.defectEdit')) return;
    const r = rows.find(o => o.id === id);
    if (!r || !editableRow(r)) { showResult('bad', '오늘 기록한 건만 고칠 수 있습니다.'); return; }
    resetParcel();
    cur.editing = { id: r.id, wb: r.wb, date: r.date, box: r.box };
    cur.items = r.items.map(it => ({ ...it }));
    $('ri-wb').value = fmtWaybill(r.wb);
    $('ri-wb').readOnly = true;
    $('ri-sender').value = r.sender;
    $('ri-edit-tag').textContent = `${r.box} 박스 건 수정 중`;
    $('ri-edit-tag').hidden = false;
    $('ri-shot').hidden = true;
    $('ri-slip').hidden = true;   // 수정 때는 라벨 찍기처럼 반품서 찍기도 숨긴다(바코드·검색·± 로 고침)
    setOcrMsg(`송장번호·박스(${r.box})는 바꿀 수 없습니다 — 틀렸으면 관리자에게 지워 달라고 한 뒤 새로 넣어 주세요. 위 박스번호 칸은 지금 작업 박스 그대로입니다. 사유는 줄의 단추를 눌러 바꿉니다.`);
    renderItems();
    $('ri-parcel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function removeParcel(id) {
    if (!isAdmin()) return;
    const r = listRows().find(o => o.id === id);
    if (!r) return;
    const nBad = r.items.filter(it => it.g === 'd').length;
    const yes = await showConfirm(`${r.box} 박스 · ${fmtWaybill(r.wb)} 건을 지울까요?${r.photos.length ? ` 사진 ${r.photos.length}장도 같이 지웁니다.` : ''}${nBad ? ` 불량 ${nBad}줄도 지웁니다(교환반품 이력에서 빠짐).` : ''} 되돌릴 수 없습니다.`, { title: '건 지우기', okText: '지우기', danger: true });
    if (!yes) return;
    // 사진 → 문서 → 그 사이 올라온 사진 순서(2026-12-16). 사진은 폴더 목록으로 — 문서 photos 에 없는 올리다 만 파일까지.
    //   목록을 못 받거나 못 지우면 문서를 남긴다(문서가 먼저 없어지면 남은 사진을 찾을 수 없다). 지우는 동안 이 기기의 그 건 올리기는 멈춘다
    let step = 'photo', gone = 0;
    try {
        await holdQueue(id);
        gone = await deletePhotos(id);
        step = 'doc';
        // transaction 으로 — deleteDoc 은 끊겨도 기기에 남았다가 나중에 저절로 지워져 '기록은 남았습니다'가 거짓이 된다.
        //   불량 줄(건 연결 줄)도 같이 — 지금 건의 줄 + p 로 찾은 줄(사유를 바꿔 수량 0 이 된 옛 줄까지. 못 찾으면 지금 줄만)
        let linked = [];
        try { linked = (await withTimeout(getDocs(query(collection(db, DEFECT_COL), where('p', '==', id))), SAVE_MS, '불량 줄 찾기')).docs.map(d => d.id); }
        catch (e) { console.warn('[교환반품 입고] 불량 줄 찾기 실패:', e && (e.code || e.message)); }
        await withTimeout(runTransaction(db, async (tx) => {
            const ref = doc(db, COL, id);
            const s = await tx.get(ref);
            const sv = s.exists() ? parcelRowOf(s.id, s.data()) : null;
            const src = sv || r;
            const ids = new Set([...linked, ...defectPlan(src.items, [], { date: src.date, box: src.box, p: id }).map(x => x.id)]);
            ids.forEach(x => tx.delete(doc(db, DEFECT_COL, x)));
            tx.delete(ref);
        }), SAVE_MS, '지우기');
        step = 'rest';
        dropQueued(id);
        if (view) { view.rows = view.rows.filter(o => o.id !== id); renderList(); }   // 지난 날짜 목록은 구독이 아니다
        await deletePhotos(id);
    } catch (e) {
        console.warn('[교환반품 입고] 지우기 실패:', e && (e.code || e.message));
        showResult('bad', step === 'photo' ? '사진을 지우지 못해 건을 그대로 두었습니다 — 연결을 확인한 뒤 다시 눌러 주세요.'
            : step === 'doc' ? (gone ? '사진은 지웠고 기록은 남았습니다 — 다시 지워 주세요.' : esc(errText(e))) : `${esc(r.box)} 박스 건은 지웠습니다. 다만 그 사이 올라온 사진이 남았는지 확인하지 못했습니다.`);
    } finally { releaseQueue(id); }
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
        if (!cur.editing && curWb() && !cur.dup) onWbChange();   // 다른 폰이 방금 같은 송장을 넣었을 때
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
//   접힌 동안 목록 안 작은 사진은 화면에 안 보이므로 받지 않는다(watchThumbs). 펼칠 때 다시 그린다.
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
/** 사진 칸(송장·반품서) — 작은 사진은 화면에 보일 때만 받는다(watchThumbs) */
function photoHtml(r, edit) {
    const wait = pendingOf(r.id);
    return photoTiles(r, edit && photoAddable(r, Date.now(), wait.length), wait).map(t => `<div class="ri-ph"><span class="ri-ph-label">${t.label}</span>${
        t.names.map(n => `<button type="button" class="ri-ph-btn" data-photo="${esc(n)}" data-photo-id="${esc(r.id)}" aria-label="${t.label} 사진 크게 보기"><img data-thumb alt=""></button>`).join('')}${
        t.up ? `<span class="ri-ph-note">${t.up === 'fail' ? '아직 못 올림' : '올리는 중'}</span>` : ''}${
        t.more ? `<button type="button" class="d-btn ri-ph-more" data-photo-add="${t.kind}" data-photo-id="${esc(r.id)}" aria-label="${t.label} 사진 더 붙이기">+</button>` : ''}${
        t.state === 'add' ? `<button type="button" class="d-btn d-btn-sm" data-photo-add="${t.kind}" data-photo-id="${esc(r.id)}">+ ${t.label}</button>` : ''}${
        t.state === 'none' ? '<span class="ri-ph-note">없음</span>' : ''}</div>`).join('');
}
// 작은 사진 — 받은 주소는 메모리에 두어 목록을 다시 그려도 새로 받지 않는다(js/return-photos.js)
let thumbWatch = null;
async function loadThumb(b) {
    const img = b.querySelector('[data-thumb]');
    try { img.src = await thumbUrl(b.dataset.photoId, b.dataset.photo); b.classList.remove('bad'); }
    catch (e) { console.warn('[교환반품 입고] 작은 사진 받기 실패:', e && (e.code || e.message)); b.classList.add('bad'); }   // 눌러서 크게 보기는 된다
}
function watchThumbs() {
    if (thumbWatch) thumbWatch.disconnect();
    thumbWatch = null;
    const wait = [];
    $('ri-list').querySelectorAll('[data-photo]').forEach((b) => {
        const u = thumbNow(b.dataset.photoId, b.dataset.photo);
        if (u) b.querySelector('[data-thumb]').src = u; else wait.push(b);
    });
    if (!wait.length) return;
    if (!('IntersectionObserver' in window)) { wait.forEach(loadThumb); return; }
    const w = thumbWatch = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { w.unobserve(e.target); loadThumb(e.target); } }), { rootMargin: '200px 0px' });
    wait.forEach(b => w.observe(b));
}
// 크게 보기 — 열 때 원본을 받고 닫을 때 주소를 해제한다. 사진을 누르면 맞춤 ↔ 원래 크기
let bigSeq = 0, bigUrl = '', bigFrom = null;
function closeBig() {
    bigSeq++;
    if (bigUrl) URL.revokeObjectURL(bigUrl);
    bigUrl = '';
    const box = $('ri-big');
    if (!box || box.hidden) return;
    $('ri-big-img').removeAttribute('src');
    box.hidden = true;
    if (bigFrom && bigFrom.isConnected) bigFrom.focus({ preventScroll: true });
    bigFrom = null;
}
async function openBig(id, name, from) {
    const r = listRows().find(o => o.id === id);
    if (!r || !$('ri-big')) return;
    closeBig();
    const seq = ++bigSeq;
    const img = $('ri-big-img'), msg = $('ri-big-msg');
    bigFrom = from;
    $('ri-big-title').textContent = `${PHOTO_KINDS[name[0]] || ''} 사진 · ${r.box} 박스`;
    $('ri-big-body').classList.remove('is-full');
    img.hidden = true;
    msg.textContent = '사진 받는 중…';
    msg.hidden = false;
    $('ri-big').hidden = false;
    $('ri-big-close').focus({ preventScroll: true });
    try {
        const url = await fullUrl(id, name);
        if (seq !== bigSeq) { URL.revokeObjectURL(url); return; }   // 그 사이 닫았거나 다른 사진
        bigUrl = url;
        img.src = url;
        img.hidden = false;
        msg.hidden = true;
    } catch (e) {
        console.warn('[교환반품 입고] 사진 열기 실패:', e && (e.code || e.message));
        if (seq === bigSeq) msg.textContent = e && e.code === 'storage/unauthorized' ? '사진을 볼 권한이 없습니다.' : '사진을 열지 못했습니다 — 연결을 확인한 뒤 다시 눌러 주세요.';
    }
}
function onBigTap(e) {
    const body = $('ri-big-body'), img = $('ri-big-img');
    const rc = img.getBoundingClientRect();
    const fx = (e.clientX - rc.left) / Math.max(1, rc.width), fy = (e.clientY - rc.top) / Math.max(1, rc.height);
    if (!body.classList.toggle('is-full')) return;
    body.scrollLeft = img.offsetWidth * fx - body.clientWidth / 2;   // 누른 자리가 가운데로
    body.scrollTop = img.offsetHeight * fy - body.clientHeight / 2;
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
                <div class="ri-parcel-wb">${esc(fmtWaybill(r.wb))} <span class="t-2">${esc(r.sender || '-')}</span></div>
                <div class="ri-parcel-items">${r.items.map(it => `${esc(itemText(it))} <span class="ri-gtag${it.g === 'd' ? ' bad' : ''}">${esc(gradeText(it))}</span>`).join(' · ')}</div>
                <div class="ri-parcel-sub">${esc(r.by || '-')}${r.createdMs ? ' · ' + hhmm(r.createdMs) : ''}</div>
                <div class="ri-phs">${photoHtml(r, edit)}</div>
            </div>
            ${edit && editableRow(r) ? `<button type="button" class="d-btn d-btn-sm" data-edit="${esc(r.id)}">수정</button>` : ''}
            ${admin ? `<button type="button" class="d-btn d-btn-sm d-btn-risk" data-remove="${esc(r.id)}">지우기</button>` : ''}
        </div>`).join('')}
    </div>`).join('');
    watchThumbs();
}

// ───────── 카메라 바코드 스캔(html5-qrcode — js/supplies-io.js 와 같은 판·SRI, 누를 때 받음) ─────────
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
let lastCode = { text: '', at: 0 };
function setScanUi(on) {
    $('ri-scan').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('ri-scan').textContent = on ? '스캔 끄기' : '스캔';
    $('ri-reader-wrap').hidden = !on;
}
// 켜기·끄기와 폰 화면이 꺼졌다 켜진 뒤 되살리기는 js/lib/camera-session.js
const scanCam = cameraSession({
    reader: 'ri-reader',
    lib: loadQrLib,
    options: () => {
        const F = window.Html5QrcodeSupportedFormats;
        const formats = F ? [F.CODE_128, F.CODE_39, F.EAN_13, F.QR_CODE].filter(v => v !== undefined) : undefined;
        return { formatsToSupport: formats, verbose: false, experimentalFeatures: { useBarCodeDetectorIfSupported: true } };
    },
    constraints: { facingMode: 'environment' },
    config: { fps: 10, qrbox: { width: 260, height: 140 } },
    allow: () => canEdit(),
    onText: (text) => {
        const now = Date.now();
        if (text === lastCode.text && now - lastCode.at < 2500) return;   // 같은 바코드를 비추는 동안은 한 번만
        lastCode = { text, at: now };
        handleCode(text, 'scan');
    },
    onOff: (why, err) => {
        setScanUi(false);
        if (why === 'gone' || why === 'denied') return;
        console.warn('[교환반품 입고] 카메라 꺼짐:', why, err && (err.name || err.message || err));
        showAlert(why === 'lib' ? '스캐너 도구를 불러오지 못했습니다. 네트워크를 확인한 뒤 다시 눌러 주세요.'
            : why === 'lost' ? LOST_TEXT
            : '카메라를 시작할 수 없습니다 — 카메라 권한을 확인해 주세요. USB 스캐너는 상품 칸에 바로 읽히면 됩니다.', { title: '스캔', isError: true });
    }
});
function startScan() {
    if (scanCam.wanted() || !editOk('dash.defectEdit')) return;
    setScanUi(true);
    scanCam.start();
}
function stopScan() {
    scanCam.stop();
    setScanUi(false);
}

// ───────── 권한에 따라 보이기 ─────────
function renderPerm() {
    $('ri-parcel').hidden = !canEdit();
    if (!canEdit()) reason.close();
    reason.renderAdmin();
    renderHead();
    renderSave();
    renderList();
}

// ───────── 이벤트 ─────────
function wire() {
    $('ri-box').value = normBox(lsGet(BOX_KEY));
    $('ri-box').addEventListener('change', () => commitBox());
    $('ri-box').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitBox(true); $('ri-box').blur(); } });
    $('ri-box').addEventListener('input', () => { renderHead(); renderSave(); });
    $('ri-shot').addEventListener('click', onShot);
    $('ri-slip').addEventListener('click', onSlip);
    $('ri-slip-file').addEventListener('change', () => {
        const f = $('ri-slip-file').files && $('ri-slip-file').files[0];
        if (f) readSlip(f);
    });
    $('ri-file').addEventListener('change', () => {
        const f = $('ri-file').files && $('ri-file').files[0];
        if (f) readLabel(f);
    });
    $('ri-wb-cands').addEventListener('click', (e) => {
        const b = e.target.closest('[data-wbc]');
        const c = b && cur.wbCands[Number(b.dataset.wbc)];
        if (!c) return;
        cur.wbCands = []; renderWbCands();
        setWb(c.wb, { check: true });
        setOcrMsg('고른 번호가 라벨과 같은지 한 번 더 보세요.');
    });
    $('ri-wb').addEventListener('input', () => {
        if (cur.editing) return;
        const pos = $('ri-wb').value;
        const f = fmtWaybillTyping(pos);
        if (f !== pos) $('ri-wb').value = f;
        $('ri-wb').classList.remove('check');
        if (cur.dup) { cur.wbAsk = true; cur.swapAll = true; }   // 이미 기록된 송장 번호를 지우고 다음 번호를 넣는 중 — 찍어 둔 사진은 앞 건 것일 수 있다
        if (cur.wbAsk && curWb()) noteSwap();
        onWbChange();
    });
    $('ri-wb').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('ri-sender').focus(); } });
    // 직접 넣은 두 글자(홍동)는 가운데 *(홍*동) — typedSender. 칸을 벗어날 때(Enter·저장 단추 누름 포함) 바로 보이게
    $('ri-sender').addEventListener('change', () => { const v = $('ri-sender').value; if (v.trim()) $('ri-sender').value = typedSender(v); });
    $('ri-sender').addEventListener('input', emitState);
    $('ri-sender').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('ri-search').focus(); } });
    $('ri-dup').addEventListener('click', (e) => {
        const b = e.target.closest('[data-dup-edit]'); if (b) { startEdit(b.dataset.dupEdit); return; }
        const p = e.target.closest('[data-dup-photo]'); if (p) attachShots(p.dataset.dupPhoto);
    });
    $('ri-scan').addEventListener('click', () => (scanCam.wanted() ? stopScan() : startScan()));
    $('ri-search').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        handleCode($('ri-search').value, 'manual');
    });
    $('ri-cands').addEventListener('click', (e) => { const b = e.target.closest('[data-cand]'); if (b && cands[Number(b.dataset.cand)]) pick(cands[Number(b.dataset.cand)]); });
    $('ri-items').addEventListener('click', (e) => {
        const hand = (idx) => { const it = cur.items[idx]; if (it) handEdited.add(it.c); };
        if (saving && e.target.closest('[data-inc], [data-dec], [data-del], [data-pick]')) { setFindMsg(SAVING_TAP); return; }
        const i = e.target.closest('[data-inc]'); if (i) { hand(Number(i.dataset.inc)); cur.items = bumpItem(cur.items, Number(i.dataset.inc), 1); renderItems(); return; }
        const d = e.target.closest('[data-dec]'); if (d) { hand(Number(d.dataset.dec)); cur.items = bumpItem(cur.items, Number(d.dataset.dec), -1); renderItems(); return; }
        const x = e.target.closest('[data-del]'); if (x) { hand(Number(x.dataset.del)); cur.items = removeItem(cur.items, Number(x.dataset.del)); renderItems(); return; }
        const g = e.target.closest('[data-pick]'); if (g) pickLine(Number(g.dataset.pick));
    });
    $('ri-all-normal').addEventListener('click', setAllNormal);
    reason.wire();
    $('ri-save').addEventListener('click', save);
    // 옛 화면 파일(진단 칸 없음)이 남은 기기에서도 아래 단추 연결이 멈추지 않게 ?. (2026-12-14 리뷰)
    $('ri-diag-copy')?.addEventListener('click', async () => {
        const t = $('ri-diag-text').value;
        let ok = false;
        try { await navigator.clipboard.writeText(t); ok = true; } catch (_) {
            try { $('ri-diag-text').select(); ok = document.execCommand('copy'); } catch (_) { ok = false; }
        }
        $('ri-diag-msg').textContent = ok ? '복사했습니다 — 대화창에 붙여 넣어 주세요.' : '복사가 안 됩니다 — 글을 길게 눌러 전체 선택 후 복사해 주세요.';
    });
    $('ri-reset').addEventListener('click', () => resetParcel());
    $('ri-list').addEventListener('click', (e) => {
        const ed = e.target.closest('[data-edit]'); if (ed) { startEdit(ed.dataset.edit); return; }
        const rm = e.target.closest('[data-remove]'); if (rm) { removeParcel(rm.dataset.remove); return; }
        const ph = e.target.closest('[data-photo]'); if (ph) { openBig(ph.dataset.photoId, ph.dataset.photo, ph); return; }
        const pa = e.target.closest('[data-photo-add]'); if (pa) onAddPhoto(pa.dataset.photoId, pa.dataset.photoAdd);
    });
    // 사진(2026-12-16) — 옛 화면 파일이 남은 기기에는 칸이 없어 ?.
    $('ri-shots-list')?.addEventListener('click', (e) => { const b = e.target.closest('[data-shot-del]'); if (b) setShots(cur.shots.filter((_, i) => i !== Number(b.dataset.shotDel))); });
    $('ri-add-file')?.addEventListener('change', () => {
        const f = $('ri-add-file').files && $('ri-add-file').files[0];
        if (f) addPhoto(f);
    });
    $('ri-up-retry')?.addEventListener('click', retryAll);
    $('ri-lost-close')?.addEventListener('click', clearLost);
    $('ri-swap-drop')?.addEventListener('click', dropSwapSlips);
    $('ri-list-date')?.addEventListener('change', () => setViewDate($('ri-list-date').value));
    $('ri-list-today')?.addEventListener('click', () => { $('ri-list-date').value = kstDate(); setViewDate(''); });   // 날짜 칸에 커서가 있어도 오늘로
    $('ri-big-close')?.addEventListener('click', closeBig);
    $('ri-big-img')?.addEventListener('click', onBigTap);
    $('ri-list-fold')?.addEventListener('click', () => setListOpen(!listOpen));
    window.addEventListener('online', renderSave);
    window.addEventListener('offline', renderSave);
    window.addEventListener('online', retryAll);   // 못 올린 사진 다시 — 화면으로 돌아왔을 때도
    document.addEventListener('visibilitychange', () => { if (!document.hidden) retryAll(); });
    // 올릴 사진이 남았으면 나가기 전에 묻는다 — 화면을 닫으면 그 사진은 없어진다(기록은 저장돼 있다)
    window.addEventListener('beforeunload', (e) => {
        if (!queueState().left || leaveAlreadyConfirmed()) return;
        e.preventDefault();
        e.returnValue = '';
    });
    onBeforeLeave(() => !queueState().left || confirm(`사진 ${queueState().left}장이 아직 안 올라갔습니다. 지금 나가면 그 사진은 저장되지 않습니다(기록은 저장됨).\n나갈까요?`));
    window.addEventListener('pagehide', () => { dropPeek(); if (scanCam.wanted()) stopScan(); stopOcr(); stopRec(); });   // 이름 인식 세션도(다음엔 저장분에서)
    // 화면을 숨기면 남긴 라벨 사진을 비운다(아이폰은 숨은 탭이 큰 그림을 쥐고 있으면 다시 불러온다)
    document.addEventListener('visibilitychange', () => { if (document.hidden) dropPeek(); });
    $('ri-peek-box')?.addEventListener('click', onPeekTap);
    $('ri-peek-close')?.addEventListener('click', () => { dropPeek(); });
    $('ri-peek-open')?.addEventListener('click', openPeek);
    // 자정이 지나면 오늘 목록을 새 날짜로(1분마다 날짜만 본다 — 읽기 없음). 고치는 중인 어제 건은 그대로 저장할 수 있다(36시간)
    setInterval(() => {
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
    if (!canView()) { stopWatch(); rows = []; view = null; viewSeq++; closeBig(); clearThumbs(); }
    if (canEdit()) reason.ensureLocCls();   // 분류 자동 고르기용(로케이션 ZONE_ 한 번, 기록 권한만)
    renderPerm();
});
let settingsLoaded = false;
let lastUid = '';
onAuthStateChanged(auth, async (user) => {
    const uid = user ? user.uid : '';
    if (lastUid && lastUid !== uid) { dropPhotos(); if (uid) resetParcel(); }   // 로그아웃·다른 계정 — 앞 사람이 찍은 사진·받아 둔 그림을 남기지 않는다
    lastUid = uid;
    shellCtx(user ? { signedIn: true, uid: user.uid } : { signedIn: false });
    $('ri-loading').hidden = true;
    if (!user) {
        stopWatch();
        rows = [];
        resetParcel();
        renderList();   // 가려진 목록에도 앞 사람 기록·사진을 남기지 않는다
        $('ri-gate').hidden = false;
        $('ri-main').hidden = true;
        if (scanCam.wanted()) stopScan();
        return;
    }
    me = { email: String(user.email || '').toLowerCase(), name: '' };
    loadMemberName(user);
    $('ri-gate').hidden = true;
    $('ri-main').hidden = false;
    if (!settingsLoaded) { settingsLoaded = true; reason.loadSettings(); }   // 사유 목록(ReturnDefectSettings/main)
    if (canView() && !unwatch) startWatch();
    if (canEdit()) reason.ensureLocCls();
    renderPerm();
    ensureCatalog().catch(() => { /* 찾을 때 다시 시도 */ });   // 첫 스캔 전에 미리 받아 둔다
    focusStart();
});

// ───────── 교환반품 스캔(js/return-scan.js 가 부른다) ─────────
function focusStart() {
    if (paneHidden() || isTouch() || !canEdit() || $('ri-main').hidden) return;
    if ($('ri-box').value) $('ri-search').focus(); else $('ri-box').focus();
}
/** 화면에서 떠날 때 — 카메라만 끈다(옛 [불량] 모드 전환용, 2026-12-21 모드가 하나가 되어 지금은 부르는 곳 없음) */
export function leaveMode() {
    if (scanCam.wanted()) stopScan();
}
/** 불러온 뒤 — 저장 단추 다시 판정, PC 는 입력칸에 커서 */
export function enterMode() {
    renderSave();
    focusStart();
}
