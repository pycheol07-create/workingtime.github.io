// === js/lib/approval-logic.js ===
// 기안서(approval.html, 2026-11-05) 순수 함수 — 양식 정리·검사, 상태 전이표, 저장할 칸 만들기, 인쇄 축소 단계.
// 설계: architect 확정안(2026-11-05) 2·3·7절. DOM·Firebase 의존 없음(테스트: tests/approval-logic.test.js).
//
// 저장 위치(최상위 컬렉션 — artifacts 밑은 전원 읽기라 금지)
//   ApprovalForms/{formId}  양식(관리자만 씀). 코드 기본값 DEFAULT_FORMS 와 id 로 합친다(저장본 우선).
//   ApprovalDocs/{autoId}   기안서. 본인 + 관리자만 읽는다(firestore.rules).
// ⚠️ build* 가 돌려주는 칸 = firestore.rules ApprovalDocs 의 hasOnly 목록(AUTHOR_KEYS·ADMIN_KEYS·CREATE_KEYS)과 같아야 한다.
//    한쪽만 바꾸면 저장이 규칙에 막힌다. history 는 배열이라 serverTimestamp 를 못 넣는다 → at 은 브라우저 시각(참고용).
//    공식 시각은 submittedAt·authorStamp.at·decision.at(서버 시각, 규칙이 request.time 과 같은지 본다).
// 2026-11-05 추가: 결재자 지정(approverName·approverEmail — 관리자 또는 직책 파트장·부팀장·팀장, 본인 제외), 대신 결재(관리자, decision.proxy),
//   첨부(칸 종류 'file' — Storage approvals/{문서id}/…, 문서에는 attachments 메타만: key·name·size·path·type, 문서당 5개·10MB).
// 2026-11-05 결재선(여러 명 순서대로): approvers [{name, email}] 1~3명 + approverEmails(쿼리용) + step(지금 차례, 0부터)
//   + stamps(단계별 도장 — 맵 {'0': {name, at, proxy, comment}, '1': …}. Firestore 는 배열 안에 serverTimestamp 를 못 넣어 맵으로 둔다).
//   차례인 결재자 또는 관리자(대결)만 그 단계를 승인·반려. 마지막 단계 승인 → approved, 어느 단계든 반려 → rejected.
//   재제출하면 step 0·stamps 비움(이력엔 남음). 회수는 아무도 승인 안 했을 때만.
//   옛 문서(approverName·approverEmail 한 명, approverStamp)는 approversOf·stampsOf 로 1명 결재선처럼 읽는다.
//   옛 문서의 결재는 옛 모양(approverStamp)으로 쓰고, 작성자가 고치거나 다시 내면 새 모양(approvers…)으로 바뀐다.
// 2026-11-09 참조자: ccs [{name, email}] 0~5명 + ccEmails(쿼리용). 후보는 재직 관리자(2026-12-08~ 관리자·파트장 이상, 작성자·결재자 제외), 제출 뒤 읽기·인쇄만.
//   임시저장·반려 재작성 때만 바꾼다. 2026-12-08 부터 참조자는 관리자가 아닐 수 있어 읽기 규칙(제출 뒤)·actionsFor(print·wehago)가 참조 여부를 본다.
// 2026-11-12 제출 후 수정: 결재 대기(submitted) 문서를 작성자가 회수 없이 고친다(buildEditSubmit — 이력 act 'edit').
//   승인한 사람이 있어도 되고, 그때는 도장을 지우고 1차부터 다시(step 0·stamps 비움, 기안 도장·submittedAt 새로). 첨부는 못 바꾼다(규칙·Storage).
//   결재 의견(decision)은 기록이라 남긴다. 회수는 지금처럼 아무도 승인 안 했을 때만.
// 2026-11-12 기본 결재선: ApprovalSettings/defaults.line(명단 이름 1~3명, 관리자가 양식 관리에서 정함) → autoLine 이
//   결재자 후보로 바꾸고, 기안하는 날 날짜 근태가 있는 사람은 참조로 옮긴다(참조 후보 = 결재자 후보와 같음, 2026-12-08). 결재선이 비게 되면 옮기지 않고 안내만.

import { positionOf } from './member-title.js?v=9a5f2a824905-0bafbd16';

export const FIELD_TYPES = ['text', 'textarea', 'date', 'time', 'select', 'file'];
export const BOX_ROLES = ['author', 'approver', 'blank'];
export const PREFILLS = ['day', 'tardyTime', 'tardyKind'];   // 근태사유서: 발생일 → 그날 지각 기록(읽기만)을 빈 칸에
export const KEY_RE = /^[a-z0-9_]{1,20}$/;
export const MAX_FIELDS = 20;
export const MAX_BOXES = 3;
export const MAX_OPTIONS = 20;
export const HISTORY_MAX = 30;
export const COMMENT_MAX = 500;
const DEFAULT_MAX = { text: 200, textarea: 2000, date: 10, time: 5, select: 40, file: 5 };   // file 은 글자 수가 아니라 파일 개수

export const STATUS = { draft: '임시저장', submitted: '결재 대기', approved: '승인', rejected: '반려' };
export const STATUS_ORDER = ['submitted', 'draft', 'rejected', 'approved'];

// 규칙(firestore.rules ApprovalDocs)과 같은 목록
export const CREATE_KEYS = ['v', 'formId', 'form', 'authorEmail', 'authorName', 'status', 'values', 'createdAt', 'updatedAt',
    'submittedAt', 'authorStamp', 'decision', 'history', 'approvers', 'approverEmails', 'step', 'stamps', 'attachments'];
// 참조 칸 — 선택 칸(규칙 apCreateOk 의 hasOnly 에만 있고 hasAll 에는 없음). 참조자가 없고 문서에도 칸이 없으면 쓰지 않는다(옛 규칙에서도 저장되게)
export const CC_KEYS = ['ccs', 'ccEmails'];
export const AUTHOR_KEYS = ['values', 'status', 'updatedAt', 'submittedAt', 'authorStamp', 'history', 'approvers', 'approverEmails', 'step', 'stamps', 'attachments', 'ccs', 'ccEmails'];
export const ADMIN_KEYS = ['status', 'decision', 'step', 'stamps', 'updatedAt', 'history'];   // 차례 결재자·관리자(대결) 같음
export const ADMIN_KEYS_OLD = ['status', 'decision', 'approverStamp', 'updatedAt', 'history'];   // 옛 문서(approvers 없음) 결재

// 결재자 후보 직책(js/lib/member-title.js POSITIONS 중) — 규칙 apCandOk 와 같은 목록
export const APPROVER_POSITIONS = ['파트장', '부팀장', '팀장'];
export const APPROVERS_MAX = 3;   // 결재선 최대 인원 — 규칙 apApproversOk 와 같다
export const CC_MAX = 5;          // 참조자 최대 인원 — 규칙 apCcLine 과 같다

// 첨부 — storage.rules approvals/ 와 같은 값. 확장자로 contentType 을 정한다(브라우저 값은 믿지 않음)
export const ATTACH_MAX = 5;
export const ATTACH_AFTER_TOTAL = 10;   // 승인 후 증빙까지 합친 문서 전체 첨부 수 — 규칙 apAddAfterOk 와 같은 값
export const ATTACH_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACH_TYPES = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    pdf: 'application/pdf',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    hwp: 'application/x-hwp', hwpx: 'application/hwp+zip'
};
export const ATTACH_ACCEPT = Object.keys(ATTACH_TYPES).map(e => '.' + e).join(',');

const BOXES_DEFAULT = [{ label: '기안', role: 'author' }, { label: '결재', role: 'approver' }];
const fd = (key, label, type, extra = {}) => ({ key, label, type, required: false, ...extra });

export const DEFAULT_FORMS = [
    {
        id: 'attendance', v: 1, title: '근태사유서', order: 1, active: true, intro: '',
        pledge: '위와 같은 사유로 근태 사유서를 제출합니다.',
        fields: [
            fd('day', '발생일', 'date', { required: true, prefill: 'day' }),
            fd('kind', '구분', 'select', { required: true, options: ['지각', '조퇴', '외출', '결근', '기타'], prefill: 'tardyKind' }),
            fd('time', '발생 시각', 'time', { prefill: 'tardyTime' }),
            fd('reason', '사유', 'textarea', { required: true }),
            fd('prevent', '재발 방지', 'textarea'),
            fd('proof', '증빙', 'file')   // 2026-11-05 파일 첨부로(사진·PDF 등)
        ],
        boxes: BOXES_DEFAULT
    },
    {
        id: 'reason', v: 1, title: '사유서', order: 2, active: true, intro: '',
        pledge: '위와 같이 사유서를 제출합니다.',
        fields: [
            fd('title', '제목', 'text', { required: true }),
            fd('day', '발생일', 'date'),
            fd('time', '시각', 'time'),
            fd('task', '관련 업무', 'text'),
            fd('detail', '경위', 'textarea', { required: true }),
            fd('reason', '사유', 'textarea', { required: true }),
            fd('action', '조치 및 대책', 'textarea')
        ],
        boxes: BOXES_DEFAULT
    },
    {
        id: 'discipline', v: 1, title: '시말서', order: 3, active: true, intro: '',
        pledge: '깊이 반성하며 재발하지 않을 것을 서약하고 이 시말서를 제출합니다.',
        fields: [
            fd('day', '발생일', 'date'),
            fd('time', '시각', 'time'),
            fd('task', '관련 업무', 'text'),
            fd('detail', '사건 경위', 'textarea', { required: true }),
            fd('cause', '원인', 'textarea'),
            fd('result', '결과 및 영향', 'textarea'),
            fd('reflect', '반성 및 재발 방지', 'textarea', { required: true })
        ],
        boxes: BOXES_DEFAULT
    }
];

const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
export const lower = (e) => String(e || '').trim().toLowerCase();

function normField(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const key = String(raw.key || '').trim();
    if (!KEY_RE.test(key)) return null;
    const type = FIELD_TYPES.includes(raw.type) ? raw.type : 'text';
    const f = { key, label: str(raw.label, 40) || key, type, required: raw.required === true };
    if (type === 'select') {
        const seen = new Set();
        f.options = (Array.isArray(raw.options) ? raw.options : [])
            .map(o => str(o, 40)).filter(o => o && !seen.has(o) && seen.add(o)).slice(0, MAX_OPTIONS);
    }
    const cap = DEFAULT_MAX[type];
    const m = Number(raw.max);
    f.max = Number.isFinite(m) && m > 0 ? Math.min(Math.floor(m), cap) : cap;
    if (PREFILLS.includes(raw.prefill)) f.prefill = raw.prefill;
    return f;
}

/** 저장본·편집본 → 화면이 믿고 쓸 수 있는 양식. 잘못된 칸(키 모양·중복)은 버리고 개수는 자른다. */
export function normalizeForm(raw, id) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const fid = String(id || r.id || '').trim();
    const keys = new Set();
    const fields = (Array.isArray(r.fields) ? r.fields : []).map(normField)
        .filter(f => f && !keys.has(f.key) && keys.add(f.key)).slice(0, MAX_FIELDS);
    let boxes = (Array.isArray(r.boxes) ? r.boxes : []).filter(b => b && typeof b === 'object')
        .map(b => ({ label: str(b.label, 10) || '결재', role: BOX_ROLES.includes(b.role) ? b.role : 'blank' })).slice(0, MAX_BOXES);
    if (!boxes.length) boxes = BOXES_DEFAULT.map(b => ({ ...b }));
    const order = Number(r.order);
    return {
        id: fid, v: 1,
        title: str(r.title, 40) || fid,
        order: Number.isFinite(order) ? order : 99,
        active: r.active !== false,
        intro: str(r.intro, 500),
        pledge: str(r.pledge, 500),
        fields, boxes
    };
}

/** 관리자 양식 편집 검사 — 오류 문장 목록(비면 저장 가능). normalizeForm 전의 편집본을 넣는다. */
export function validateForm(form) {
    const err = [];
    const f = form || {};
    if (!KEY_RE.test(String(f.id || ''))) err.push('양식 id 는 영문 소문자·숫자·_ 1~20자입니다.');
    if (!str(f.title, 100)) err.push('제목을 입력하세요.');
    else if (String(f.title).trim().length > 40) err.push('제목은 40자까지입니다.');
    const fields = Array.isArray(f.fields) ? f.fields : [];
    if (!fields.length) err.push('입력칸이 하나 이상 있어야 합니다.');
    if (fields.length > MAX_FIELDS) err.push(`입력칸은 ${MAX_FIELDS}개까지입니다.`);
    const keys = new Set();
    fields.forEach((x, i) => {
        const n = `${i + 1}번 칸`;
        if (!x || !KEY_RE.test(String(x.key || ''))) err.push(`${n}: 키는 영문 소문자·숫자·_ 1~20자입니다.`);
        else if (keys.has(x.key)) err.push(`${n}: 키 '${x.key}' 가 겹칩니다.`);
        else keys.add(x.key);
        if (!x || !str(x.label, 100)) err.push(`${n}: 이름을 입력하세요.`);
        if (x && !FIELD_TYPES.includes(x.type)) err.push(`${n}: 칸 종류가 올바르지 않습니다.`);
        if (x && x.type === 'select' && !(Array.isArray(x.options) && x.options.some(o => str(o, 40)))) err.push(`${n}: 선택지를 하나 이상 넣으세요.`);
    });
    const boxes = Array.isArray(f.boxes) ? f.boxes : [];
    if (boxes.length < 1 || boxes.length > MAX_BOXES) err.push(`결재란은 1~${MAX_BOXES}칸입니다.`);
    if (boxes.filter(b => b && b.role === 'author').length > 1) err.push('기안자 도장 칸은 하나만 둘 수 있습니다.');
    if (boxes.filter(b => b && b.role === 'approver').length !== 1) err.push('결재자 도장 칸이 정확히 하나 있어야 합니다.');   // 규칙(apFormOk)도 같은 검사
    boxes.forEach((b, i) => { if (!b || !str(b.label, 10)) err.push(`결재란 ${i + 1}: 이름을 입력하세요.`); });
    return err;
}

/** 코드 기본 양식 + 저장본([{id, ...}] 또는 {id: data}) → id 로 합친 목록(저장본 우선), order·제목 순. 끈 양식도 포함. */
export function mergeForms(defaults, saved) {
    const map = new Map();
    (Array.isArray(defaults) ? defaults : []).forEach(d => d && d.id && map.set(d.id, d));
    const list = Array.isArray(saved) ? saved : Object.entries(saved || {}).map(([id, d]) => ({ ...(d || {}), id }));
    list.forEach(s => { if (s && KEY_RE.test(String(s.id || ''))) map.set(s.id, s); });
    return [...map.entries()].map(([id, d]) => normalizeForm(d, id))
        .sort((a, b) => (a.order - b.order) || a.title.localeCompare(b.title, 'ko'));
}

// 2026-11-12 외출 시각: 구분 칸(prefill 'tardyKind')이 '외출'이면 발생 시각 칸(prefill 'tardyTime')을 시작·종료 둘 다 받는다.
//   시작 = values[시각키], 종료 = values[시각키 + '_end']. 운영 양식은 저장본(ApprovalForms)이라 칸을 늘리지 않고 이 규칙으로 한다.
export const RANGE_KIND = '외출';
export const END_SUFFIX = '_end';
/** 양식의 (구분 칸, 시각 칸) — 둘 다 있으면 { kind, time }, 아니면 null */
export function rangeFields(form) {
    const fields = (form && form.fields) || [];
    const kind = fields.find(f => f.prefill === 'tardyKind' && f.type === 'select');
    const time = fields.find(f => f.prefill === 'tardyTime' && f.type === 'time');
    if (!(kind && time && (kind.options || []).includes(RANGE_KIND))) return null;
    // 양식에 '시각키_end' 칸이 이미 있거나, 값 칸이 한도(규칙 values ≤ 20)에 차 있으면 이 규칙을 쓰지 않는다
    if (fields.some(f => f.key === time.key + END_SUFFIX)) return null;
    if (fields.filter(f => f.type !== 'file').length >= MAX_FIELDS) return null;
    return { kind, time };
}
/** 지금 값으로 시작·종료를 받아야 하면 시각 칸, 아니면 null */
export function rangeTimeField(form, values) {
    const r = rangeFields(form);
    const v = values && typeof values === 'object' ? values : {};
    return r && String(v[r.kind.key] == null ? '' : v[r.kind.key]).trim() === RANGE_KIND ? r.time : null;
}
/** 화면·인쇄에 보일 값 — 외출이면 '시작 ~ 종료' */
export function fieldText(form, f, values) {
    const v = values && typeof values === 'object' ? values : {};
    const s = v[f.key] == null ? '' : String(v[f.key]);
    const t = rangeTimeField(form, v);
    if (!t || t.key !== f.key) return s;
    const e = v[f.key + END_SUFFIX] == null ? '' : String(v[f.key + END_SUFFIX]);
    return e ? `${s} ~ ${e}` : s;   // 종료가 없으면(이번 변경 전 옛 외출 문서) 시작만
}

/** 양식에 있는 칸만, 글자로, 길이 상한까지. 없는 칸은 ''. 외출이면 종료 시각 칸(시각키_end)도. */
export function cleanValues(form, values) {
    const v = values && typeof values === 'object' ? values : {};
    const out = {};
    ((form && form.fields) || []).forEach(f => {
        if (f.type === 'file') return;   // 파일은 attachments 에(값 칸 없음)
        const raw = v[f.key] == null ? '' : String(v[f.key]);
        out[f.key] = (f.type === 'textarea' ? raw.replace(/\r\n?/g, '\n').trim() : raw.replace(/\s+/g, ' ').trim()).slice(0, f.max || DEFAULT_MAX[f.type] || 200);
    });
    const t = rangeTimeField(form, out);
    if (t) {
        const raw = v[t.key + END_SUFFIX] == null ? '' : String(v[t.key + END_SUFFIX]);
        out[t.key + END_SUFFIX] = raw.replace(/\s+/g, ' ').trim().slice(0, t.max || DEFAULT_MAX.time);
    }
    return out;
}

/** 제출 전 입력 검사 — 오류 문장 목록. (임시저장은 검사하지 않는다) attachments = 문서 첨부(파일 칸 필수 검사용) */
export function validateValues(form, values, attachments) {
    const err = [];
    const v = values && typeof values === 'object' ? values : {};
    const att = Array.isArray(attachments) ? attachments : [];
    ((form && form.fields) || []).forEach(f => {
        if (f.type === 'file') {
            if (f.required && !att.some(a => a && a.key === f.key)) err.push(`'${f.label}' 파일을 붙이세요.`);
            return;
        }
        const s = v[f.key] == null ? '' : String(v[f.key]).trim();
        const max = f.max || DEFAULT_MAX[f.type] || 200;
        if (!s) { if (f.required) err.push(`'${f.label}' 을(를) 입력하세요.`); return; }
        if (s.length > max) err.push(`'${f.label}' 이 너무 깁니다(최대 ${max}자).`);
        if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(s)) err.push(`'${f.label}' 날짜 형식이 올바르지 않습니다.`);
        if (f.type === 'time' && !/^\d{2}:\d{2}$/.test(s)) err.push(`'${f.label}' 시각 형식이 올바르지 않습니다.`);
        if (f.type === 'select' && Array.isArray(f.options) && !f.options.includes(s)) err.push(`'${f.label}' 은(는) 목록에서 고르세요.`);
    });
    // 외출 — 시작·종료 둘 다 필수, 종료가 시작보다 늦어야(칸 자체 검사는 위에서 시작 칸만 봄)
    const t = rangeTimeField(form, v);
    if (t) {
        const s = String(v[t.key] == null ? '' : v[t.key]).trim();
        const e = String(v[t.key + END_SUFFIX] == null ? '' : v[t.key + END_SUFFIX]).trim();
        const okT = (x) => /^\d{2}:\d{2}$/.test(x);
        if (!s && !t.required) err.push(`외출은 '${t.label}' 시작 시각을 입력하세요.`);
        if (!e) err.push(`외출은 '${t.label}' 종료 시각을 입력하세요.`);
        else if (!okT(e)) err.push(`'${t.label}' 종료 시각 형식이 올바르지 않습니다.`);
        else if (okT(s) && e <= s) err.push(`'${t.label}' 종료 시각은 시작 시각보다 늦어야 합니다.`);
    }
    return err;
}

// ── 결재선 읽기(새 문서 approvers·step·stamps / 옛 문서 approverName·approverEmail·approverStamp) ──
/** 결재선 [{name, email}] — 옛 문서는 지정 결재자 한 명(없으면 빈 목록) */
export function approversOf(d) {
    if (!d) return [];
    if (Array.isArray(d.approvers)) return d.approvers.filter(a => a && a.email).map(a => ({ name: String(a.name || ''), email: lower(a.email) }));
    return d.approverEmail ? [{ name: String(d.approverName || ''), email: lower(d.approverEmail) }] : [];
}
/** 지금 차례(0부터). 옛 문서는 승인 전 0, 승인 뒤 1 */
export function stepOf(d) {
    if (!d) return 0;
    if (Number.isInteger(d.step) && d.step >= 0) return d.step;
    return d.approverStamp ? 1 : 0;
}
/** 단계별 도장 [{name, at, proxy, comment}](0차부터 순서대로) — 문서에는 맵 {'0': …, '1': …}. 옛 문서는 approverStamp(+decision.proxy) 하나 */
export function stampsOf(d) {
    if (!d) return [];
    if (Array.isArray(d.stamps)) return d.stamps.filter(Boolean);
    if (d.stamps && typeof d.stamps === 'object') {
        const out = [];
        for (let i = 0; d.stamps[String(i)]; i++) out.push(d.stamps[String(i)]);
        return out;
    }
    return d.approverStamp ? [{ ...d.approverStamp, proxy: !!(d.decision && d.decision.proxy), comment: (d.decision && d.decision.comment) || '' }] : [];
}
/** 지금 차례 결재자 {name, email} | null(결재 대기가 아니거나 결재선 없음) */
export function currentApprover(d) {
    if (!d || d.status !== 'submitted') return null;
    return approversOf(d)[stepOf(d)] || null;
}
/** 결재선에 이 사람이 있나 */
export const inLine = (d, email) => !!email && approversOf(d).some(a => a.email === lower(email));
/** 지금 이 사람 차례인가 */
export const isTurn = (d, email) => { const c = currentApprover(d); return !!c && !!email && c.email === lower(email); };
/** 참조자 [{name, email}] — 옛 문서(칸 없음)는 빈 목록 */
export function ccsOf(d) {
    if (!d || !Array.isArray(d.ccs)) return [];
    return d.ccs.filter(a => a && a.email).map(a => ({ name: String(a.name || ''), email: lower(a.email) }));
}
/** 참조자에 이 사람이 있나 */
export const inCc = (d, email) => !!email && ccsOf(d).some(a => a.email === lower(email));
/** 아무도 승인 안 했나(회수 가능 조건) */
export const noneApproved = (d) => stepOf(d) === 0 && stampsOf(d).length === 0;

/** 이 사람이 이 기안서에 할 수 있는 일 — 'edit'·'submit'·'delete'·'withdraw'·'approve'·'reject'·'print'.
 *  전이표(규칙과 같음): 작성자 draft→수정·제출·삭제(회수·반려를 거친 임시저장도 삭제 가능, 2026-11-05) / rejected→수정·재제출 /
 *  submitted→수정(회수 없이, 승인한 사람이 있으면 1차부터 다시 — 2026-11-12)·회수(아무도 승인 안 했을 때만), 차례 결재자·관리자(대결) submitted→승인·반려. approved 는 인쇄와 승인 후 증빙 추가('addAfter' — 작성자·결재선 전원·관리자), 관리자의 내용 수정('adminEdit', 2026-12-17)만.
 *  관리자는 누구 문서든 모든 상태에서 삭제('delete', 2026-11-10).
 *  결재선에 있는 사람은 제출 뒤(draft 아님) 인쇄·열람. */
export function actionsFor(d, email, isAdmin) {
    if (!d) return [];
    const mine = !!email && lower(d.authorEmail) === lower(email);
    const assigned = inLine(d, email);
    const out = [];
    // 임시저장이면 회수·반려를 거쳤어도 삭제 가능(규칙과 같음, 2026-11-05 사용자 결정)
    const ownDraft = mine && d.status === 'draft';
    if (ownDraft) out.push('edit', 'submit', 'delete');
    if (mine && d.status === 'rejected') out.push('edit', 'submit');
    if (mine && d.status === 'submitted') out.push('edit');   // 제출 후 수정(2026-11-12, 규칙 apAuthorUpdateOk 'edit' 분기)
    if (mine && d.status === 'submitted' && noneApproved(d)) out.push('withdraw');
    // 관리자 대결은 남의 기안서만(2026-11-12 보안 점검 — 자기 기안서를 스스로 승인하지 못하게, 규칙 apDecideStepOk·apDecideOldOk 와 같음)
    if (d.status === 'submitted' && currentApprover(d) && ((isAdmin && !mine) || isTurn(d, email))) out.push('approve', 'reject');
    else if (d.status === 'submitted' && !approversOf(d).length && isAdmin && !mine) out.push('approve', 'reject');   // 결재자 지정이 없던 첫 판 문서 — 관리자만
    if (d.status === 'approved' && (mine || isAdmin || assigned)) out.push('addAfter');
    if (d.status === 'approved' && isAdmin) out.push('adminEdit');   // 승인 후 내용 수정(2026-12-17, 규칙 apAdminEditOk) — 본인 기안서도(사용자 결정)
    // 결재 대기 중 결재자·참조 추가(2026-12-08) — 관리자·결재선 전원(차례 무관). 새 문서(approvers 칸)만. 규칙 apAddLineOk·apAddCcOk 와 같음
    if (d.status === 'submitted' && Array.isArray(d.approvers) && (isAdmin || assigned)) {
        if (approversOf(d).length < APPROVERS_MAX) out.push('addLine');
        if (ccsOf(d).length < CC_MAX) out.push('addCc');
    }
    // 위하고 기안 완료 체크(2026-12-08) — 승인 문서, 관리자·결재선·참조자. 규칙 apWehagoOk 와 같음
    if (d.status === 'approved' && (isAdmin || assigned || inCc(d, email))) out.push('wehago');
    // 관리자는 누구 문서든 상태와 상관없이 삭제(규칙과 같음, 2026-11-10 사용자 결정 — 이력·의견·첨부도 같이 사라짐)
    if (isAdmin && !ownDraft) out.push('delete');
    if (mine || isAdmin || ((assigned || inCc(d, email)) && d.status !== 'draft')) out.push('print');   // 참조자 인쇄(2026-12-08 — 참조가 관리자 밖으로)
    return out;
}

/** '결재할 문서' 탭에 넣을 문서 — 결재선에 있거나, 관리자면 남의 문서(임시저장 빼고).
 *  관리자 본인 기안서는 결재선에 없으면 넣지 않는다(스스로 승인할 수 없다 — actionsFor 와 같은 판단, 2026-11-12) */
export function inTodoList(d, email, isAdmin) {
    if (!d || d.status === 'draft') return false;
    const mine = !!email && lower(d.authorEmail) === lower(email);
    return inLine(d, email) || (!!isAdmin && !mine);
}

/** 결재 대기 건수에 셀 문서 — 지금 내가 승인할 수 있는 것만(actionsFor 의 approve) */
export function waitingForMe(d, email, isAdmin) {
    return !!d && d.status === 'submitted' && actionsFor(d, email, isAdmin).includes('approve');
}

/** 작성자 버튼(edit·withdraw·delete)이 안 되는 까닭 — 툴팁용 문장. 되면 ''. */
export function whyNot(d, email, isAdmin, act) {
    if (!d) return '';
    if (actionsFor(d, email, isAdmin).includes(act)) return '';
    const mine = !!email && lower(d.authorEmail) === lower(email);
    if (!mine) return '본인이 쓴 기안서만 고치거나 지울 수 있습니다.';
    const st = d.status;
    if (act === 'edit') return '승인된 기안서는 관리자만 고칠 수 있습니다.';
    if (act === 'withdraw') return st === 'draft' ? '아직 제출하지 않은 기안서입니다.'
        : st === 'rejected' ? '반려된 기안서는 회수 없이 바로 [수정] 할 수 있습니다.'
        : st === 'submitted' ? '이미 승인한 결재자가 있어 회수할 수 없습니다 — [수정] 하면 도장이 지워지고 1차부터 다시 결재합니다.' : '승인된 기안서는 회수할 수 없습니다.';
    if (act === 'delete' && st === 'submitted' && !noneApproved(d)) return '결재가 진행 중인 기안서는 지울 수 없습니다.';
    if (act === 'delete') return st === 'submitted' ? '결재 대기 중인 기안서는 지울 수 없습니다 — [회수] 하면 임시저장이 되어 지울 수 있습니다.'
        : st === 'approved' ? '승인된 기안서는 지울 수 없습니다.'
        : '반려된 기안서는 [수정] 해서 임시저장한 뒤 지울 수 있습니다.';
    return '';
}

/** 이력에 한 줄 더한다. HISTORY_MAX 를 넘으면 오류(규칙도 막는다). */
export function nextHistory(list, entry) {
    const h = Array.isArray(list) ? list.slice() : [];
    if (h.length >= HISTORY_MAX) throw new Error('처리 이력이 너무 많아 더 진행할 수 없습니다. 새로 작성하세요.');
    h.push(entry);
    return h;
}

const ME = (me) => ({ email: lower(me && me.email), name: str(me && me.name, 40) });
const needName = (m) => { if (!m.name) throw new Error('직원 명단에 이 계정 이름이 없어 도장을 찍을 수 없습니다. 관리자에게 문의하세요.'); };

// 결재선 정리 — [{name, email}] 만, 이름 40자·이메일 소문자, 빈 줄 버림(순서 유지)
export const cleanApprovers = (list) => (Array.isArray(list) ? list : [])
    .map(a => ({ name: str(a && a.name, 40), email: lower(a && a.email) }))
    .filter(a => a.name && a.email);
/** 결재선 검사 — 오류 문장 목록(비면 제출 가능). 1~3명, 본인 아님, 같은 사람 두 번 안 됨. 후보 조건은 화면(approverCandidates)·규칙이 본다. */
export function checkApprovers(list, selfEmail) {
    const ap = cleanApprovers(list);
    const err = [];
    if (!ap.length) err.push('결재자를 고르세요.');
    if (ap.length > APPROVERS_MAX) err.push(`결재자는 ${APPROVERS_MAX}명까지입니다.`);
    if (ap.some(a => a.email === lower(selfEmail))) err.push('본인을 결재자로 지정할 수 없습니다.');
    if (new Set(ap.map(a => a.email)).size !== ap.length) err.push('같은 결재자를 두 번 넣을 수 없습니다.');
    return err;
}
const needApprovers = (ap, m) => { const e = checkApprovers(ap, m.email); if (e.length) throw new Error(e[0]); };
// 참조자 정리 — 결재선과 같은 모양
export const cleanCcs = (list) => cleanApprovers(list);
export const CC_PLAIN_BUDGET = 6;   // 결재선 인원 + 관리자 아닌 참조자 수 상한(규칙 식 한도, checkCcs)
/** 참조자 검사 — 오류 문장 목록(비어도 된다, 선택 사항). 5명까지, 본인·결재자 아님, 같은 사람 두 번 안 됨. cfg 를 주면 지금 후보(재직 관리자·파트장 이상)인지도 본다. */
export function checkCcs(list, selfEmail, approvers = [], cfg = null) {
    const cc = cleanCcs(list);
    const self = lower(selfEmail);
    const line = new Set(cleanApprovers(approvers).map(a => a.email));
    const err = [];
    if (cc.length > CC_MAX) err.push(`참조자는 ${CC_MAX}명까지입니다.`);
    if (cc.some(a => a.email === self)) err.push('본인을 참조자로 지정할 수 없습니다.');
    if (new Set(cc.map(a => a.email)).size !== cc.length) err.push('같은 참조자를 두 번 넣을 수 없습니다.');
    if (cc.some(a => line.has(a.email))) err.push('결재자는 참조자로 함께 지정할 수 없습니다.');
    if (cfg) {
        const ok = new Set(ccCandidates(cfg, '', self).map(c => c.email));
        if (cc.some(a => a.email !== self && !ok.has(a.email))) err.push('재직 중인 관리자·파트장 이상만 참조자로 지정할 수 있습니다.');
        // 규칙 식 한도(1000) — 관리자가 아닌 참조자는 사람마다 직책까지 봐서 비싸다. 결재선 + 관리자 아닌 참조 ≤ 6 (2026-12-08 측정: 결재선 3 + 직책 4 + 관리자 1 거부 — 규칙테스트.js 경계 조합)
        const roles = cfg.memberRoles || {};
        const plain = cc.filter(a => roles[a.email] !== 'admin').length;
        if (plain && line.size + plain > CC_PLAIN_BUDGET) err.push(`결재자가 ${line.size}명이면 관리자가 아닌 참조자는 ${Math.max(0, CC_PLAIN_BUDGET - line.size)}명까지입니다.`);
    }
    return err;
}
const needCcs = (cc, ap, m) => { const e = checkCcs(cc, m.email, ap); if (e.length) throw new Error(e[0]); };
const tooManyCcs = (cc) => { if (cc.length > CC_MAX) throw new Error(`참조자는 ${CC_MAX}명까지입니다.`); };
// 문서에 쓰는 참조 칸(규칙 apCcLine — ccEmails 는 ccs 의 email 을 같은 순서로)
const CC_LINE = (cc) => ({ ccs: cc, ccEmails: cc.map(a => a.email) });
// 쓸 참조 칸 — 0명이고 문서에 칸도 없으면 안 쓴다. 칸이 있던 문서가 0명이 되면 빈 배열로 지운다
const ccPatch = (cc, d) => (cc.length || (d && d.ccs !== undefined) ? CC_LINE(cc) : {});
// 문서에 쓰는 결재선 칸(규칙 apApproversOk — approverEmails 는 approvers 의 email 을 같은 순서로)
const LINE = (ap) => ({ approvers: ap, approverEmails: ap.map(a => a.email), step: 0, stamps: {} });
const stampMap = (list) => Object.fromEntries(list.map((x, i) => [String(i), x]));

/** 새 문서 전체. submit=true 면 바로 제출(기안 도장·결재자 필수). ts = serverTimestamp(), at = 브라우저 시각(이력용). approvers = [{name, email}] 순서대로, ccs = 참조자(선택) */
export function buildCreate(form, me, values, { submit = false, ts, at, approvers, ccs } = {}) {
    const m = ME(me);
    needName(m);
    const ap = cleanApprovers(approvers);
    const cc = cleanCcs(ccs);
    if (submit) { needApprovers(ap, m); needCcs(cc, ap, m); }
    else {
        if (ap.length > APPROVERS_MAX) throw new Error(`결재자는 ${APPROVERS_MAX}명까지입니다.`);
        tooManyCcs(cc);
    }
    const f = normalizeForm(form, form && form.id);
    return {
        ...LINE(ap), ...ccPatch(cc), attachments: [],
        v: 1, formId: f.id, form: f, authorEmail: m.email, authorName: m.name,
        status: submit ? 'submitted' : 'draft',
        values: cleanValues(f, values),
        createdAt: ts, updatedAt: ts,
        submittedAt: submit ? ts : null,
        authorStamp: submit ? { name: m.name, at: ts } : null,
        decision: null,
        history: submit ? [{ act: 'submit', at, by: m.email }] : []
    };
}

/** 임시저장(draft·rejected → draft). 반려 건을 임시저장하면 '임시저장' 으로 돌아간다(반려 의견 decision 은 남는다, 단계 도장은 비운다). 이력은 늘리지 않는다.
 *  approvers·ccs 를 안 넘기면 지금 값 그대로(옛 문서는 새 모양으로 옮겨 쓴다). */
export function buildSave(d, values, { ts, approvers, ccs } = {}) {
    if (!d || !['draft', 'rejected'].includes(d.status)) throw new Error('지금 상태에서는 고칠 수 없습니다.');
    const ap = cleanApprovers(approvers === undefined ? approversOf(d) : approvers);
    if (ap.length > APPROVERS_MAX) throw new Error(`결재자는 ${APPROVERS_MAX}명까지입니다.`);
    const cc = cleanCcs(ccs === undefined ? ccsOf(d) : ccs);
    tooManyCcs(cc);
    return { values: cleanValues(d.form, values), status: 'draft', updatedAt: ts, submittedAt: null, authorStamp: null, ...LINE(ap), ...ccPatch(cc, d) };
}

/** 제출·재제출(draft·rejected → submitted). 예전에 결재(반려)를 받은 문서면 'resubmit'. 결재는 1차부터 다시(step 0, 도장 비움). */
export function buildSubmit(d, me, values, { ts, at, approvers, ccs } = {}) {
    if (!d || !['draft', 'rejected'].includes(d.status)) throw new Error('지금 상태에서는 제출할 수 없습니다.');
    const m = ME(me);
    needName(m);
    const ap = cleanApprovers(approvers === undefined ? approversOf(d) : approvers);
    needApprovers(ap, m);
    const cc = cleanCcs(ccs === undefined ? ccsOf(d) : ccs);
    needCcs(cc, ap, m);
    const act = (d.status === 'rejected' || d.decision) ? 'resubmit' : 'submit';
    return {
        ...LINE(ap), ...ccPatch(cc, d),
        values: cleanValues(d.form, values), status: 'submitted', updatedAt: ts, submittedAt: ts,
        authorStamp: { name: m.name, at: ts },
        history: nextHistory(d.history, { act, at, by: m.email })
    };
}

/** 제출 후 수정(submitted → submitted, 2026-11-12). 회수 없이 내용·결재선·참조를 고쳐 다시 낸다.
 *  승인한 사람이 있어도 되고 도장은 지운다(1차부터 다시 — 승인하지 않은 내용에 도장이 남지 않게). 첨부·결재 의견(decision)은 그대로.
 *  규칙 apAuthorUpdateOk 의 'edit' 분기와 같은 칸. */
export function buildEditSubmit(d, me, values, { ts, at, approvers, ccs } = {}) {
    if (!d || d.status !== 'submitted') throw new Error('결재 대기 중인 기안서만 이렇게 고칠 수 있습니다.');
    const m = ME(me);
    needName(m);
    if (lower(d.authorEmail) !== m.email) throw new Error('본인이 쓴 기안서만 고칠 수 있습니다.');
    const ap = cleanApprovers(approvers === undefined ? approversOf(d) : approvers);
    needApprovers(ap, m);
    const cc = cleanCcs(ccs === undefined ? ccsOf(d) : ccs);
    needCcs(cc, ap, m);
    return {
        ...LINE(ap), ...ccPatch(cc, d),
        values: cleanValues(d.form, values), status: 'submitted', updatedAt: ts, submittedAt: ts,
        authorStamp: { name: m.name, at: ts },
        history: nextHistory(d.history, { act: 'edit', at, by: m.email })
    };
}
/** 수정 제출하면 지워지는 도장 수(확인창 문구용) */
export const stampsToClear = (d) => (d && d.status === 'submitted' ? stampsOf(d).length : 0);
const ADD_ACTS = ['addline', 'addcc'];   // 결재 대기 중 결재자·참조 추가(2026-12-08) — 결재 흐름의 '처리'로 치지 않는다
/** 결재자·참조 추가를 건너뛴 마지막 처리 act('' = 없음) */
const lastMainAct = (d) => {
    const h = d && Array.isArray(d.history) ? d.history : [];
    for (let i = h.length - 1; i >= 0; i--) { const a = (h[i] || {}).act; if (!ADD_ACTS.includes(a)) return a || ''; }
    return '';
};
/** 마지막 처리가 '수정 제출'인가(보기 화면의 '수정 전 결재 의견' 제목) — 그 뒤 결재자·참조 추가는 건너뛴다 */
export const lastActIsEdit = (d) => lastMainAct(d) === 'edit';

/** 회수(submitted → draft). 아무도 승인 안 했을 때만. 내용·결재선은 그대로, 기안 도장은 지운다. */
export function buildWithdraw(d, me, { ts, at } = {}) {
    if (!d || d.status !== 'submitted') throw new Error('결재 대기 중인 문서만 회수할 수 있습니다.');
    if (!noneApproved(d)) throw new Error('이미 승인한 결재자가 있어 회수할 수 없습니다.');
    const m = ME(me);
    return { status: 'draft', updatedAt: ts, submittedAt: null, authorStamp: null, history: nextHistory(d.history, { act: 'withdraw', at, by: m.email }) };
}

/** 승인·반려. 반려는 의견 1~500자 필수, 승인 의견은 선택.
 *  새 문서: 지금 단계(step)에 도장 하나 더하고 step+1 — 마지막 단계면 approved, 아니면 submitted 그대로(다음 결재자 차례). 반려는 어느 단계든 rejected.
 *    proxy = 지금 차례 결재자가 아닌 사람(관리자)이 결재 — 인쇄에 '대결'. 도장은 실제 결재한 사람 이름.
 *  옛 문서(approvers 칸 없음): 예전 모양(approverStamp, 지정 결재자가 있는데 내가 아니면 proxy). → { patch, final, next }
 *    final = 결재가 끝남(approved·rejected), next = 다음 차례 결재자 {name, email} | null */
export function buildDecisionStep(d, me, act, comment, { ts, at, seenAt } = {}) {
    if (!d || d.status !== 'submitted') throw new Error('결재 대기 중인 문서가 아닙니다.');
    if (act !== 'approve' && act !== 'reject') throw new Error('알 수 없는 결재 동작');
    const m = ME(me);
    needName(m);
    const c = String(comment == null ? '' : comment).replace(/\r\n?/g, '\n').trim();
    if (act === 'reject' && !c) throw new Error('반려 의견을 입력하세요.');
    if (c.length > COMMENT_MAX) throw new Error(`의견은 ${COMMENT_MAX}자까지입니다.`);
    const history = nextHistory(d.history, { act, at, by: m.email });
    // seenAt = 결재자가 본 문서의 updatedAt(2026-11-12) — 규칙 apDecisionOk 가 지금 문서 updatedAt 과 같은지 본다. 안 넘기면 칸을 두지 않는다(그러면 규칙이 막는다)
    const seen = seenAt === undefined ? {} : { seenAt };
    if (!Array.isArray(d.approvers)) {   // 옛 문서
        return { final: true, next: null, patch: {
            status: act === 'approve' ? 'approved' : 'rejected',
            decision: { by: m.email, byName: m.name, at: ts, comment: c, proxy: !!d.approverEmail && lower(d.approverEmail) !== m.email, ...seen },
            approverStamp: act === 'approve' ? { name: m.name, at: ts } : null,
            updatedAt: ts, history
        } };
    }
    const line = approversOf(d);
    const step = stepOf(d);
    const cur = line[step];
    if (!cur) throw new Error('결재선이 비었거나 이미 끝났습니다.');
    if (stampsOf(d).length !== step) throw new Error('결재 기록이 맞지 않습니다. 새로고침해 보세요.');
    const proxy = cur.email !== m.email;
    const decision = { by: m.email, byName: m.name, at: ts, comment: c, proxy, ...seen };
    if (act === 'reject') return { final: true, next: null, patch: { status: 'rejected', decision, updatedAt: ts, history } };
    const last = step + 1 >= line.length;
    return { final: last, next: last ? null : line[step + 1], patch: {
        status: last ? 'approved' : 'submitted',
        step: step + 1,
        stamps: stampMap([...stampsOf(d), { name: m.name, at: ts, proxy, comment: c }]),   // 앞 도장 그대로 + 지금 단계 하나
        decision, updatedAt: ts, history
    } };
}
/** 결재 직전 확인(2026-11-12 리뷰) — seen = 결재자가 본 문서, cur = 트랜잭션에서 다시 읽은 서버 문서, msOf = 서버 시각 → ms.
 *  → '' (결재해도 됨) | 'edited'(작성자가 그사이 고쳐 다시 냄) | 'refresh'(회수·다른 결재 등 — 새로고침).
 *  updatedAt 이 없는 옛 문서(서버 값 기준)는 버전을 비교하지 않는다(규칙 apDecisionOk 도 같은 조건). */
export function decideGuard(seen, cur, msOf) {
    if (!seen || !cur || cur.status !== 'submitted' || stepOf(cur) !== stepOf(seen)) return 'refresh';
    if (cur.updatedAt == null) return '';
    const s = seen.updatedAt == null ? 0 : msOf(seen.updatedAt);
    if (!s || s !== msOf(cur.updatedAt)) {
        // 본 뒤 새로 붙은 이력으로 가른다 — 수정 제출이 있으면 '고침'이 먼저, 추가뿐이면 'line'(2026-12-08 리뷰)
        const sh = Array.isArray(seen.history) ? seen.history.length : -1;
        const ch = Array.isArray(cur.history) ? cur.history : [];
        if (sh >= 0 && sh <= ch.length) {
            const acts = ch.slice(sh).map(x => (x || {}).act);
            if (acts.includes('edit')) return 'edited';
            if (acts.length && acts.every(a => ADD_ACTS.includes(a))) return 'line';
            return 'refresh';
        }
        return lastActIsEdit(cur) ? 'edited' : 'refresh';
    }
    return '';
}
export const DECIDE_GUARD_TEXT = {
    edited: '그사이 작성자가 내용을 고쳤습니다. 새로고침해 바뀐 내용을 확인한 뒤 결재하세요.',
    refresh: '그사이 기안서가 바뀌었습니다(회수·다른 결재 등). 새로고침해 주세요.',
    line: '그사이 결재자나 참조가 추가되었습니다. 새로고침해 바뀐 결재선을 확인한 뒤 결재하세요.'
};
/** 결재 칸에 넣을 본 버전 — 서버 문서에 updatedAt 이 있을 때만(옛 문서는 칸 없음) */
export const seenAtFor = (seen, cur) => (cur && cur.updatedAt != null ? seen.updatedAt : undefined);

/** 결재 뒤 알림 —단계 승인이면 다음 결재자, 최종 승인·반려면 작성자. 본인에게는 안 보낸다. → { to: 이름, kind: 'approver'|'author' } | null */
export function decisionNoti(d, res, myEmail) {
    if (!d || !res) return null;
    const me = lower(myEmail);
    if (!res.final) return res.next && res.next.name && res.next.email !== me ? { to: res.next.name, kind: 'approver' } : null;
    return d.authorName && lower(d.authorEmail) !== me ? { to: d.authorName, kind: 'author' } : null;
}
/** 문서에 쓸 칸만(예전 이름 유지 — buildDecisionStep 의 patch) */
export const buildDecision = (d, me, act, comment, opt) => buildDecisionStep(d, me, act, comment, opt).patch;

/** 알림 받을 관리자 이름 — memberRoles 가 admin 이고 퇴사(resignedEmails)가 아닌 사람의 memberEmails 이름. except 는 뺀다. */
export function adminNamesOf(cfg, except) {
    const c = cfg || {};
    const roles = c.memberRoles || {}, resigned = c.resignedEmails || {}, emails = c.memberEmails || {};
    const out = [];
    Object.entries(emails).forEach(([name, e]) => {
        const em = lower(e);
        if (!name || !em || name === except) return;
        if (roles[em] === 'admin' && !Object.prototype.hasOwnProperty.call(resigned, em)) out.push(name);
    });
    return [...new Set(out)].sort((a, b) => a.localeCompare(b, 'ko'));
}

/** 그날 문서(daily_data/{날짜} 또는 history/{날짜})의 onLeaveMembers 에서 이 사람의 지각 → { kind:'지각', time:'HH:mm'|'' } | null. 읽기만. */
export function tardyPrefill(dayDoc, memberName) {
    const list = dayDoc && Array.isArray(dayDoc.onLeaveMembers) ? dayDoc.onLeaveMembers : [];
    const e = list.find(x => x && x.member === memberName && x.type === '지각');
    if (!e) return null;
    const t = String(e.startTime || '').trim();
    return { kind: '지각', time: /^\d{2}:\d{2}$/.test(t) ? t : '' };
}

// 인쇄(A4 한 장) — 0 기본 · 1 조금 작게 · 2 더 작게. 줄 수 어림(한 줄 글자 수·쪽 안 줄 수)은 approval-print.css 의 글자 크기에 맞춘 값.
//   2026-11-05 크롬 PDF 로 맞춰 봄(시말서, 한 칸만 채움): fit-0 약 400자 · fit-1 약 800자 · fit-2 약 1400자까지 한 장. 넘치면 over(안내만).
const FIT = [{ cpl: 38, lines: 26 }, { cpl: 43, lines: 32 }, { cpl: 48, lines: 42 }];
const linesOf = (text, cpl) => String(text || '').split('\n').reduce((n, p) => n + Math.max(1, Math.ceil(p.length / cpl)), 0);
/** { level: 0|1|2, over: 한 장을 넘을 것 같으면 true }. extraLines = 양식 밖에서 더 차지하는 줄(참조 줄 등) */
export function printFitLevel(form, values, extraLines = 0) {
    const v = values || {};
    const fields = (form && form.fields) || [];
    for (let level = 0; level < FIT.length; level++) {
        const { cpl, lines } = FIT[level];
        let n = extraLines;
        fields.forEach(f => { n += f.type === 'textarea' ? Math.max(2, linesOf(v[f.key], cpl)) : linesOf(v[f.key], cpl); });
        n += form && form.intro ? linesOf(form.intro, cpl + 10) : 0;
        n += form && form.pledge ? linesOf(form.pledge, cpl + 10) : 0;
        if (n <= lines) return { level, over: false };
    }
    return { level: FIT.length - 1, over: true };
}

/** 인쇄 결재란 — 양식 boxes 의 결재자 칸을 결재선 인원만큼 늘린다(1명이면 라벨 그대로, 2명 이상이면 '결재 1'·'결재 2'…).
 *  → [{ label, role, stamp, proxy, who }] — stamp = 그 칸 도장({name, at}) | null, who = 결재선의 그 사람 이름(빈 칸이면 '') */
export function sheetBoxes(boxes, approvers, stamps, authorStamp) {
    const line = Array.isArray(approvers) ? approvers : [];
    const st = Array.isArray(stamps) ? stamps : [];
    const n = Math.max(1, line.length);
    const out = [];
    (Array.isArray(boxes) ? boxes : []).forEach(b => {
        if (b.role === 'author') out.push({ label: b.label, role: 'author', stamp: authorStamp || null, proxy: false, who: '' });
        else if (b.role === 'approver') {
            for (let i = 0; i < n; i++) {
                const s = st[i] || null;
                out.push({ label: n > 1 ? `${b.label} ${i + 1}` : b.label, role: 'approver', stamp: s, proxy: !!(s && s.proxy), who: (line[i] && line[i].name) || '' });
            }
        } else out.push({ label: b.label, role: b.role, stamp: null, proxy: false, who: '' });
    });
    return out;
}

/** 도장 아래 시각 'YYYY.MM.DD HH:mm' (한국시간, ms·Date 둘 다). 값이 없으면 ''. */
export function stampTime(at) {
    const ms = at instanceof Date ? at.getTime() : Number(at);
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const d = new Date(ms + 9 * 3600000);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}.${p(d.getUTCMonth() + 1)}.${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 목록 정렬: 최근 바뀐 것 먼저. updatedAt 은 ms 로 바꿔 둔 값(_ms)을 본다. */
export const sortDocs = (list) => (Array.isArray(list) ? list.slice() : []).sort((a, b) => (b._ms || 0) - (a._ms || 0));

/** 목록·인쇄 제목 — 양식 제목(+ '제목' 칸이 있으면 그 값). */
export const docTitle = (d) => {
    const t = (d && d.form && d.form.title) || '기안서';
    const sub = d && d.values && d.values.title ? String(d.values.title) : '';
    return sub ? `${t} — ${sub}` : t;
};

/** 여러 건 삭제 확인창 글(2026-12-16) — 상태별 건수·제목 몇 개. 상태 순서는 지우면 아까운 것(승인)부터. */
export const BULK_TITLES = 5;
export function bulkDeleteText(list, email) {
    const docs = Array.isArray(list) ? list : [];
    const by = ['approved', 'submitted', 'rejected', 'draft'].map(st => [st, docs.filter(d => d.status === st).length]).filter(x => x[1]);
    const others = docs.filter(d => lower(d.authorEmail) !== lower(email)).length;
    const names = docs.slice(0, BULK_TITLES).map(d => `· [${STATUS[d.status] || d.status}] ${docTitle(d).slice(0, 40)}${lower(d.authorEmail) !== lower(email) ? ` (${d.authorName || '직원'})` : ''}`);
    if (docs.length > BULK_TITLES) names.push(`· 외 ${docs.length - BULK_TITLES}건`);
    return `고른 기안서 ${docs.length}건을 지울까요?\n${by.map(([st, n]) => `${STATUS[st]} ${n}건`).join(' · ')}${others ? ` (다른 사람 기안 ${others}건 포함)` : ''}\n\n${names.join('\n')}\n\n`
        + '결재 이력·의견·첨부가 모두 사라지고 되돌릴 수 없습니다.';
}

/** 목록 검색(2026-11-13) — 종류(양식 제목)·제목·작성자·결재자·참조자·상태·내용(모든 칸 값)·첨부 이름·반려/승인 의견에서 찾는다.
 *  띄어쓰기로 나눈 낱말이 전부 들어 있어야 맞음(대소문자·띄어쓰기 무시). 빈 검색어면 전부 맞음. */
export function docSearchText(d) {
    if (!d || typeof d !== 'object') return '';
    const form = d.form || {};
    const v = d.values && typeof d.values === 'object' ? d.values : {};
    const parts = [form.title, d.authorName, STATUS[d.status]];
    ((form.fields) || []).forEach(f => { if (f.type !== 'file') parts.push(fieldText(form, f, v)); });
    Object.values(v).forEach(x => parts.push(x));   // 양식이 바뀌어 칸이 빠진 옛 값도
    approversOf(d).forEach(a => parts.push(a.name));
    ccsOf(d).forEach(a => parts.push(a.name));
    (Array.isArray(d.attachments) ? d.attachments : []).forEach(a => a && parts.push(a.name));
    stampsOf(d).forEach(s => { if (s && typeof s === 'object') parts.push(s.comment, s.name); });   // 단계마다 의견·결재한 사람(대결 포함)
    if (d.decision && typeof d.decision === 'object') parts.push(d.decision.comment, d.decision.byName);
    // 칸마다 띄어쓰기를 지우고 칸 사이는 \u0001 로 — 앞 칸 끝과 다음 칸 앞이 이어져 잘못 맞지 않게
    return parts.filter(x => x != null && x !== '').map(x => String(x).toLowerCase().replace(/\s+/g, '')).join('\u0001');
}
export function matchesSearch(d, q) {
    const words = String(q == null ? '' : q).toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = docSearchText(d);
    return words.every(w => hay.includes(w));
}

/** 새 양식 id — 기존 id 와 안 겹치게 'form_2' 처럼. */
export function newFormId(existingIds, base = 'form') {
    const used = new Set(existingIds || []);
    for (let i = 1; i < 1000; i++) { const id = `${base}_${i}`.slice(0, 20); if (!used.has(id)) return id; }
    return `${base}_${Date.now() % 100000}`.slice(0, 20);
}

/** 결재자 후보 — 관리자(memberRoles admin) 또는 직책 파트장·부팀장·팀장, 재직, 본인 제외.
 *  이메일 칸에 앞뒤 빈칸이 있으면 규칙(memberEmails[이름].lower() == 결재자 이메일)이 막으므로 뺀다. → [{name, email, label}] */
export function approverCandidates(cfg, selfName, selfEmail) {
    const c = cfg || {};
    const roles = c.memberRoles || {}, resigned = c.resignedEmails || {};
    const me = lower(selfEmail);
    const rank = (r, p) => APPROVER_POSITIONS.indexOf(p) + 1;   // 팀장 3 · 부팀장 2 · 파트장 1 · 관리자(직책 없음) 0
    const out = [];
    Object.entries(c.memberEmails || {}).forEach(([name, raw]) => {
        if (!name || typeof raw !== 'string' || raw !== raw.trim() || name === selfName) return;
        const em = raw.toLowerCase();
        if (!em || em === me || !Object.prototype.hasOwnProperty.call(roles, em) || Object.prototype.hasOwnProperty.call(resigned, em)) return;
        const p = positionOf(c, name);
        const isAdmin = roles[em] === 'admin';
        if (!isAdmin && !APPROVER_POSITIONS.includes(p)) return;
        const label = APPROVER_POSITIONS.includes(p) ? `${name} ${p}` : `${name} (관리자)`;
        out.push({ name, email: em, label, _r: rank(roles[em], p) });
    });
    return out.sort((a, b) => (b._r - a._r) || a.name.localeCompare(b.name, 'ko')).map(({ _r, ...x }) => x);
}

/** 참조자 후보 — 결재자 후보와 같다(관리자 또는 직책 파트장·부팀장·팀장, 재직, 본인 아님). 2026-12-08 관리자만 → 결재자 후보와 같게(사용자 결정).
 *  규칙 apCcOne 과 같은 조건. */
export function ccCandidates(cfg, selfName, selfEmail) {
    return approverCandidates(cfg, selfName, selfEmail);
}

// ── 기본 결재선(2026-11-12) ──
//   설정 ApprovalSettings/defaults = { line: [명단 이름, …](1~3명), updatedAt, updatedBy } — 관리자만 쓴다(firestore.rules).
//   이름은 이미 전원이 읽는 mainConfig.memberEmails 의 키. 이메일은 쓸 때마다 결재자 후보(approverCandidates)에서 찾는다.
export const DEFAULT_LINE_MAX = APPROVERS_MAX;
/** 설정의 이름 목록 정리 — 글자만, 40자, 빈 칸·중복 버림, 3명까지 */
export function cleanDefaultLine(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).map(n => (typeof n === 'string' ? n.trim().slice(0, 40) : ''))
        .filter(n => n && !seen.has(n) && seen.add(n)).slice(0, DEFAULT_LINE_MAX);
}
// 기본 참조자(2026-12-10) — defaults.cc = [명단 이름 0~5]. 이메일은 쓸 때마다 참조 후보(ccCandidates)에서 찾는다.
export const DEFAULT_CC_MAX = CC_MAX;
/** 설정의 기본 참조자 이름 목록 정리 — 결재선과 같은 규칙, 5명까지 */
export function cleanDefaultCc(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).map(n => (typeof n === 'string' ? n.trim().slice(0, 40) : ''))
        .filter(n => n && !seen.has(n) && seen.add(n)).slice(0, DEFAULT_CC_MAX);
}
/** 그날(day 'YYYY-MM-DD') 이 사람에게 날짜 근태가 있나. leaves = leaveSchedule.onLeaveMembers, isAway(type) = 부재로 볼 종류(화면이 state.js 에서 넘김) */
export function awayToday(leaves, name, day, isAway) {
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) || typeof isAway !== 'function') return false;
    return (Array.isArray(leaves) ? leaves : []).some(l => l && l.member === name && isAway(l.type)
        && typeof l.startDate === 'string' && l.startDate <= day && day <= (l.endDate || l.startDate));
}
/** 기본 결재선 판정 — names(설정 이름) → { approvers, ccs, notes, away, gone, base, ccAble }.
 *  1) 이름을 결재자 후보로 바꾼다(후보 아님 → gone, 작성자 본인 → 조용히 뺀다).
 *  2) 그날 날짜 근태가 있는 사람은 결재선에서 빼 참조로(참조 후보 = 관리자). 관리자가 아니면 결재선에서만 뺀다.
 *  3) 결재선이 비게 되면(둘 다 근태 등) 옮기지 않고 원래 결재선 그대로 + 안내만(2026-11-12 사용자 결정 D-3).
 *  4) 기본 참조자(ccNames, 2026-12-10)를 그 뒤에 붙인다 — 본인·결재자·중복은 빼고, 후보가 아니면 안내,
 *     5명·'결재선 + 관리자 아닌 참조 ≤ 6'(checkCcs) 을 넘는 사람은 빼고 안내.
 *  안내 문구에 근태 종류는 쓰지 않는다. base = 1)의 결과(순서대로), ccAble = 참조로 옮길 수 있는 이메일,
 *  moved = 2)에서 참조로 옮긴 결재자(제출 때 다시 판정은 이것만 본다 — rejudgeCcs). */
export function autoLine(cfg, opts = {}) {
    const out = autoLineOnly(cfg, opts);
    const { selfName, selfEmail, ccNames } = opts;
    const me = lower(selfEmail);
    const roles = (cfg && cfg.memberRoles) || {};
    const ccCands = ccCandidates(cfg, selfName, selfEmail);
    const inBase = new Set(out.base.map(a => a.email));
    const ccBase = [], ccGone = [];
    cleanDefaultCc(ccNames).forEach(n => {
        if (n === selfName) return;
        const c = ccCands.find(x => x.name === n);
        if (!c) { ccGone.push(n); return; }
        if (c.email === me || inBase.has(c.email) || ccBase.some(a => a.email === c.email)) return;
        ccBase.push({ name: c.name, email: c.email });
    });
    out.moved = out.ccs.slice();
    if (ccGone.length) out.notes.push(`기본 참조자의 ${ccGone.join('·')} 님은 지금 참조자로 지정할 수 없어 뺐습니다.`);
    const skipped = [];
    // 관리자 아닌 참조 예산은 결재자 최대(3명)로 잡는다 — 작성자가 결재자를 늘려도 제출이 막히지 않게(리뷰 2026-12-10)
    const lineN = APPROVERS_MAX;
    ccBase.forEach(a => {
        const next = [...out.ccs, a];
        const plain = next.filter(x => roles[x.email] !== 'admin').length;
        if (next.length > CC_MAX || (roles[a.email] !== 'admin' && lineN + plain > CC_PLAIN_BUDGET)) { skipped.push(a.name); return; }
        out.ccs.push(a);
    });
    if (skipped.length) out.notes.push(`기본 참조자의 ${skipped.join('·')} 님은 인원 한도를 넘어 넣지 않았습니다.`);
    return out;
}
function autoLineOnly(cfg, { selfName, selfEmail, names, leaves, day, isAway } = {}) {
    const cands = approverCandidates(cfg, selfName, selfEmail);
    const ccAble = ccCandidates(cfg, selfName, selfEmail).map(c => c.email);
    const me = lower(selfEmail);
    const base = [], gone = [];
    cleanDefaultLine(names).forEach(n => {
        if (n === selfName) return;
        const c = cands.find(x => x.name === n);
        if (!c) { gone.push(n); return; }
        if (c.email === me || base.some(a => a.email === c.email)) return;
        base.push({ name: c.name, email: c.email });
    });
    const notes = [];
    if (gone.length) notes.push(`기본 결재선의 ${gone.join('·')} 님은 지금 결재자로 지정할 수 없어 뺐습니다.`);
    const awayList = base.filter(a => awayToday(leaves, a.name, day, isAway));
    const present = base.filter(a => !awayList.includes(a));
    const out = { approvers: base.slice(), ccs: [], notes, away: awayList.map(a => a.name), gone, base, ccAble };
    if (!awayList.length) return out;
    if (!present.length) {
        notes.push(`${awayList.map(a => a.name).join('·')} 님은 오늘 근태가 있는 결재자입니다 — 결재가 늦어질 수 있습니다.`);
        return out;
    }
    const moved = awayList.filter(a => ccAble.includes(a.email));
    const dropped = awayList.filter(a => !ccAble.includes(a.email));
    if (moved.length) notes.push(`${moved.map(a => a.name).join('·')} 님은 오늘 근태가 있어 참조로 옮겼습니다.`);
    if (dropped.length) notes.push(`${dropped.map(a => a.name).join('·')} 님은 오늘 근태가 있어 결재선에서 뺐습니다(관리자가 아니라 참조로 넣을 수 없습니다).`);
    out.approvers = present;
    out.ccs = moved.slice(0, CC_MAX);
    return out;
}
/** 지금 결재선·참조가 기본 결재선으로 정해진 모양 그대로인가(사용자가 손대지 않음) — 그러면 제출 때 그날 근태로 다시 판정한다.
 *  결재선 = base 순서를 지킨 부분, 참조 = base 안의 사람만, 둘을 합치면 base 전원(참조로 못 가는 사람만 빠질 수 있음).
 *  기본 참조자·직접 넣은 참조자(base 밖)는 부르는 쪽(rejudgeCcs)이 떼어 내고 넘긴다(2026-12-10). */
export function isDefaultShape(auto, approvers, ccs) {
    const b = ((auto && auto.base) || []).map(a => a.email);
    const able = new Set((auto && auto.ccAble) || []);
    const ap = cleanApprovers(approvers).map(a => a.email);
    const cc = cleanCcs(ccs).map(a => a.email);
    if (!b.length || !ap.length) return false;
    if (cc.some(e => !b.includes(e))) return false;
    if (new Set([...ap, ...cc]).size !== ap.length + cc.length) return false;
    let i = 0;
    for (const e of ap) { const j = b.indexOf(e, i); if (j < 0) return false; i = j + 1; }
    const used = new Set([...ap, ...cc]);
    return b.every(e => used.has(e) || !able.has(e));
}
/** 제출 때 다시 판정(2026-12-10 기본 참조자) — 지금 참조를 결재선 기본값(base) 안의 사람과 그 밖(기본 참조·직접 넣은 사람)으로 나눠
 *  base 안의 사람만 근태 판정에 넘긴다. 다시 정하면 참조 = 새로 옮긴 결재자 + 남긴 base 밖 참조(새 결재선과 겹치는 사람·중복 제외).
 *  참조 5명·'결재선 + 관리자 아닌 참조 ≤ 6' 을 넘는 base 밖 참조는 빼고 dropped 로 알린다(근태 다시 판정이 조용히 꺼지지 않게).
 *  → null(다시 정하지 않음 — 손댄 모양) | { approvers, ccs, dropped:[이름] } */
export function rejudgeCcs(fresh, approvers, ccs, cfg = null) {
    if (!fresh || !Array.isArray(fresh.base)) return null;
    const base = new Set(fresh.base.map(a => a.email));
    const cc = cleanCcs(ccs);
    const inside = cc.filter(a => base.has(a.email));
    const outside = cc.filter(a => !base.has(a.email));
    if (!fresh.approvers || !fresh.approvers.length || !isDefaultShape(fresh, approvers, inside)) return null;
    const ap = new Set(fresh.approvers.map(a => a.email));
    const roles = (cfg && cfg.memberRoles) || {};
    const plainOf = (l) => l.filter(x => roles[x.email] !== 'admin').length;
    const next = [...(fresh.moved || [])];
    const dropped = [];
    outside.forEach(a => {
        if (ap.has(a.email) || next.some(x => x.email === a.email)) return;
        const cand = [...next, a];
        if (cand.length > CC_MAX || (cfg && roles[a.email] !== 'admin' && ap.size + plainOf(cand) > CC_PLAIN_BUDGET)) { dropped.push(a.name); return; }
        next.push(a);
    });
    return { approvers: fresh.approvers, ccs: next, dropped };
}
/** 결재선·참조 이메일이 같은가(순서 포함) */
export const sameLine = (a1, c1, a2, c2) => JSON.stringify([cleanApprovers(a1).map(a => a.email), cleanCcs(c1).map(a => a.email)])
    === JSON.stringify([cleanApprovers(a2).map(a => a.email), cleanCcs(c2).map(a => a.email)]);

// ── 첨부 ──
const extOf = (name) => { const m = /\.([A-Za-z0-9]{1,6})$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };
/** 붙일 수 있는가 — {ok, ext, contentType} | {ok:false, reason}. count = 지금 문서의 첨부 수, max = 상한(승인 후 증빙은 ATTACH_AFTER_TOTAL). */
export function checkAttach(file, count = 0, max = ATTACH_MAX) {
    if (!file) return { ok: false, reason: '파일이 없습니다.' };
    if (count >= max) return { ok: false, reason: `첨부는 ${max}개까지입니다.` };
    const ext = extOf(file.name);
    const contentType = ATTACH_TYPES[ext];
    if (!contentType) return { ok: false, reason: '이미지·PDF·엑셀·워드·한글 파일만 붙일 수 있습니다.' };
    if (!(file.size > 0)) return { ok: false, reason: '빈 파일입니다.' };
    if (file.size > ATTACH_MAX_BYTES) return { ok: false, reason: '파일 하나는 10MB 까지입니다.' };
    return { ok: true, ext, contentType };
}
/** 보여 줄 형식 — 저장 경로 확장자로 ATTACH_TYPES 에서(문서 메타 type 은 믿지 않는다). 표에 없으면 octet-stream(받기만). */
export const attachTypeOf = (path) => ATTACH_TYPES[extOf(path)] || 'application/octet-stream';
/** Storage 경로 — 파일 이름(개인정보가 들어갈 수 있음)은 경로에 넣지 않는다. 규칙과 같은 모양 approvals/{docId}/{이름} */
// 파일 이름 모양 {13자리 시각}_{영숫자 1~8}.{확장자} — storage.rules approvals create·firestore.rules apAttOk 정규식과 같다
export const ATTACH_NAME_RE = /^[0-9]{13}_[a-z0-9]{1,8}\.(png|jpg|jpeg|gif|webp|pdf|xls|xlsx|csv|doc|docx|hwp|hwpx)$/;
export const attachPath = (docId, ext, now = Date.now(), rand = Math.random().toString(36).slice(2, 8) || 'x') =>
    `approvals/${docId}/${String(now).padStart(13, '0').slice(-13)}_${rand}.${ext}`;
/** 문서에 둘 메타 한 줄 */
export const attachMeta = (key, file, path, contentType) => ({ key: String(key), name: String(file.name || '').slice(0, 120), size: Number(file.size) || 0, path, type: contentType });
/** 승인 후 증빙 메타 — 규칙 apAfterItemOk 의 8칸. atMs = 업로드 결과 metadata.timeCreated(서버 시각, ms). PC 시계로 대신하지 않는다. */
export function afterAttachMeta(file, path, type, email, atMs) {
    if (!Number.isInteger(atMs) || atMs <= 0) throw new Error('올린 시각을 확인하지 못했습니다 — 다시 올려 주세요.');
    return { ...attachMeta('after', file, path, type), addedAfter: true, addedAtMs: atMs, addedBy: lower(email) };
}
/** 화면용으로 나눈다 — before = 결재 때 첨부, after = 승인 후 추가. 양식 파일 칸 키가 우연히 'after' 여도 addedAfter 로만 가른다. */
export function splitAttachments(list) {
    const all = (Array.isArray(list) ? list : []).filter(Boolean);
    return { before: all.filter(a => a.addedAfter !== true), after: all.filter(a => a.addedAfter === true) };
}
const AFTER_NAME_MAX = 30;
const AFTER_PRINT_MAX = 200;
/** 인쇄 한 묶음 — 'a.pdf(11.09 14:30), b.jpg(11.09 15:02)'. 이름은 파일당 30자, 전체 limit 자를 넘기는 파일부터는 '외 N건'. */
export function afterPrintText(after, limit = AFTER_PRINT_MAX) {
    const items = (Array.isArray(after) ? after : []).filter(Boolean).map(a => {
        const n = String(a.name || '');
        const name = n.length > AFTER_NAME_MAX ? n.slice(0, AFTER_NAME_MAX - 1) + '…' : n;
        const at = stampTime(a.addedAtMs).slice(5);   // 'YYYY.MM.DD HH:mm' → 'MM.DD HH:mm'
        return at ? `${name}(${at})` : name;
    });
    let text = '', i = 0;
    for (; i < items.length; i++) {
        const next = i ? `${text}, ${items[i]}` : items[i];
        if (next.length > limit) break;
        text = next;
    }
    return i < items.length ? `${text}${text ? ' ' : ''}외 ${items.length - i}건` : text;
}
export const fmtBytes = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round((n || 0) / 1024)) + 'KB');

// ── 결재 대기 중 결재자·참조 추가 · 위하고 기안 완료(2026-12-08) ──
//   규칙 apAddLineOk·apAddCcOk·apWehagoOk(firestore.rules) 와 같은 조건. 할 수 있는 사람은 actionsFor('addLine'·'addCc'·'wehago').
export const ADDLINE_KEYS = ['approvers', 'approverEmails', 'history', 'updatedAt'];
export const ADDCC_KEYS = ['ccs', 'ccEmails', 'history', 'updatedAt'];
export const WEHAGO_KEYS = ['wehago'];

/** 결재자로 더 넣을 수 있는 사람 — 결재자 후보(작성자 기준) 중 결재선·참조에 없는 사람. 나(관리자)도 들 수 있다. */
export function addLineCandidates(d, cfg) {
    const used = new Set([...approversOf(d), ...ccsOf(d)].map(a => a.email));
    return approverCandidates(cfg, d && d.authorName, d && d.authorEmail).filter(c => !used.has(c.email));
}
/** 참조로 더 넣을 수 있는 사람 — 참조 후보(재직 관리자·파트장 이상, 작성자 기준) 중 결재선·참조에 없는 사람. */
export function addCcCandidates(d, cfg) {
    const used = new Set([...approversOf(d), ...ccsOf(d)].map(a => a.email));
    return ccCandidates(cfg, d && d.authorName, d && d.authorEmail).filter(c => !used.has(c.email));
}
/** 새 결재자를 넣을 수 있는 자리 — 지금 차례(step)부터 맨 뒤(n)까지. [{pos, label}] */
export function addLinePositions(d) {
    const line = approversOf(d), step = stepOf(d), n = line.length;
    const out = [];
    for (let pos = step; pos <= n; pos++) {
        const label = pos === n ? `맨 뒤 (${pos + 1}차${n ? ` — ${line[n - 1].name} 다음` : ''})`
            : `${pos + 1}차 — ${line[pos].name} 앞${pos === step ? ' (지금 차례가 새 사람으로 바뀜)' : ''}`;
        out.push({ pos, label });
    }
    return out;
}
const needSubmittedLine = (d) => {
    if (!d || d.status !== 'submitted' || !Array.isArray(d.approvers)) throw new Error('결재 대기 중인 기안서에만 추가할 수 있습니다.');
};
/** 결재자 한 명 끼워 넣기 — pos ∈ [step, n]. 도장·차례 번호는 그대로(pos == step 이면 새 사람이 지금 차례). */
export function buildAddApprover(d, me, person, pos, { ts, at } = {}) {
    needSubmittedLine(d);
    const m = ME(me);
    const p = cleanApprovers([person])[0];
    if (!p) throw new Error('추가할 결재자를 고르세요.');
    const line = approversOf(d), step = stepOf(d);
    if (line.length >= APPROVERS_MAX) throw new Error(`결재자는 ${APPROVERS_MAX}명까지입니다.`);
    if (!Number.isInteger(pos) || pos < step || pos > line.length) throw new Error('이미 결재한 단계 앞에는 넣을 수 없습니다.');
    if (p.email === lower(d.authorEmail)) throw new Error('작성자를 결재자로 넣을 수 없습니다.');
    if (line.some(a => a.email === p.email)) throw new Error('이미 결재선에 있는 사람입니다.');
    if (ccsOf(d).some(a => a.email === p.email)) throw new Error('참조자는 결재자로 함께 넣을 수 없습니다.');
    const ap = cleanApprovers(d.approvers);
    ap.splice(pos, 0, p);
    return { approvers: ap, approverEmails: ap.map(a => a.email), updatedAt: ts,
        history: nextHistory(d.history, { act: 'addline', at, by: m.email, pos, who: p.name }) };
}
/** 참조자 한 명 덧붙이기(끝에). 규칙이 한 번에 한 명만 받는다(식 한도) — 여러 명은 화면이 한 명씩 부른다. */
export function buildAddCc(d, me, person, { ts, at } = {}) {
    needSubmittedLine(d);
    const m = ME(me);
    const old = cleanCcs(d.ccs);
    const add = cleanCcs([person]);
    if (!add.length) throw new Error('추가할 참조자를 고르세요.');
    if (old.some(o => o.email === add[0].email)) throw new Error('이미 참조자입니다.');
    const cc = [...old, ...add];
    const err = checkCcs(cc, d.authorEmail, approversOf(d));
    if (err.length) throw new Error(err[0].replace('본인을', '작성자를'));
    return { ...CC_LINE(cc), updatedAt: ts,
        history: nextHistory(d.history, { act: 'addcc', at, by: m.email, who: add.map(a => a.name) }) };
}
/** 결재자 추가 직전 확인 — 본 문서와 서버 문서의 상태·차례·결재선·updatedAt 이 같아야(자리 뜻이 본 결재선에 묶여 있다). '' | 'refresh' */
export function addLineGuard(seen, cur, msOf) {
    if (!seen || !cur || cur.status !== 'submitted' || stepOf(cur) !== stepOf(seen)) return 'refresh';
    if (approversOf(cur).map(a => a.email).join() !== approversOf(seen).map(a => a.email).join()) return 'refresh';
    if (cur.updatedAt != null && seen.updatedAt != null && msOf(cur.updatedAt) !== msOf(seen.updatedAt)) return 'refresh';
    return '';
}
/** 위하고 기안 완료 체크·해제 — 승인 문서만. 체크는 {at, by, byName}, 해제는 null. updatedAt 은 바꾸지 않는다(목록 순서·결재 버전 그대로). */
export function buildWehago(d, me, on, { ts } = {}) {
    if (!d || d.status !== 'approved') throw new Error('승인된 기안서만 체크할 수 있습니다.');
    const m = ME(me);
    if (!on) return { wehago: null };
    needName(m);
    return { wehago: { at: ts, by: m.email, byName: m.name } };
}
/** 위하고 기안 완료인가 */
export const wehagoDone = (d) => !!(d && d.wehago && typeof d.wehago === 'object' && d.wehago.by);

// ── 승인 후 관리자 수정(2026-12-17) — 승인·도장은 그대로 두고 내용(values)만 고친다. 규칙 apAdminEditOk 와 같은 조건 ──
//   adminEdits = 맵 {'0': {at, by, byName, reason, before}, '1': …}(배열 안에는 서버 시각을 못 넣어 맵 — stamps 와 같은 모양).
//   before = 고치기 직전 values 전체(규칙이 지금 문서의 values 와 같은지 본다 — 고치기 전 내용을 꾸며 적을 수 없게).
export const ADMIN_EDIT_KEYS = ['values', 'adminEdits', 'updatedAt'];
export const ADMIN_EDIT_MAX = 20;      // 규칙 apAdminEditOk 와 같다
export const EDIT_REASON_MAX = 200;    // 규칙 apAdminEditOk 와 같다

/** 승인 후 수정 기록 [{at, by, byName, reason, before}] (먼저 고친 것부터) */
export function adminEditsOf(d) {
    const m = d && d.adminEdits && typeof d.adminEdits === 'object' ? d.adminEdits : {};
    const out = [];
    for (let i = 0; m[String(i)]; i++) out.push(m[String(i)]);
    return out;
}
/** 두 내용이 같은가 — 칸 순서는 상관없고, 없는 칸은 빈 칸과 같다 */
export function sameValues(a, b) {
    const x = a && typeof a === 'object' ? a : {}, y = b && typeof b === 'object' ? b : {};
    const s = (v) => (v == null ? '' : String(v));
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].every(k => s(x[k]) === s(y[k]));
}
/** 바뀐 칸 [{label, from, to}] — 화면에 보이는 글(외출은 '시작 ~ 종료') 기준 */
export function valueDiff(form, before, after) {
    return ((form && form.fields) || []).filter(f => f.type !== 'file')
        .map(f => ({ label: f.label, from: fieldText(form, f, before), to: fieldText(form, f, after) }))
        .filter(x => x.from !== x.to);
}
/** 고치면서 새로 생긴 오류만 — 고치기 전에도 있던 오류(옛 외출 문서의 종료 시각 없음 등)는 막지 않는다 */
export function newErrors(form, before, after, attachments) {
    const old = new Set(validateValues(form, before, attachments));
    return validateValues(form, after, attachments).filter(x => !old.has(x));
}
/** 수정 기록마다 무엇이 바뀌었나 — i 번째의 '고친 뒤' = 다음 기록의 before, 마지막은 지금 values */
export function adminEditLog(d) {
    const list = adminEditsOf(d);
    return list.map((x, i) => ({ ...x, diff: valueDiff(d.form, x.before, i + 1 < list.length ? list[i + 1].before : d.values) }));
}
/** 승인된 기안서 내용 고치기 — d 는 서버 문서(트랜잭션에서 읽은 것), seen 은 화면을 열 때의 values */
export function buildAdminEdit(d, me, values, reason, { ts, seen } = {}) {
    if (!d || d.status !== 'approved') throw new Error('승인된 기안서가 아닙니다 — 새로고침해 주세요.');
    const m = ME(me);
    needName(m);
    if (seen !== undefined && !sameValues(seen, d.values)) throw new Error('그사이 다른 관리자가 내용을 고쳤습니다 — 새로고침한 뒤 다시 고쳐 주세요.');
    const why = str(reason, EDIT_REASON_MAX);
    if (!why) throw new Error('수정 사유를 적어 주세요.');
    const next = cleanValues(d.form, values);
    if (!valueDiff(d.form, d.values, next).length) throw new Error('바뀐 내용이 없습니다.');
    const n = adminEditsOf(d).length;
    if (n >= ADMIN_EDIT_MAX) throw new Error(`승인 후 수정은 ${ADMIN_EDIT_MAX}번까지입니다.`);
    return { values: next, updatedAt: ts,
        adminEdits: { ...(d.adminEdits || {}), [String(n)]: { at: ts, by: m.email, byName: m.name, reason: why, before: d.values || {} } } };
}
/** 인쇄 한 줄 — '홍길동 2026.12.17 10:30' (여러 번이면 마지막 것 + '외 N번'). 안 고쳤으면 '' */
export function adminEditPrintText(list, msOf) {
    const a = Array.isArray(list) ? list : [];
    if (!a.length) return '';
    const x = a[a.length - 1];
    return `${x.byName || ''} ${stampTime(msOf(x.at))}${a.length > 1 ? ` 외 ${a.length - 1}번` : ''}`.trim();
}
