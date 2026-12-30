// === js/scan-mark.js — 카메라로 찍었을 때 '찍혔다'를 크게 보여 주는 표시 + 소리(2026-12-30 사용자 요청) ===
// 스캔 도구(html5-qrcode)의 초록 테두리는 바코드를 읽기만 하면 켜진다(받지 않은 것도) — 그래서 여러 번 찍게 됐다. 테두리는 css/return-scan.css 가 흰색으로 묶고,
//   화면이 실제로 받은 것만 이 표시로 알린다. 표시는 카메라 칸(wrap)을 덮는다 — reader 안에 넣으면 카메라를 다시 열 때 지워진다(js/lib/camera-session.js).
//   쓰는 곳: js/return-intake.js(직접 입력 화면) · js/return-defect.js. 화면 시험: tools/return-defect-check.py · return-intake-check.py

let ac = null;
/** 소리 — 아이폰은 화면을 누른 순간 한 번 풀어야 나중 소리가 난다(잠갔다 켜면 다시 멈춰 있어 누를 때마다 본다) */
function unlock() {
    try {
        const A = window.AudioContext || window.webkitAudioContext;
        if (!A) return;
        if (!ac) ac = new A();
        if (ac.state !== 'running') Promise.resolve(ac.resume()).catch(() => { /* 다음에 누를 때 */ });
    } catch (_) { /* 소리 없음 */ }
}
['touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, { capture: true, passive: true }));
/** ok = 짧고 높은 '삑' 한 번 · 아니면 낮은 소리 두 번 */
export function beep(ok = true) {
    try {
        if (!ac || ac.state !== 'running') return;
        for (const [at, hz, len] of ok ? [[0, 1760, 0.13]] : [[0, 330, 0.12], [0.18, 330, 0.12]]) {
            const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + at;
            o.type = ok ? 'sine' : 'square';
            o.frequency.value = hz;
            g.gain.setValueAtTime(ok ? 0.5 : 0.18, t);
            g.gain.setValueAtTime(ok ? 0.5 : 0.18, t + len - 0.03);
            g.gain.linearRampToValueAtTime(0, t + len);
            o.connect(g).connect(ac.destination);
            o.start(t);
            o.stop(t + len);
        }
    } catch (_) { /* 소리 없음 */ }
}

/**
 * 카메라 칸을 덮는 표시.
 *   show({ kind:'ok'|'ask'|'warn'|'wait', title, sub, note, btn, ms }) — ok·ask 는 칸 전체, warn·wait 는 아래 띠(비추는 데 방해되지 않게). ms 가 없으면 hide 까지 그대로.
 *   btn 을 누르면 onBtn(). 글자는 textContent 로만 넣는다.
 */
export function scanMark(wrap, onBtn) {
    const el = document.createElement('div');
    el.className = 'sm-mark';
    el.hidden = true;
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    wrap.classList.add('sm-wrap');
    wrap.appendChild(el);
    let timer = null;
    const line = (cls, text) => { if (!text) return; const d = document.createElement('div'); d.className = cls; d.textContent = text; el.appendChild(d); };
    const hide = () => { clearTimeout(timer); el.hidden = true; el.textContent = ''; };
    return {
        show({ kind = 'ok', title = '', sub = '', note = '', btn = '', ms = 0 }) {
            clearTimeout(timer);
            el.textContent = '';
            el.className = `sm-mark ${kind}`;
            if (kind === 'ok' || kind === 'ask') line('sm-sign', kind === 'ok' ? '✓' : '?');
            line('sm-title', title);
            line('sm-sub', sub);
            line('sm-note', note);
            if (btn) {
                const b = document.createElement('button');
                b.type = 'button'; b.className = 'sm-btn'; b.textContent = btn;
                b.addEventListener('click', () => { if (onBtn) onBtn(); });
                el.appendChild(b);
            }
            el.hidden = false;
            if (ms) timer = setTimeout(hide, ms);
        },
        hide,
        on: () => !el.hidden
    };
}
