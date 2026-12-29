// === js/item-name-ask.js — 이름을 못 찾은 상품의 상품명·옵션을 사람이 적는 창(2026-12-29 사용자 요청, 교환반품 스캔 입고·불량) ===
import { escapeHtml as esc } from './utils.js?v=a4954994ca3e-a6b412f1';
import { normWaybill } from './lib/return-intake.js?v=4fbcf4a5bcee-15cf9e53';
import { scanCode } from './lib/hangul-keys.js?v=a55695793692-11a77aee';

const LEN = 100;
const FAST_MS = 50, FAST_N = 6;   // 이보다 빠르게 이만큼 이어진 뒤 온 Enter = 스캐너(사람은 이렇게 빨리 못 친다)
const SCANNED = '바코드가 찍혔습니다. 찍은 상품은 넣지 않았습니다. 이 창을 닫은 뒤 다시 찍어 주세요.';
const tidy = (v) => String(v || '').replace(/\s+/g, ' ').trim();
/** 창이 떠 있는 사이 찍힌 바코드인가 — 상품명으로 저장되지 않게(한글 자판으로 찍힌 'ㄴ123456' 도) */
export const isScanText = (v) => /^S\d{4,12}$/i.test(scanCode(tidy(v))) || !!normWaybill(tidy(v)) || /^\d{8,14}$/.test(tidy(v));

/** @returns {Promise<{n:string,o:string}|null>} null = 취소. 상품명은 꼭, 옵션은 비워도 됨 */
export function askItemName({ code, n = '', o = '' }) {
    return new Promise((resolve) => {
        const ov = document.createElement('div');
        ov.className = 'ri-ask';
        ov.setAttribute('data-esc-modal', '');
        ov.innerHTML = `<form class="ri-ask-box" role="alertdialog" aria-modal="true" aria-labelledby="ri-ask-t" novalidate>
            <h2 id="ri-ask-t">상품명 적기</h2><div class="ri-ask-code">${esc(code)}</div>
            <label>상품명<input name="n" type="text" maxlength="${LEN}" autocomplete="off" enterkeyhint="next" value="${esc(n)}"></label>
            <label>옵션<input name="o" type="text" maxlength="${LEN}" autocomplete="off" enterkeyhint="done" placeholder="예: 블랙-S (없으면 비워 두기)" value="${esc(o)}"></label>
            <p class="ri-ask-msg" role="alert" hidden></p>
            <div class="ri-ask-acts"><button type="button" class="d-btn" data-esc-close>취소</button><button type="button" class="d-btn d-btn-primary" data-ok>넣기</button></div></form>`;
        const form = ov.firstElementChild, inN = form.elements.n, inO = form.elements.o, msg = ov.querySelector('.ri-ask-msg');
        const done = (v) => { ov.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
        const bad = (el, text) => { msg.textContent = text; msg.hidden = false; el.focus(); };
        const submit = () => {
            for (const el of [inN, inO]) if (isScanText(el.value)) { el.value = ''; bad(el, SCANNED); return; }
            if (!tidy(inN.value)) { bad(inN, '상품명을 적어 주세요.'); return; }
            done({ n: tidy(inN.value), o: tidy(inO.value) });
        };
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
            if (e.target === inN && tidy(inN.value) && !isScanText(inN.value)) inO.focus(); else submit();
        };
        form.addEventListener('submit', (e) => e.preventDefault());   // 한글 조합 중 Enter 로 창이 닫히지 않게 — 넣기는 단추·onKey 만
        ov.querySelector('[data-ok]').addEventListener('click', submit);
        ov.querySelector('[data-esc-close]').addEventListener('click', () => done(null));
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(ov);
        inN.focus();
    });
}
