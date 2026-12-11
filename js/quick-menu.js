// === js/quick-menu.js ===
// 대시보드(index.html) '퀵메뉴' (2026-11-27 휴대폰 · 2026-12-01 PC 도 — PC 는 단추 위에 작은 창으로 뜬다) — 오른쪽 아래 둥근 단추(예전 새로고침 단추 자리·모양). 새로고침은 당겨서(js/pull-refresh.js).
//   누르면 아래에서 시트가 올라와 바로가기 6개(큰 칸, 아이콘+이름). 바깥 누르기·Esc·단추 다시 누르기로 닫힌다.
//   권한: 메뉴(셸·사이드바)와 같은 판정 — lib/perm.js can + app.js 가 넣은 State.appState.perm. 없는 항목은 숨긴다.
//     페이지 바로가기는 각 페이지 page-gate 의 data-perm-page 와 같은 기능 id, 채우기는 refill-dash.js refillAllowed 그대로.
//   변경추천표는 대시보드에서 바로 연다(js/locrec-dash.js openLocRecFromDash — 대시보드 업무 카드와 같은 창).
//   (location.html?open=locrec 로 들어와도 로케이션관리에서 창이 열린다 — js/location.js)
//   검수 매니저 두 개는 권한 기능이 없다(업무 카드 버튼과 같이 로그인한 직원 모두).
// ⚠️ role="dialog"·data-act 를 쓰지 않는다 — 업무마감봇·업무예상알림이 그 선택자로 자기 확인창을 찾는다.
// ⚠️ 시트에 .fixed.inset-0 + justify-center 모양을 쓰지 않는다 — js/modal-esc.js 가 모달로 보고 ESC 로 닫으려 든다. ESC 는 여기서 처리한다.
// 색·모양은 css/dash-d.css(#quick-menu-*) — 토큰을 쓰므로 다크 모드는 html.dark 토큰을 따른다.
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { can } from './lib/perm.js?v=4fb933156899-7ac181cd';
import { refillAllowed, openRefillFromDash } from './refill-dash.js?v=c2d783d25ee4-5325a933';
import { locRecAllowed, openLocRecFromDash } from './locrec-dash.js?v=d7e2b2660e9c-50f7cb12';

const BTN_ID = 'quick-menu-btn';
const SHEET_ID = 'quick-menu-sheet';
const BACK_ID = 'quick-menu-backdrop';

const has = (id) => can(State.appState && State.appState.perm, id);
const svg = (d) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

const ICON_MENU = svg('<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>');
const ICON_CLOSE = svg('<path d="M6 6l12 12M18 6L6 18"/>');

// 검수 모듈은 누를 때 불러온다 — 이 파일은 ui-main-board.js 가 싣는데, 정적 import 로 잇으면 모듈 순환이 생긴다(이미 실린 모듈이라 바로 온다)
// only: 'mobile' | 'pc' — 그 화면에서만 보인다(2026-12-01 사용자 요청: PC 는 부족수량 스캔 대신 내 연차·근태관리·플랫폼 출고 · 비품 입·출고는 2026-12-04 PC 에도 다시). 없으면 둘 다
const ITEMS = [
    { key: 'supplies-io', label: '비품 입·출고', href: 'supplies-io.html', ok: () => has('supplies.edit'),
      icon: svg('<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/>') },
    { key: 'scan', only: 'mobile', label: '부족수량 스캔', sub: '입고 스캐너', href: 'scan.html', ok: () => has('scan.view'),
      icon: svg('<path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M8 12h8"/>') },
    // 내 연차·근태관리 — 사이드바 버튼을 그대로 누른다(app.js handleOpenHash 'leave' 와 같은 방식)
    { key: 'leave', only: 'pc', label: '내 연차·근태관리', ok: () => has('dash.leave'),
      run: () => { const b = ['open-my-leave-btn', 'open-my-leave-btn-mobile'].map(id => document.getElementById(id)).find(el => el && el.isConnected); if (b) b.click(); },
      icon: svg('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16M9 15l2 2 4-4"/>') },
    { key: 'ship', only: 'pc', label: '플랫폼 출고', href: 'ship.html', ok: () => has('ship.platform'),
      icon: svg('<path d="M3 7h11v9H3z"/><path d="M14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="1.6"/><circle cx="17" cy="18" r="1.6"/>') },
    { key: 'refill', label: '채우기표', ok: () => refillAllowed(), run: () => openRefillFromDash({ quick: true }),
      icon: svg('<path d="M4 20h16"/><path d="M7 16V9M12 16V5M17 16v-4"/>') },
    { key: 'locrec', label: '변경추천표', ok: () => locRecAllowed(), run: () => openLocRecFromDash({ quick: true }),
      icon: svg('<path d="M7 7h11l-3-3M17 17H6l3 3"/>') },
    { key: 'insp', label: '샘플검수 매니저', ok: () => true,
      run: () => import('./inspection-logic.js?v=2a38b297b87e-4c39e921').then(m => m.openInspectionManager()),
      icon: svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>') },
    { key: 'total-insp', label: '전량검수 매니저', ok: () => true,
      run: () => import('./total-inspection-logic.js?v=ec2a5aaf530c-83da7ab4').then(m => m.openTotalInspection()),
      icon: svg('<path d="M9 3h6l1 2h3v16H5V5h3z"/><path d="M9 13l2 2 4-4"/>') },
    // 상품재작업 매니저(2026-12-03) — 기능 dash.rework 가 있을 때만(역할 직원은 관리자가 역할에 넣어야 보인다)
    { key: 'rework', label: '상품재작업 매니저', ok: () => has('dash.rework'),
      run: () => import('./rework-dash.js?v=2a38b297b87e-19b79ad6').then(m => m.openReworkFromDash()),
      icon: svg('<path d="M4 4v5h5"/><path d="M20 20v-5h-5"/><path d="M5.5 15A7 7 0 0 0 18 17.5M18.5 9A7 7 0 0 0 6 6.5"/>') },
    // 교환반품 불량 기록(2026-12-10) — 휴대폰 스캔 화면(js/app-shell-data.js SHELL_QUICK_ITEMS 와 같은 항목)
    { key: 'return-defect', label: '교환반품 불량', href: 'return-defect.html', ok: () => has('dash.defect'),
      icon: svg('<path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3"/><path d="M12 8v5M12 16v.5"/>') },
    // 교환반품 입고 스캔(2026-12-11) — 라벨 찍기·상품 스캔 화면(js/app-shell-data.js SHELL_QUICK_ITEMS 와 같은 항목)
    { key: 'return-intake', label: '교환반품 입고', href: 'return-intake.html', ok: () => has('dash.defect'),
      icon: svg('<path d="M3 8l9-5 9 5v8l-9 5-9-5V8z"/><path d="M3 8l9 5 9-5M12 13v8"/>') }
];

const signedIn = () => !!(State.auth && State.auth.currentUser);

let btn = null, sheet = null, backdrop = null;

const isOpen = () => !!sheet && !sheet.hidden;
/** PC 모양인가 — css/dash-d.css 의 작은 창과 같은 기준(md, 768px) */
const isPc = () => { try { return matchMedia('(min-width:768px)').matches; } catch (e) { return false; } };

function renderItems() {
    const grid = sheet.querySelector('.qm-grid');
    const note = sheet.querySelector('.qm-note');
    const pc = isPc();
    const list = signedIn() ? ITEMS.filter(it => {
        if (it.only && it.only !== (pc ? 'pc' : 'mobile')) return false;
        try { return !!it.ok(); } catch (e) { return false; }
    }) : [];
    grid.innerHTML = list.map(it => {
        const inner = `<span class="qm-ico">${it.icon}</span><span class="qm-label">${it.label}</span>`
            + (it.sub ? `<span class="qm-sub">${it.sub}</span>` : '');
        return it.href
            ? `<a class="qm-item" href="${it.href}" data-qm="${it.key}">${inner}</a>`
            : `<button type="button" class="qm-item" data-qm="${it.key}">${inner}</button>`;
    }).join('');
    note.hidden = list.length > 0;
    note.textContent = signedIn() ? '쓸 수 있는 바로가기가 없습니다.' : '로그인한 뒤 쓸 수 있습니다.';
}

function open() {
    if (!sheet || isOpen()) return;
    renderItems();
    backdrop.hidden = false;
    sheet.hidden = false;
    void sheet.offsetHeight;                 // 올라오는 움직임이 보이게 한 번 그린 뒤 클래스를 붙인다
    sheet.classList.add('qm-open');
    backdrop.classList.add('qm-open');
    btn.classList.add('qm-btn-open');
    btn.setAttribute('aria-expanded', 'true');
    btn.setAttribute('aria-label', '퀵메뉴 닫기');
    btn.innerHTML = ICON_CLOSE;
    // 키보드·화면낭독기 — 첫 항목으로 초점(리뷰). 터치는 초점 표시가 거슬리지 않게 preventScroll 만
    const first = sheet.querySelector('.qm-item');
    if (first) { try { first.focus({ preventScroll: true }); } catch (e) { /* 무시 */ } }
}

function close() {
    if (!isOpen()) return;
    const hadFocus = sheet.contains(document.activeElement);
    sheet.classList.remove('qm-open');
    backdrop.classList.remove('qm-open');
    sheet.hidden = true;
    backdrop.hidden = true;
    btn.classList.remove('qm-btn-open');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', '퀵메뉴');
    btn.innerHTML = ICON_MENU;
    if (hadFocus) { try { btn.focus({ preventScroll: true }); } catch (e) { /* 무시 */ } }   // 닫으면 단추로 초점을 돌려놓는다
}

/** 대시보드에서 한 번 부른다(ui-main-board.js). 단추·시트는 body 에 붙는다. 휴대폰은 아래 시트, PC(md 이상)는 단추 위 작은 창(css/dash-d.css) */
export function setupQuickMenu() {
    if (typeof document === 'undefined' || document.getElementById(BTN_ID)) return;
    btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.className = 'fixed bottom-6 right-6 w-12 h-12 d-fab rounded-full z-50 flex items-center justify-center';   // 색은 css/dash-d.css (PC 도 보임, 2026-12-01)
    btn.setAttribute('aria-label', '퀵메뉴');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', SHEET_ID);
    btn.innerHTML = ICON_MENU;

    backdrop = document.createElement('div');
    backdrop.id = BACK_ID;
    backdrop.hidden = true;

    sheet = document.createElement('div');
    sheet.id = SHEET_ID;
    sheet.hidden = true;
    sheet.setAttribute('aria-label', '퀵메뉴');
    sheet.innerHTML = '<div class="qm-handle" aria-hidden="true"></div><div class="qm-title">퀵메뉴</div><div class="qm-grid"></div><p class="qm-note" hidden></p>';

    btn.addEventListener('click', () => (isOpen() ? close() : open()));
    backdrop.addEventListener('click', close);
    sheet.addEventListener('click', (e) => {
        const el = e.target.closest && e.target.closest('.qm-item');
        if (!el) return;
        const it = ITEMS.find(x => x.key === el.dataset.qm);
        close();
        if (!it || it.href) return;           // 링크는 그대로 이동
        try {
            Promise.resolve(it.run()).catch(err => console.warn('[퀵메뉴] 열지 못했습니다', it.key, err));
        } catch (err) { console.warn('[퀵메뉴] 열지 못했습니다', it.key, err); }
    });
    // Esc — 다른 창의 ESC 처리(modal-esc.js)까지 가지 않게 여기서 먹는다(열려 있을 때만)
    window.addEventListener('keydown', (e) => {
        if (!isOpen() || !(e.key === 'Escape' || e.key === 'Esc')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
    }, true);
    // 휴대폰 ↔ PC 모양이 바뀌면(창 폭이 md 를 넘나듦) 열린 창을 닫는다
    try { matchMedia('(min-width:768px)').addEventListener('change', close); } catch (e) { /* 옛 브라우저 */ }

    document.body.appendChild(backdrop);
    document.body.appendChild(sheet);
    document.body.appendChild(btn);
}

export const isQuickMenuOpen = isOpen;
