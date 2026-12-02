// === js/lib/who-am-i.js ===
// 로그인 이메일 → 앱 사용자 판정(이름·역할·퇴사·시스템 계정). 순수 함수(테스트: tests/popup-open.test.js).
//   대시보드·데이터 관리(js/app.js startAppAfterLogin)와 바로 여는 연차 창(js/popup-page.js)이 같은 규칙을 쓴다 — 바꾸면 둘 다 바뀐다.
//   규칙(2026-12-02 app.js 에서 그대로 옮김):
//     이름 = 직원 이메일(mainConfig.memberEmails, 대소문자 무시) → 없으면 시스템 계정(systemAccounts)의 이름 → 없으면 null(등록 안 된 계정)
//     역할 = memberRoles[소문자 이메일] → 시스템 계정 역할 → 'user'
//     퇴사 = resignedMembers[이름] 이 참
// ⚠️ 이름·이메일을 로그로 남기지 않는다(부르는 쪽도).

/** appConfig: loadAppConfig 결과, email: 로그인 이메일 → { email(소문자, 없으면 ''), name|null, role, resigned, system } */
export function whoAmI(appConfig, email) {
    const cfg = appConfig || {};
    const userEmail = typeof email === 'string' ? email.toLowerCase() : '';
    if (!userEmail) return { email: '', name: null, role: 'user', resigned: false, system: false };

    const emailToMember = Object.entries(cfg.memberEmails || {}).reduce((acc, [name, em]) => {
        if (em && typeof em === 'string') acc[em.toLowerCase()] = name;
        return acc;
    }, {});
    const sysAcc = (Array.isArray(cfg.systemAccounts) ? cfg.systemAccounts : [])
        .find(acc => acc && typeof acc.email === 'string' && acc.email.toLowerCase() === userEmail);

    const memberName = emailToMember[userEmail] || null;
    const name = memberName || (sysAcc ? sysAcc.name : null) || null;
    const role = (cfg.memberRoles || {})[userEmail] || (sysAcc ? sysAcc.role : 'user');
    const resigned = !!(name && (cfg.resignedMembers || {})[name]);
    return { email: userEmail, name, role, resigned, system: !memberName && !!sysAcc };
}
