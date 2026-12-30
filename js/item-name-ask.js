// === js/item-name-ask.js — 이름을 못 찾은 상품의 상품명·옵션을 사람이 적는 창(교환반품 스캔 입고·불량)과 동봉 금액·주문번호 창(입고) — 2026-12-29 사용자 요청 ===
import { escapeHtml as esc } from './utils.js?v=a4954994ca3e-a6b412f1';
import { normWaybill, parseFee, FEE_MAX, normOrderNo, ORDER_BAD } from './lib/return-intake.js?v=855433dffb7c-077cd1e2';
import { scanCode } from './lib/hangul-keys.js?v=a55695793692-11a77aee';

const LEN = 100;
const FAST_MS = 50, FAST_N = 6;   // 이보다 빠르게 이만큼 이어진 뒤 온 Enter = 스캐너(사람은 이렇게 빨리 못 친다)
const SCANNED = '바코드가 찍혔습니다. 찍은 상품은 넣지 않았습니다. 이 창을 닫은 뒤 다시 찍어 주세요.';
const tidy = (v) => String(v || '').replace(/\s+/g, ' ').trim();
/** 창이 떠 있는 사이 찍힌 바코드인가 — 상품명으로 저장되지 않게(한글 자판으로 찍힌 'ㄴ123456' 도) */
export const isScanText = (v) => /^S\d{4,12}$/i.test(scanCode(tidy(v))) || !!normWaybill(tidy(v)) || /^\d{8,14}$/.test(tidy(v));

/**
 * 적는 창 뼈대 — 스캐너로 찍힌 바코드는 받지 않는다(찍히기 전 글자로 되돌림). Esc·[취소] = null.
 *   fields = 입력칸 HTML · acts = 아래 단추 줄 앞에 더 놓을 HTML([data-give] 를 누르면 give[값] 으로 끝) · read(form) → { v } 또는 { bad: 칸, text } · next(칸) → Enter 로 갈 다음 칸(없으면 넣기)
 */
function openAsk({ title, sub, fields, acts = '', give = {}, read, next = () => null }) {
    return new Promise((resolve) => {
        const ov = document.createElement('div');
        ov.className = 'ri-ask';
        ov.setAttribute('data-esc-modal', '');
        ov.innerHTML = `<form class="ri-ask-box" role="alertdialog" aria-modal="true" aria-labelledby="ri-ask-t" novalidate>
            <h2 id="ri-ask-t">${esc(title)}</h2><div class="ri-ask-code">${esc(sub)}</div>
            ${fields}
            <p class="ri-ask-msg" role="alert" hidden></p>${acts}
            <div class="ri-ask-acts"><button type="button" class="d-btn" data-esc-close>취소</button><button type="button" class="d-btn d-btn-primary" data-ok>넣기</button></div></form>`;
        const form = ov.firstElementChild, msg = ov.querySelector('.ri-ask-msg');
        const done = (v) => { ov.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
        const bad = (el, text) => { msg.textContent = text; msg.hidden = false; el.focus(); };
        const submit = () => { const r = read(form); if (r.bad) bad(r.bad, r.text); else done(r.v); };
        // 스캐너로 찍은 글자 — 찍히기 전 글자로 되돌린다. 한글 조합 중(isComposing)이면 조합이 끝난 뒤에 되돌려야 해서 한 박자 늦춘다
        const run = { at: -Infinity, n: 0, el: null, was: '' };
        const scanned = (e) => {
            const near = e.timeStamp - run.at < FAST_MS && run.el === e.target;
            if (e.key === 'Enter') return near && run.n >= FAST_N;
            if (['Shift', 'Control', 'Alt', 'CapsLock', 'HangulMode'].includes(e.key)) return false;
            if (!near) Object.assign(run, { n: 0, el: e.target, was: e.target.value });
            run.n++; run.at = e.timeStamp;
            return false;
        };
        const onKey = (e) => {
            if (ov.contains(e.target) && e.target.matches('input') && scanned(e)) {
                e.preventDefault(); e.stopImmediatePropagation();
                const { el, was } = run;
                run.at = -Infinity;
                el.blur();
                setTimeout(() => { if (!ov.isConnected) return; el.value = was; bad(el, SCANNED); }, 0);
                return;
            }
            if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); done(null); return; }
            if (e.key !== 'Enter' || e.isComposing || !ov.contains(e.target) || e.target.closest('button')) return;
            e.preventDefault(); e.stopImmediatePropagation();
            const to = next(e.target, form);
            if (to) to.focus(); else submit();
        };
        form.addEventListener('submit', (e) => e.preventDefault());   // 한글 조합 중 Enter 로 창이 닫히지 않게 — 넣기는 단추·onKey 만
        ov.querySelector('[data-ok]').addEventListener('click', submit);
        ov.querySelector('[data-esc-close]').addEventListener('click', () => done(null));
        ov.querySelectorAll('[data-give]').forEach(b => b.addEventListener('click', () => done(give[b.dataset.give])));
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(ov);
        form.querySelector('input').focus();
    });
}

/** 상품명·옵션 → { n, o } | null(취소). 상품명은 꼭, 옵션은 비워도 됨 */
export const askItemName = ({ code, n = '', o = '' }) => openAsk({
    title: '상품명 적기', sub: code,
    fields: `<label>상품명<input name="n" type="text" maxlength="${LEN}" autocomplete="off" enterkeyhint="next" value="${esc(n)}"></label>
            <label>옵션<input name="o" type="text" maxlength="${LEN}" autocomplete="off" enterkeyhint="done" placeholder="예: 블랙-S (없으면 비워 두기)" value="${esc(o)}"></label>`,
    next: (el, f) => (el === f.elements.n && tidy(el.value) && !isScanText(el.value) ? f.elements.o : null),
    read: (f) => {
        const a = f.elements.n, b = f.elements.o;
        for (const el of [a, b]) if (isScanText(el.value)) { el.value = ''; return { bad: el, text: SCANNED }; }
        return tidy(a.value) ? { v: { n: tidy(a.value), o: tidy(b.value) } } : { bad: a, text: '상품명을 적어 주세요.' };
    },
});

/** 동봉(교환반품비) → { fee: 금액 | 0(금액 모름) | null(동봉 없음) } | null(취소). 빈칸으로 [넣기]는 받지 않는다 — Enter 만 눌러 동봉이 생기지 않게 */
export const askFee = ({ fee = null, sub = '' } = {}) => openAsk({
    title: '동봉(교환반품비)', sub,
    fields: `<label>금액(원)<input name="fee" type="text" inputmode="numeric" maxlength="20" autocomplete="off" enterkeyhint="done" placeholder="예: 5000" value="${fee ? esc(fee) : ''}"></label>`,
    acts: `<div class="ri-ask-acts"><button type="button" class="d-btn" data-give="unknown">금액 모름</button>${fee == null ? '' : '<button type="button" class="d-btn" data-give="none">동봉 없음</button>'}</div>`,
    give: { unknown: { fee: 0 }, none: { fee: null } },
    read: (f) => {
        const el = f.elements.fee, v = parseFee(el.value);
        return v ? { v: { fee: v } } : { bad: el, text: tidy(el.value) ? `금액은 숫자로 1원부터 ${FEE_MAX.toLocaleString('en-US')}원까지 적어 주세요.` : '금액을 적거나 [금액 모름]을 눌러 주세요.' };
    },
});

/** 주문번호(타택배 송장, 2026-12-30) → { ono: 글자 | ''(지움) } | null(취소) */
export const askOrder = ({ ono = '', sub = '' } = {}) => openAsk({
    title: '주문번호 적기', sub,
    fields: `<label>주문번호<input name="ono" type="text" maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" placeholder="예: 20261230-0000123" value="${esc(ono)}"></label>`,
    acts: ono ? '<div class="ri-ask-acts"><button type="button" class="d-btn" data-give="none">주문번호 지우기</button></div>' : '',
    give: { none: { ono: '' } },
    read: (f) => {
        const el = f.elements.ono, v = normOrderNo(el.value);
        return v ? { v: { ono: v } } : { bad: el, text: tidy(el.value) ? ORDER_BAD : '주문번호를 적어 주세요. 모르면 [취소]를 누르세요.' };
    },
});
