// === js/return-edit.js — 데이터 관리 교환반품 두 이력의 [수정] 창(2026-12-31) ===
// 입고 이력(js/ui-history-intake.js)·교환반품 이력(js/ui-history-returns.js)이 누를 때 불러온다. 값 검사는 js/lib/return-edit.js, 저장은 js/return-edit-store.js.
//   송장번호는 관리자만(문서 이름이라 옮기고 지워야 한다). 정상·불량을 같이 적은 건(12/21~22)과 그 불량 줄은 서로 이어져 있어 일부만·못 고친다.
// ⚠️ role=alertdialog · data-re 만 쓴다 — 대화상자 역할·act 속성은 업무마감봇이 '마감 확인창'으로 읽는다(js/utils.js openAppDialog 와 같은 이유).
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { escapeHtml as esc, showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';
import { ensureCatalog } from './return-catalog.js?v=9d3791d6be69-191a38c9';
import { S as PS } from './products-store.js?v=242b0d96a46a-cc078cfc';
import { itemFromLoc } from './loc-item-name.js?v=91b4ec341c50-a6a98558';
import { findCandidates, quickPick } from './lib/insp-manual.js?v=e7093e5181c4-1dd53053';
import { scanCode } from './lib/hangul-keys.js?v=a55695793692-11a77aee';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';
import { CLS, REPAIR, fixOf, fixLabelOf, settingsOf, kstDate, normCode } from './lib/return-defect.js?v=5aabb4b09e8f-12214634';
import { fmtWaybill, addItem } from './lib/return-intake.js?v=64bec2ec4560-8f0b5baf';
import { parcelEdit, defectEdit, lockedParcel, lessFix, MIN_DATE } from './lib/return-edit.js?v=7ce6ac7de14c-7394531c';
import { saveParcelEdit, saveDefectEdit } from './return-edit-store.js?v=52d3340f4d8d-3c8fe67e';

const F = 'w-full text-sm border border-gray-300 rounded px-2 min-h-[40px] bg-white disabled:bg-gray-100 disabled:text-gray-500';
const B = 'text-sm font-bold px-4 rounded border min-h-[40px] disabled:opacity-40';
const lab = (t, html, cls = '') => `<label class="flex flex-col gap-1 text-xs text-gray-600 ${cls}">${t}${html}</label>`;
const inp = (name, v, more = '') => `<input name="${name}" type="text" autocomplete="off" value="${esc(v)}" class="${F}" ${more}>`;
const sel = (name, list, v) => `<select name="${name}" class="${F}">${list.map(([id, l]) => `<option value="${esc(id)}" ${id === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const dateInp = (v, off = '') => `<input name="date" type="date" value="${esc(v)}" min="${MIN_DATE}" max="${esc(kstDate())}" class="${F}" ${off}>`;
const FAIL = {
    changed: '그 사이 이 기록이 바뀌었습니다. 창을 닫고 [새로고침] 뒤 다시 고쳐 주세요.',
    dup: '이미 기록이 있는 송장번호입니다.',
    many: '합친 수량이 너무 많습니다.',
    'permission-denied': '고칠 권한이 없습니다(교환반품 편집 권한이 필요합니다).',
};
const failText = (e) => FAIL[e && e.code] || '저장했는지 확인하지 못했습니다. 연결을 확인하고, 창을 닫은 뒤 [새로고침]으로 값을 봐 주세요.';

/** 상품코드·바코드 → { c, n, o } — 상품 DB 먼저, 없으면 로케이션 데이터. 못 찾으면 이름이 빈 채로. 코드 모양이 아니면 null */
async function findItem(db, text) {
    const t = scanCode(text);
    try {
        await withTimeout(ensureCatalog(db), 20000, '상품 DB');
        const r = findCandidates(PS.products, t, { limit: 5 }), p = quickPick(r.items);
        if (p) { const c = r.items[p.ci], o = c.opts[p.oi]; return { c: o.code, n: c.name, o: o.option }; }
    } catch (e) { console.warn('[교환반품 고치기] 상품 DB 읽기 실패:', e && (e.code || e.message)); }
    const c = normCode(t);
    if (!c) return null;
    const it = await itemFromLoc(db, c);
    return { c, n: (it && it.n) || '', o: (it && it.o) || '' };
}

let open = null;   // 떠 있는 창 { close }
/** 창 닫기 — 계정이 바뀌거나 다른 화면으로 갈 때 */
export const closeEdit = () => { if (open) open.close(null); };

/**
 * 창 뼈대 → Promise(저장한 결과 | null). body = 칸 HTML, save(form) → 결과 또는 { err }(안내만). wire(form, say) = 칸마다 붙일 동작.
 *   저장하는 동안은 [취소]·Esc 로 닫지 못한다. 다른 화면으로 가서 창이 닫혀도 저장이 끝난 뒤 그 결과를 준다(못 했으면 { fail: 안내 글 }) — 저장됐는데 목록이 옛 값으로 남지 않게.
 */
function shell({ title, sub, note = '', body, save, wire = () => {} }) {
    closeEdit();
    return new Promise((resolve) => {
        const back = document.activeElement, ov = document.createElement('div');
        ov.id = 're-modal';
        ov.setAttribute('data-esc-modal', '');
        ov.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(30,40,60,.45);display:flex;align-items:center;justify-content:center;padding:12px;';
        ov.innerHTML = `<form role="alertdialog" aria-modal="true" aria-label="${esc(title)}" novalidate class="bg-white rounded-2xl w-full max-w-3xl flex flex-col overflow-hidden text-gray-800" style="max-height:94vh">
            <div class="px-5 pt-4 pb-2"><div class="font-bold">${esc(title)}</div><div class="text-xs text-gray-500">${esc(sub)}</div>${note ? `<div class="text-xs text-amber-700 mt-1">${esc(note)}</div>` : ''}</div>
            <div class="px-5 pb-4 overflow-auto flex flex-col gap-3" style="min-height:0">${body}</div>
            <div class="flex flex-wrap items-center gap-2 px-4 py-3 bg-gray-50 border-t border-gray-200">
                <span id="re-msg" role="alert" class="text-sm text-red-600 flex-1 min-w-[12rem]"></span>
                <button type="button" data-re="close" data-esc-close class="${B} bg-white border-gray-300 text-gray-700">취소</button>
                <button type="button" data-re="save" class="${B} bg-blue-600 border-blue-600 text-white">저장</button>
            </div></form>`;
        const form = ov.firstElementChild, q = (s) => ov.querySelector(s);
        const say = (t) => { q('#re-msg').textContent = t; };
        let busy = false;
        const me = { close: (v) => { if (open !== me) return; open = null; ov.remove(); if (back && back.isConnected) back.focus(); if (!busy) resolve(v); } };
        form.addEventListener('submit', (e) => e.preventDefault());   // Enter(스캐너 포함)로 저장되지 않게 — 저장은 단추만
        q('[data-re="close"]').addEventListener('click', () => { if (!busy) me.close(null); });
        q('[data-re="save"]').addEventListener('click', async () => {
            if (busy) return;
            busy = true; say('');
            q('[data-re="save"]').disabled = q('[data-re="close"]').disabled = true;
            q('[data-re="save"]').textContent = '저장 중…';
            let r = null, bad = '';
            try {
                r = await save(form);
                bad = (r && r.err) || '';
            } catch (e) {
                if (!FAIL[e && e.code] || e.code === 'permission-denied') console.error('[교환반품 고치기] 저장 실패:', e && (e.code || e.message));   // 안내로 끝나는 것(그 사이 바뀜 등)은 오류가 아니다
                bad = failText(e);
            }
            busy = false;
            if (open !== me) { resolve(bad ? { fail: bad } : r); return; }   // 저장하는 사이 다른 화면으로 갔다
            if (!bad) { me.close(r); return; }
            say(bad);
            q('[data-re="save"]').disabled = q('[data-re="close"]').disabled = false;
            q('[data-re="save"]').textContent = '저장';
        });
        open = me;
        document.body.appendChild(ov);
        wire(form, say);
        const first = form.querySelector('input:not([disabled]),select');
        if (first) first.focus();
    });
}

/** 입고 건 고치기 → { row(고친 줄), oldId } | { same } | null(취소) */
export function openParcelEdit({ db, row, admin, who }) {
    const lock = lockedParcel(row), off = lock ? 'disabled' : '', wbOff = lock || !admin ? 'disabled' : '';
    let items = row.items.map(x => ({ ...x }));
    const lines = () => items.map((x, i) => `<tr class="border-t border-gray-100">
        <td class="py-1 pr-2 text-xs whitespace-nowrap">${esc(x.c)}</td>
        <td class="py-1 pr-2" style="min-width:12rem">${inp(`n${i}`, x.n, `maxlength="200" aria-label="${esc(x.c)} 상품명" ${off}`)}</td>
        <td class="py-1 pr-2" style="min-width:8rem">${inp(`o${i}`, x.o, `maxlength="200" aria-label="${esc(x.c)} 옵션" ${off}`)}</td>
        <td class="py-1 pr-2" style="width:5rem">${inp(`q${i}`, x.q, `inputmode="numeric" maxlength="3" aria-label="${esc(x.c)} 수량" ${off}`)}</td>
        <td class="py-1">${lock ? '' : `<button type="button" data-re-del="${i}" class="${B} bg-white border-gray-300 text-gray-600">빼기</button>`}</td></tr>`).join('');
    const read = (f) => items.map((x, i) => ({ ...x, n: f.elements[`n${i}`].value, o: f.elements[`o${i}`].value, q: f.elements[`q${i}`].value }));
    const body = `<div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
            ${lab('날짜', dateInp(row.date, off))}${lab('박스번호', inp('box', row.box, `maxlength="20" ${off}`))}${lab('보내는분(가린 이름)', inp('sender', row.sender, 'maxlength="20"'))}
            ${lab(`${row.old ? '원운송장번호' : '반품 송장번호'}${admin ? '' : '(관리자만)'}`, inp('wb', fmtWaybill(row.wb), `maxlength="24" ${wbOff}`))}
            ${row.old ? '' : lab('원운송장번호', inp('owb', fmtWaybill(row.orig), 'inputmode="numeric" maxlength="20"'))}
            ${lab('주문번호', inp('ono', row.ono, 'maxlength="40"'))}
        </div>
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <label class="flex items-center gap-2 min-h-[40px]"><input type="checkbox" name="slip" class="w-4 h-4" ${row.slip ? 'checked' : ''}>반품서 동봉</label>
            <label class="flex items-center gap-2 min-h-[40px]"><input type="checkbox" name="kd" class="w-4 h-4" ${row.kd ? 'checked' : ''}>까대기불량</label>
            <label class="flex items-center gap-2 min-h-[40px]"><input type="checkbox" name="feeOn" class="w-4 h-4" ${row.fee == null ? '' : 'checked'}>동봉(교환반품비)</label>
            <input name="fee" type="text" inputmode="numeric" maxlength="12" autocomplete="off" aria-label="동봉 금액" placeholder="금액(모르면 비움)" value="${row.fee ? esc(row.fee) : ''}" class="${F}" style="width:10rem">
        </div>
        <div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr class="text-left text-xs text-gray-500"><th>상품코드</th><th>상품명</th><th>옵션</th><th>수량</th><th></th></tr></thead><tbody id="re-items">${lines()}</tbody></table></div>
        ${lock ? '' : `<div class="flex gap-2"><input id="re-code" type="text" autocomplete="off" placeholder="상품코드·바코드" aria-label="더할 상품코드" class="${F}" style="max-width:14rem"><button type="button" id="re-add" class="${B} bg-white border-gray-300 text-gray-700">상품 추가</button></div>`}`;
    const wire = (form, say) => {
        const q = (s) => form.querySelector(s), paint = () => { q('#re-items').innerHTML = lines(); };
        const feeSync = () => { form.elements.fee.disabled = !form.elements.feeOn.checked; };
        form.elements.feeOn.addEventListener('change', feeSync); feeSync();
        if (lock) return;
        q('#re-items').addEventListener('click', (e) => {
            const b = e.target.closest('[data-re-del]');
            if (b) { items = read(form).filter((_, i) => i !== Number(b.dataset.reDel)); paint(); }
        });
        let adding = false;
        const add = async () => {
            const el = q('#re-code'), t = el.value.trim();
            if (!t || adding) return;
            adding = true; q('#re-add').disabled = true; say('');
            const it = await findItem(db, t);
            adding = false;
            if (!form.isConnected) return;
            q('#re-add').disabled = false;
            if (!it) { say('상품코드 모양이 아닙니다.'); return; }
            const now = read(form), same = now.find(x => x.c === it.c);
            if (same) { say(`${it.c} 은 이미 있습니다. 수량을 고쳐 주세요.`); return; }
            const r = addItem([], { ...it, s: 'manual' });
            if (!r.ok) { say(r.why); return; }
            items = [...now, r.items[0]];
            paint();
            el.value = '';
            if (!it.n) { say('상품명을 찾지 못했습니다. 직접 적어 주세요.'); form.elements[`n${items.length - 1}`].focus(); } else el.focus();
        };
        q('#re-add').addEventListener('click', add);
        q('#re-code').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); } });
    };
    return shell({
        title: '교환반품 입고 기록 고치기', sub: `${row.date} · ${row.box} 박스`,
        note: lock ? '12월 21~22일에 정상·불량을 같이 적은 건이라 날짜·박스·송장번호·상품은 고칠 수 없습니다.' : '',
        body, wire,
        save: async (f) => {
            const e = f.elements;
            if (f.querySelector('#re-code') && f.querySelector('#re-code').value.trim()) return { err: '적어 둔 상품코드가 있습니다. [상품 추가]를 누르거나 칸을 비워 주세요.' };
            const plan = parcelEdit(row, { date: e.date.value, box: e.box.value, wb: wbOff ? row.wb : e.wb.value, owb: e.owb ? e.owb.value : '', sender: e.sender.value, items: read(f),
                slip: e.slip.checked, kd: e.kd.checked, feeOn: e.feeOn.checked, fee: e.fee.value, ono: e.ono.value }, kstDate());
            if (plan.err || plan.same) return plan;
            // 택배사 목록은 빈칸만 채운다 — 앞 번호로 채워진 값이 남으면 나중에도 고쳐지지 않는다
            if (plan.newId && !row.old && (row.orig || row.sender) && !('owb' in plan.set) && !('sender' in plan.set)) {
                const yes = await showConfirm('송장번호를 바꿨는데 원운송장번호와 보내는분은 전 번호 때 그대로입니다. 이대로 저장할까요?', { title: '송장번호 바꾸기', okText: '이대로 저장' });
                if (!yes || !f.isConnected) return { err: '저장하지 않았습니다. 원운송장번호와 보내는분을 확인해 주세요(모르면 비우기).' };
            }
            return { row: await saveParcelEdit(db, row, plan, who), oldId: row.id };
        },
    });
}

let reasonsP = null;
const readReasons = (db) => (reasonsP = reasonsP || withTimeout(getDoc(doc(db, 'ReturnDefectSettings', 'main')), 10000, '사유 목록')
    .then(s => settingsOf(s.exists() ? s.data() : null).reasons).catch(e => { reasonsP = null; throw e; }));

/** 불량 줄 고치기 → { row(고친 줄), oldId } | { same } | null(취소). 사유 목록을 못 읽으면 던진다 */
export async function openDefectEdit({ db, row, who, alive }) {
    const all = await readReasons(db);
    if (!alive()) return null;
    const list = all.filter(r => r.on || r.id === row.reasonId).map(r => [r.id, r.label]);
    if (!list.some(([id]) => id === row.reasonId)) list.unshift([row.reasonId, row.reasonLabel || row.reasonId]);
    const label = (id) => (id === row.reasonId ? row.reasonLabel : (list.find(x => x[0] === id) || [])[1]);   // 사유를 안 바꿨으면 적힌 이름 그대로
    const body = `<div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
            ${lab('날짜', dateInp(row.date))}${lab('박스번호(없으면 비움)', inp('box', row.box, 'maxlength="20"'))}${lab('수량', inp('qty', row.qty, 'inputmode="numeric" maxlength="4"'))}
            ${lab('분류', sel('cls', CLS.map(c => [c.id, c.label]), row.cls))}${lab('사유', sel('reasonId', list, row.reasonId))}
            ${lab('수선', sel('repair', [...(row.repair ? [] : [['', '미기록']]), ...REPAIR.map(r => [r.id, r.label])], row.repair))}
            ${lab('메모', inp('memo', row.memo, 'maxlength="60"'), 'col-span-2 sm:col-span-3')}
            ${lab('상품코드', `<span class="flex gap-1">${inp('code', row.code, 'maxlength="40"')}<button type="button" id="re-find" class="${B} bg-white border-gray-300 text-gray-700 whitespace-nowrap">이름 찾기</button></span>`, 'col-span-2 sm:col-span-1')}
            ${lab('상품명', inp('name', row.name, 'maxlength="200"'))}${lab('옵션', inp('option', row.option, 'maxlength="200"'))}
        </div>`;
    const wire = (form, say) => {
        const e = form.elements, btn = form.querySelector('#re-find');
        const find = async () => {   // 코드를 바꾸면 앞 상품의 이름이 남지 않게 새로 찾는다
            const t = e.code.value.trim();
            if (!t || btn.disabled) return;
            btn.disabled = true; say('');
            const it = await findItem(db, t);
            if (!form.isConnected) return;
            btn.disabled = false;
            if (e.code.value.trim() !== t) { find(); return; }
            if (!it) { say('상품코드 모양이 아닙니다.'); return; }
            e.code.value = it.c; e.name.value = it.n; e.option.value = it.o;
            if (!it.n) { say('상품명을 찾지 못했습니다. 직접 적어 주세요.'); e.name.focus(); }
        };
        btn.addEventListener('click', find);
        e.code.addEventListener('change', find);
        e.code.addEventListener('keydown', (k) => { if (k.key === 'Enter' && !k.isComposing) { k.preventDefault(); find(); } });
    };
    return shell({
        title: '교환반품 기록 고치기', sub: `${row.date} · ${row.code}`, body, wire,
        save: async (f) => {
            const e = f.elements;
            if (f.querySelector('#re-find').disabled) return { err: '상품명을 찾는 중입니다. 잠시 뒤 다시 눌러 주세요.' };
            const plan = defectEdit(row, { date: e.date.value, code: e.code.value, box: e.box.value, cls: e.cls.value, reasonId: e.reasonId.value, reasonLabel: label(e.reasonId.value),
                memo: e.memo.value, repair: e.repair.value, name: e.name.value, option: e.option.value, qty: e.qty.value }, kstDate());
            if (plan.err || plan.same) return plan;
            const done = (r) => ({ row: r, oldId: row.id });
            for (let was = null; ;) {
                try { return done(await saveDefectEdit(db, row, plan, who, was)); } catch (x) {
                    if (!x || x.code !== 'merge') throw x;
                    was = x.was;   // 묻는 사이 그 줄이 또 바뀌면 새 값으로 다시 묻는다
                    const mine = row.repair === 'ok' ? fixOf(row.fix) : 'todo';
                    const fix = plan.data.repair === 'ok' && was.fix !== mine ? ` 수선 진행이 서로 달라(${fixLabelOf(mine)} · ${fixLabelOf(was.fix)}) '${fixLabelOf(lessFix(mine, was.fix))}'로 맞춥니다.` : '';
                    const yes = await showConfirm(`같은 날짜·상품·박스·사유의 기록이 이미 ${was.qty}개 있습니다. 합치면 ${was.qty + plan.qty}개가 됩니다.${fix}`, { title: '한 줄로 합칠까요?', okText: '합치기' });
                    if (!yes || !f.isConnected || !alive()) return { err: '저장하지 않았습니다.' };
                }
            }
        },
    });
}
