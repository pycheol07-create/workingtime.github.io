// === js/product-label-print.js ===
// 상품 바코드 출력 창(2026-12-23) — 상품마다 장수를 고치고 라벨 프린터로 인쇄한다. 데이터 관리 '교환반품 입고 이력' [바코드 출력]이 누를 때만 불러온다.
//   라벨 모양은 js/lib/product-label.js(이지어드민 양식 그대로). 인쇄는 화면 밖 iframe 문서로 — 화면의 다른 인쇄 설정과 섞이지 않는다. 프린터는 크롬 인쇄 창에서 고른다.
//   로케이션: Locations ZONE_* 를 창을 열 때 한 번 읽고 30분 둔다(문서가 800개쯤이라 매번 읽지 않는다). 대표 자리는 부족수량관리와 같은 규칙(buildLocIndex),
//     거기 없는 상품은 '한 자리 여러 상품'(more) 자리. 못 읽으면 알리고, 그래도 인쇄하면 로케이션 칸에 상품코드만 나온다.
//   용지 크기(mm)는 이 PC 에만 기억한다. 콘솔에는 오류 코드만.
// ⚠️ role=alertdialog · data-pl 만 쓴다 — 대화상자 역할·act 속성은 업무마감봇이 '마감 확인창'으로 읽는다(js/utils.js openAppDialog 와 같은 이유).
import { getDocsFromServer } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { escapeHtml as esc } from './utils.js?v=a4954994ca3e-a6b412f1';
import { zoneQuery } from './zone-feed.js?v=734b0f70aac0-00071a5b';
import { buildLocIndex } from './lib/mibal2-rows.js?v=30e12dd2ac3c-4e782542';
import { locItemsFromZone, isReserveLoc } from './lib/insp-packs.js?v=607199138b7a-98d936eb';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';
import { kstDate } from './lib/return-defect.js?v=b6379ebcbc5a-461a8392';
import { labelSvg, locText, printDate, copiesOf, paperOf, printHtml, TOTAL_MAX, COPIES_MAX } from './lib/product-label.js?v=9401103adfca-f19613f7';

const PAPER_KEY = 'productLabel.paper.v1';
const LOC_KEEP_MS = 30 * 60 * 1000;
const n = (x) => Number(x || 0).toLocaleString();

let locs = null;      // { at, uid, map: Map(상품코드 → {id, angle}) }
let open = null;      // 떠 있는 창 { close }
let frame = null;     // 인쇄용 iframe

/** 코드 → {id, angle} — 대표 자리 먼저, 없으면(비축뿐이어도) 같은 자리 상품(more). 비축 자리는 이지어드민 로케이션 칸에 없는 값이라 찍지 않는다 */
export function locMapOf(zoneDocs) {
    const angle = new Map();
    zoneDocs.forEach(z => Object.entries(z.data || {}).forEach(([id, o]) => { if (o && typeof o === 'object') angle.set(id, o.angleSize == null ? '' : String(o.angleSize)); }));
    const out = new Map(), etc = new Set();
    Object.entries(buildLocIndex(zoneDocs)).forEach(([code, v]) => {
        if (/^비축/.test(v.id)) return;
        out.set(code, { id: v.id, angle: angle.get(v.id) || '' });
        if (v.etcOnly) etc.add(code);   // 피킹 자리가 아님 — more 의 피킹 자리가 있으면 그쪽
    });
    zoneDocs.forEach(z => locItemsFromZone(z.data).forEach(x => {
        const code = String(x.code || '').trim();
        if (x.more && code && (!out.has(code) || etc.has(code)) && !isReserveLoc(x)) { out.set(code, { id: x.id, angle: angle.get(x.id) || '' }); etc.delete(code); }
    }));
    return out;
}
async function loadLocs(db, uid, force) {
    if (!force && locs && locs.uid === uid && Date.now() - locs.at < LOC_KEEP_MS) return locs;
    const snap = await withTimeout(getDocsFromServer(zoneQuery(db)), 30000, '로케이션 읽기');
    locs = { at: Date.now(), uid, map: locMapOf(snap.docs.map(d => ({ id: d.id, data: d.data() || {} }))) };
    return locs;
}

function loadPaper() { try { return paperOf(JSON.parse(localStorage.getItem(PAPER_KEY) || 'null')); } catch (_) { return paperOf(null); } }
function savePaper(p) { try { localStorage.setItem(PAPER_KEY, JSON.stringify(p)); } catch (_) { /* 저장 못 해도 이번 인쇄는 된다 */ } }

/** 이 PC 에 HY견고딕이 있는가 — 없는 글꼴을 부른 것과 글자 폭이 같으면 없는 것 */
function hasFont() {
    try {
        const c = document.createElement('canvas').getContext('2d'), t = '상품 바코드 S610509 www';
        return ['monospace', 'serif'].some(f => { c.font = `40px ${f}`; const a = c.measureText(t).width; c.font = `40px 'HY견고딕', ${f}`; return Math.abs(c.measureText(t).width - a) > 0.5; });
    } catch (_) { return true; }
}

/** 인쇄 문서는 다음 인쇄 때 치운다 — 바로 지우면 '시스템 대화상자를 사용하여 인쇄'에서 빈 종이가 나올 수 있다 */
function printSvgs(svgs, paper) {
    if (frame) frame.remove();
    const f = frame = document.createElement('iframe');
    f.id = 'pl-frame';
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.style.cssText = 'position:fixed;left:-10000px;top:0;width:400px;height:320px;border:0;';   // display:none 이면 빈 종이가 나올 수 있다
    f.onload = () => {
        const w = f.contentWindow;
        if (!w || frame !== f) return;
        w.print();
        if (open) open.focus();   // 인쇄 문서가 초점을 가져가면 ESC 로 창이 안 닫힌다
    };
    f.srcdoc = printHtml(svgs, paper);
    document.body.appendChild(f);
}

/** 창과 인쇄 문서를 치운다 — 계정이 바뀌거나 다른 화면으로 갈 때. forget 이면 읽어 둔 로케이션도 */
export function closeLabelPrint(forget = false) {
    if (open) open.close();
    if (forget) { locs = null; if (frame) { frame.remove(); frame = null; } }
}

/**
 * 출력 창 열기. items = groupByCode 결과 [{code, name, option, qty}], db·uid = 부르는 화면의 것(uid() 는 지금 계정).
 * 닫히면 끝나는 Promise — 한 번이라도 [인쇄]를 눌렀으면 true.
 */
export function openLabelPrint({ items, db, uid }) {
    closeLabelPrint();
    const owner = uid(), day = kstDate();
    const rows = items.map(x => ({ ...x, copies: Math.min(COPIES_MAX, x.qty) }));
    let paper = loadPaper(), map = null, state = 'wait', printed = false, seq = 0, msg = '';
    return new Promise((resolve) => {
        const back = document.activeElement;
        const ov = document.createElement('div');
        ov.id = 'pl-modal';
        ov.setAttribute('data-esc-modal', '');
        ov.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(30,40,60,.45);display:flex;align-items:center;justify-content:center;padding:16px;';
        const num = 'border:1px solid #D6DAE0;border-radius:8px;padding:6px 8px;font-size:14px;text-align:right;min-height:40px;';
        const btn = 'padding:8px 16px;border-radius:999px;border:1px solid #D6DAE0;background:#fff;color:#23272E;font-weight:700;font-size:13px;cursor:pointer;min-height:40px;';
        ov.innerHTML = `
        <div role="alertdialog" aria-modal="true" aria-label="상품 바코드 출력" style="background:#fff;border-radius:18px;max-width:860px;width:100%;max-height:92vh;display:flex;flex-direction:column;overflow:hidden;font-family:inherit;color:#23272E;">
            <div style="padding:18px 20px 6px;font-weight:700;font-size:16px;">상품 바코드 출력</div>
            <div id="pl-loc" role="status" style="padding:0 20px 10px;font-size:13px;color:#646B75;"></div>
            <div style="flex:1;min-height:0;overflow:auto;padding:0 20px;display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start;">
                <div style="flex:1 1 420px;min-width:0;overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:13px;">
                    <thead><tr style="text-align:left;color:#646B75;background:#F7F8FA;"><th style="padding:8px;">상품</th><th style="padding:8px;">로케이션</th><th style="padding:8px;text-align:right;">입고</th><th style="padding:8px;text-align:right;">장수</th></tr></thead>
                    <tbody>${rows.map((x, i) => `<tr style="border-top:1px solid #EEF0F3;">
                        <td style="padding:8px;"><div style="font-weight:700;">${esc(x.name || '-')}</div><div style="color:#646B75;">${esc(x.option)} · ${esc(x.code)}</div></td>
                        <td style="padding:8px;white-space:nowrap;" data-pl-loc="${i}"></td><td style="padding:8px;text-align:right;">${n(x.qty)}</td>
                        <td style="padding:8px;text-align:right;"><input data-pl-copies="${i}" type="number" inputmode="numeric" min="0" max="${COPIES_MAX}" step="1" value="${x.copies}" aria-label="${esc(x.code)} 장수" style="${num}width:76px;"></td></tr>`).join('')}</tbody></table></div>
                <div style="flex:0 0 260px;">
                    <div style="font-size:12px;color:#646B75;margin-bottom:4px;">미리보기 <span id="pl-pv-code"></span></div>
                    <div id="pl-preview" style="border:1px solid #D6DAE0;border-radius:8px;overflow:hidden;background:#fff;"></div>
                    <div style="font-size:12px;color:#646B75;margin-top:4px;">아래 빈 곳은 용지에 찍혀 있는 빨간 GOGOSING 자리입니다.</div>
                    <div style="margin-top:12px;font-size:13px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">용지(mm)
                        <input id="pl-w" type="number" min="20" max="120" step="0.5" value="${paper.w}" aria-label="용지 가로 mm" style="${num}width:70px;">×
                        <input id="pl-h" type="number" min="20" max="120" step="0.5" value="${paper.h}" aria-label="용지 세로 mm" style="${num}width:70px;"></div>
                    ${hasFont() ? '' : '<div id="pl-font" style="margin-top:8px;font-size:12px;color:#B45309;">이 PC 에 HY견고딕 글꼴이 없어 다른 글꼴로 인쇄됩니다. 바코드는 그대로입니다.</div>'}
                </div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 16px;margin-top:10px;background:#F7F8FA;border-top:1px solid #E6E8EC;">
                <span id="pl-sum" role="status" style="font-size:13px;flex:1 1 200px;"></span>
                <button type="button" data-pl="reload" style="${btn}">로케이션 다시 읽기</button>
                <button type="button" data-pl="close" data-esc-close style="${btn}">닫기</button>
                <button type="button" data-pl="print" style="${btn}background:#2F62C9;border-color:#2F62C9;color:#fff;"></button>
            </div>
        </div>`;
        const q = (s) => ov.querySelector(s);
        const locOf = (x) => { const l = map && map.get(x.code); return l ? locText(l.id, l.angle, x.code) : locText('', '', x.code); };
        const svgOf = (x) => labelSvg({ ...x, loc: locOf(x), date: printDate(day) });
        const total = () => rows.reduce((s, x) => s + x.copies, 0);
        const paperBad = () => ['#pl-w', '#pl-h'].some(s => { const v = Number(q(s).value); return !(v >= 20 && v <= 120); });
        function paint() {
            const t = total(), over = t > TOTAL_MAX, bad = paperBad();
            const noName = rows.filter(x => !x.name).length;
            const none = map ? rows.filter(x => !map.has(x.code)).length : 0;
            q('#pl-loc').textContent = state === 'wait' ? '로케이션을 읽는 중입니다…'
                : state === 'fail' ? '로케이션을 읽지 못했습니다. [로케이션 다시 읽기]를 눌러 주세요. 그대로 인쇄하면 로케이션 칸에 상품코드만 나옵니다.'
                : none ? `로케이션이 없는 상품 ${n(none)}개는 그 칸에 상품코드만 나옵니다.` : '장수를 고친 뒤 [인쇄]를 누르고, 인쇄 창에서 라벨 프린터를 골라 주세요.';
            if (noName) q('#pl-loc').textContent += ` 상품명이 없는 상품 ${n(noName)}개는 이름 칸이 비어 나옵니다.`;
            rows.forEach((x, i) => { const l = map && map.get(x.code); q(`[data-pl-loc="${i}"]`).textContent = l ? `${l.id}${l.angle ? `(${l.angle})` : ''}` : state === 'wait' ? '…' : '없음'; });
            const first = rows.find(x => x.copies > 0) || rows[0];
            q('#pl-preview').innerHTML = svgOf(first);
            q('#pl-pv-code').textContent = first.code;
            q('#pl-sum').textContent = over ? `한 번에 ${n(TOTAL_MAX)}장까지 인쇄합니다. 장수를 줄여 주세요(지금 ${n(t)}장).` : bad ? '용지 크기는 20~120mm 로 적어 주세요.' : msg;
            const p = q('[data-pl="print"]');
            p.textContent = `${n(t)}장 인쇄`;
            p.disabled = !t || over || bad || state === 'wait';
            p.style.opacity = p.disabled ? '.45' : '1';
            q('[data-pl="reload"]').disabled = state === 'wait';
        }
        async function read(force) {
            const my = ++seq;
            state = 'wait'; map = null; paint();
            try {
                const got = await loadLocs(db, owner, force);
                if (my !== seq) return;
                if (uid() !== owner) { close(); return; }
                map = got.map; state = 'ok';
            } catch (e) {
                if (my !== seq) return;
                console.error('[바코드 출력] 로케이션 읽기 실패:', e && (e.code || e.message));
                state = 'fail';
            }
            paint();
        }
        function close() {
            if (!open || open.close !== close) return;
            open = null; seq++;
            ov.remove();
            if (back && back.isConnected && back.focus) back.focus();
            resolve(printed);
        }
        ov.addEventListener('input', (e) => {
            const i = e.target.dataset.plCopies;
            msg = '';
            if (i !== undefined) rows[i].copies = copiesOf(e.target.value);
            paint();
        });
        ov.addEventListener('change', (e) => {   // 칸을 벗어나면 실제로 쓰는 수로 맞춰 보인다(200 넘게·글자를 적었을 때)
            const i = e.target.dataset.plCopies;
            if (i !== undefined) e.target.value = rows[i].copies;
        });
        ov.addEventListener('click', (e) => {
            const b = e.target.closest('[data-pl]');
            if (!b || b.disabled) return;
            if (b.dataset.pl === 'close') close();
            else if (b.dataset.pl === 'reload') read(true);
            else {
                if (uid() !== owner) { close(); return; }
                paper = paperOf({ w: Number(q('#pl-w').value), h: Number(q('#pl-h').value) });
                savePaper(paper);
                printed = true;
                msg = `${n(total())}장을 인쇄 창으로 보냈습니다.`;
                printSvgs(rows.flatMap(x => { const s = svgOf(x); return Array(x.copies).fill(s); }), paper);
                paint();
            }
        });
        open = { close, focus: () => q('[data-pl="print"]').focus() };
        document.body.appendChild(ov);
        const f = q('[data-pl-copies]');
        if (f) f.focus();
        read(false);
    });
}
