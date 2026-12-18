// 교사 화면
const $ = (s) => document.querySelector(s);
const ss = {
  get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { sessionStorage.setItem(k, v); } catch {} },
  del: (k) => { try { sessionStorage.removeItem(k); } catch {} },
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MODE_NAME = { detective: '오류 탐정', agree: '동의 실험', sparring: '생각 스파링' };
const STATUS_NAME = { ready: '준비', open: '수업 중', closed: '끝남' };
const FLAG_NAME = {
  safety: '위기 신호', profanity: '욕설', ghostwrite: '대필 요청', filtered: '개인정보 가림',
  output_blocked: '출력 차단', watch: '주의 단어', jailbreak: '규칙 무시 시도',
};
let sessions = [];
let errorTypes = [];
let current = ss.get('t_code') || '';
let dashTimer = null;
let paused = false;

function toast(msg, ms = 3500) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), ms);
}

async function api(path, { method = 'GET', body, raw } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const t = ss.get('t_token');
  if (t) headers.Authorization = `Bearer ${t}`;
  const res = await fetch(`${window.SPARRING_API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (raw && res.ok) return res;
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && !path.endsWith('/login')) {
    ss.del('t_token');
    showLogin();
  }
  if (!res.ok) throw new Error(data.error || '문제가 생겼습니다.');
  return data;
}

function flagBadges(flag) {
  return String(flag || '')
    .split(',')
    .filter(Boolean)
    .map((f) => `<span class="badge ${f === 'watch' || f === 'filtered' ? 'watch' : 'flag'}">${FLAG_NAME[f] || f}</span>`)
    .join(' ');
}
const hhmm = (ms) => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });

// ---------- 로그인 ----------
function showLogin() { $('#login').classList.remove('hidden'); $('#app').classList.add('hidden'); }
$('#login-btn').onclick = async () => {
  $('#login-err').classList.add('hidden');
  try {
    const r = await api('/api/t/login', { method: 'POST', body: { password: $('#pw').value } });
    ss.set('t_token', r.token);
    $('#pw').value = '';
    start();
  } catch (e) {
    $('#login-err').textContent = e.message;
    $('#login-err').classList.remove('hidden');
  }
};
$('#pw').addEventListener('keydown', (e) => e.key === 'Enter' && $('#login-btn').click());
$('#logout').onclick = () => { ss.del('t_token'); showLogin(); };

// ---------- 탭 ----------
function tab(name) {
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('[data-panel]').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== name));
  clearInterval(dashTimer);
  if (name === 'dashboard') { loadDashboard(); dashTimer = setInterval(loadDashboard, 10000); }
  if (name === 'passages') loadPassages();
  if (name === 'manage') loadManage();
  if (name === 'records') loadRecords();
}
document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => tab(b.dataset.tab)));

function needSession() {
  if (!current) { toast('먼저 차시 탭에서 차시를 고르세요.'); return false; }
  return true;
}

// ---------- 차시 ----------
const SPARRING_STYLES = {
  A: ['승부형', '반례를 들어 학생의 주장에 맞서고 약한 근거를 파고듭니다.'],
  B: ['소크라테스형', '질문으로 숨은 전제와 예외를 스스로 찾도록 돕습니다.'],
  C: ['하이브리드형', '설득력 있는 반박은 인정하고, 남은 쟁점은 다시 묻거나 반박합니다.'],
};

function sessionFormHtml(s = {}) {
  const modes = s.modes || ['detective', 'agree', 'sparring'];
  const et = s.errorTypes || [];
  return `
    ${s.code ? '' : `<label>차시 번호</label><input name="lessonNo" type="number" min="1" max="8" value="${s.lessonNo || 1}">`}
    <label>허용할 모드</label>
    <div class="checks">${Object.entries(MODE_NAME).map(([k, v]) => `<label><input type="checkbox" name="modes" value="${k}" ${modes.includes(k) ? 'checked' : ''}>${v}</label>`).join('')}</div>
    <label>수업 주제 <span class="hint">AI가 이 주제를 벗어난 대화를 돌려보냅니다</span></label>
    <input name="topic" type="text" maxlength="200" value="${esc(s.topic || '')}" placeholder="예: 학교 휴대전화 사용 규칙">
    <label>논제 <span class="hint">스파링과 동의 실험에서 씁니다</span></label>
    <input name="question" type="text" maxlength="300" value="${esc(s.question || '')}" placeholder="예: 중학교에서 수업 시간 외 휴대전화 사용을 허용해야 하는가?">
    <fieldset class="opponent">
      <legend>생각 스파링 상대</legend>
      ${Object.entries(SPARRING_STYLES).map(([key, [name, desc]]) => `
        <label><input type="radio" name="sparringStyle" value="${key}" ${(s.sparringStyle || 'C') === key ? 'checked' : ''}>
          <span>${key} · ${name}<span class="hint">${desc}</span></span>
        </label>`).join('')}
      <div class="hint">저장 후 다음 AI 응답부터 적용됩니다. 마지막 반박 평가에도 AI 사용 횟수 1회가 필요합니다.</div>
    </fieldset>
    <label>오류 탐정에서 다룰 오류</label>
    <div class="checks">${errorTypes.map((e) => `<label><input type="checkbox" name="errorTypes" value="${e.key}" ${et.includes(e.key) ? 'checked' : ''}>${e.name}</label>`).join('')}</div>
    <div class="row">
      <label style="flex:0 0 auto">숨길 오류 수 <input name="errorCount" type="number" min="1" max="4" value="${s.errorCount || 2}" style="width:70px"></label>
      <label style="flex:0 0 auto;display:flex;gap:6px;align-items:center"><input type="checkbox" name="hallucination" ${s.hallucination ? 'checked' : ''}> 사실이 아닌 근거(환각) 섞기</label>
    </div>
    <button type="submit" style="margin-top:12px">${s.code ? '변경 저장' : '차시 만들기'}</button>`;
}

function readForm(form) {
  const fd = new FormData(form);
  const out = {
    modes: fd.getAll('modes'),
    topic: fd.get('topic'),
    question: fd.get('question'),
    sparringStyle: fd.get('sparringStyle'),
    errorTypes: fd.getAll('errorTypes'),
    errorCount: Number(fd.get('errorCount')),
    hallucination: fd.get('hallucination') === 'on',
  };
  if (fd.get('lessonNo') !== null) out.lessonNo = Number(fd.get('lessonNo'));
  return out;
}

async function loadSessions() {
  const r = await api('/api/t/sessions');
  sessions = r.sessions;
  errorTypes = r.errorTypes;
  $('#session-rows').innerHTML = sessions
    .map((s) => `<tr class="${s.code === current ? 'sel' : ''}"><td>${s.lessonNo}</td><td><b>${s.code}</b></td><td>${esc(s.topic)}</td>
      <td><span class="badge ${s.status}">${STATUS_NAME[s.status]}</span></td><td><button class="small secondary" data-pick="${s.code}">고르기</button></td></tr>`)
    .join('') || '<tr><td colspan="5" class="hint">아직 차시가 없습니다.</td></tr>';
  document.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => pick(b.dataset.pick)));
  const nf = $('#new-form');
  if (!nf.dataset.ready) {
    nf.innerHTML = sessionFormHtml();
    nf.dataset.ready = '1';
    nf.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r2 = await api('/api/t/sessions/create', { method: 'POST', body: readForm(nf) });
        toast(`차시를 만들었습니다. 코드 ${r2.code}`);
        nf.innerHTML = sessionFormHtml();
        await loadSessions();
        pick(r2.code);
      } catch (err) { toast(err.message, 5000); }
    };
  }
  renderDetail();
}

function pick(code) {
  current = code;
  ss.set('t_code', code);
  loadSessions();
}

function renderDetail() {
  const s = sessions.find((x) => x.code === current);
  const box = $('#session-detail');
  if (!s) { box.classList.add('hidden'); $('#sel-label').textContent = '차시를 고르세요'; return; }
  $('#sel-label').textContent = `${s.lessonNo}차시 · 코드 ${s.code} · ${STATUS_NAME[s.status]}`;
  box.classList.remove('hidden');
  const endTxt = s.status === 'open' ? `${hhmm(s.endsAt)}에 자동으로 닫힙니다` : '';
  box.innerHTML = `
    <div class="row" style="justify-content:space-between"><h2 style="margin:0">${s.lessonNo}차시</h2><span class="badge ${s.status}">${STATUS_NAME[s.status]}</span></div>
    <div class="bigcode">${s.code}</div>
    <p class="hint" style="text-align:center;margin-top:0">학생은 링크에 접속해 이 코드와 5자리 학번을 입력합니다. ${endTxt}</p>
    <div class="row" style="justify-content:center">
      ${s.status !== 'open'
        ? `<label style="margin:0;flex:0 0 auto">열어 둘 시간(분) <input id="open-min" type="number" value="100" min="10" max="180" style="width:80px"></label><button id="open-btn">열기</button>`
        : '<button id="close-btn" class="danger">차시 닫기</button>'}
    </div>
    <h3>생각 스파링 상대 · ${esc(s.sparringStyle || 'C')} ${SPARRING_STYLES[s.sparringStyle || 'C'][0]}</h3>
    <h3>동의 실험 시연</h3>
    <div class="checks">
      <label><input type="checkbox" id="syc" ${s.sycophant ? 'checked' : ''}> 맞장구 AI 켜기</label>
      <label><input type="checkbox" id="syc-rev" ${s.sycophantRevealed ? 'checked' : ''}> 학생 화면에 공개하기</label>
    </div>
    <details style="margin-top:12px"><summary><b>스파링 상대·주제·논제·모드 고치기</b></summary><form id="edit-form">${sessionFormHtml(s)}</form></details>`;
  const ob = $('#open-btn');
  if (ob) ob.onclick = async () => {
    try { await api('/api/t/sessions/open', { method: 'POST', body: { code: s.code, minutes: Number($('#open-min').value) } }); toast('차시를 열었습니다.'); loadSessions(); } catch (e) { toast(e.message); }
  };
  const cb = $('#close-btn');
  if (cb) cb.onclick = async () => {
    if (!confirm('차시를 닫을까요? 학생들은 더 이상 AI를 쓸 수 없습니다.')) return;
    try { await api('/api/t/sessions/close', { method: 'POST', body: { code: s.code } }); toast('차시를 닫았습니다.'); loadSessions(); } catch (e) { toast(e.message); }
  };
  $('#syc').onchange = (e) => api('/api/t/sessions/update', { method: 'POST', body: { code: s.code, sycophant: e.target.checked } }).then(() => { toast('저장했습니다.'); loadSessions(); }).catch((er) => toast(er.message));
  $('#syc-rev').onchange = (e) => api('/api/t/sessions/update', { method: 'POST', body: { code: s.code, sycophantRevealed: e.target.checked } }).then(() => { toast('저장했습니다.'); loadSessions(); }).catch((er) => toast(er.message));
  $('#edit-form').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/t/sessions/update', { method: 'POST', body: { code: s.code, ...readForm(e.target) } }); toast('저장했습니다.'); loadSessions(); } catch (er) { toast(er.message, 5000); }
  };
}

// ---------- 지문 ----------
async function loadPassages() {
  if (!needSession()) return;
  const s = sessions.find((x) => x.code === current);
  $('#gen-hint').textContent = s ? `주제: ${s.topic} · 오류 ${s.errorCount}개 · 환각 ${s.hallucination ? '켜짐' : '꺼짐'}` : '';
  try {
    const r = await api(`/api/t/passages?code=${current}`);
    $('#passage-list').innerHTML = r.passages.map(passageCard).join('') || '<div class="card hint">아직 만든 지문이 없습니다.</div>';
    bindPassages(r.passages);
  } catch (e) { toast(e.message); }
}

function passageCard(p) {
  return `<div class="card" data-pid="${p.id}">
    <div class="row" style="justify-content:space-between"><b>지문 #${p.id}</b>${p.status === 'approved' ? '<span class="badge open">학생에게 나가는 중</span>' : '<span class="badge ready">초안</span>'}</div>
    ${p.passage.map((s) => `<label>${s.n}번 문장</label><textarea data-sent="${s.n}">${esc(s.text)}</textarea>`).join('')}
    <h3>정답 (학생이 제출한 뒤에만 보입니다)</h3>
    ${p.key.answers.map((a, i) => `<div class="row"><span style="flex:0 0 60px">${a.n}번</span><input type="text" data-atype="${i}" value="${esc(a.type)}" style="flex:0 0 180px"><input type="text" data-awhy="${i}" value="${esc(a.why)}"></div>`).join('')}
    ${(p.key.hallucinations || []).map((h, i) => `<div class="row"><span style="flex:0 0 60px">${h.n}번</span><span style="flex:0 0 180px">환각</span><input type="text" data-hwhy="${i}" value="${esc(h.why_false)}"></div>`).join('')}
    <div class="row" style="margin-top:10px"><button data-approve="${p.id}">${p.status === 'approved' ? '고친 내용으로 다시 승인' : '이 지문으로 승인'}</button></div>
  </div>`;
}

function bindPassages(list) {
  document.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = async () => {
    const id = Number(b.dataset.approve);
    const p = list.find((x) => x.id === id);
    const card = document.querySelector(`[data-pid="${id}"]`);
    const passage = [...card.querySelectorAll('[data-sent]')].map((t) => ({ n: Number(t.dataset.sent), text: t.value }));
    const answers = p.key.answers.map((a, i) => ({ n: a.n, type: card.querySelector(`[data-atype="${i}"]`).value, why: card.querySelector(`[data-awhy="${i}"]`).value }));
    const hallucinations = (p.key.hallucinations || []).map((h, i) => ({ ...h, why_false: card.querySelector(`[data-hwhy="${i}"]`).value }));
    try {
      await api('/api/t/passages/approve', { method: 'POST', body: { id, passage, key: { answers, hallucinations } } });
      toast('승인했습니다. 학생 화면에 이 지문이 나갑니다.');
      loadPassages();
    } catch (e) { toast(e.message); }
  }));
}

$('#gen-btn').onclick = async () => {
  if (!needSession()) return;
  const b = $('#gen-btn');
  b.disabled = true;
  b.textContent = '만드는 중... (10~30초)';
  try { await api('/api/t/passages/generate', { method: 'POST', body: { code: current } }); loadPassages(); }
  catch (e) { toast(e.message, 5000); }
  finally { b.disabled = false; b.textContent = '새 지문 만들기'; }
};

// ---------- 현황판 ----------
async function loadDashboard() {
  if (!current) { $('#seats').innerHTML = '<div class="hint">차시를 고르세요.</div>'; return; }
  try {
    const r = await api(`/api/t/dashboard?code=${current}`);
    setPaused(r.paused);
    $('#dash-time').textContent = `${hhmm(Date.now())} 갱신 · 10초마다 자동 갱신`;
    const serious = r.alerts.filter((a) => /safety|profanity|ghostwrite|output_blocked|jailbreak/.test(a.flag));
    $('#alerts').innerHTML = serious.length
      ? `<div class="alerts"><b>확인이 필요한 기록 ${serious.length}건</b><ul>${serious.slice(0, 10)
          .map((a) => `<li>${hhmm(a.created_at)} · <b>${a.seat}번</b> · ${MODE_NAME[a.mode] || a.mode} ${flagBadges(a.flag)} <span class="hint">${esc(a.content.slice(0, 80))}</span></li>`)
          .join('')}</ul><span class="hint">위기 신호는 학교 위기 대응 절차에 따라 담임·상담교사에게 바로 알려 주세요.</span></div>`
      : '';
    $('#seats').innerHTML = r.seats.length
      ? r.seats.map((x) => {
          const st = x.stats;
          return `<div class="seat ${x.flags ? 'alert' : ''} ${x.connected ? '' : 'off'}">
            <div class="row" style="justify-content:space-between"><span class="no">${x.seat}</span>${x.flags ? `<span class="badge flag">경고 ${x.flags}</span>` : ''}</div>
            <div>${MODE_NAME[x.mode] || '대기'} · ${esc(x.stage || '')}</div>
            <div class="hint">AI ${x.requests}회 · ${x.lastAt ? hhmm(x.lastAt) : '-'}</div>
            ${st ? `<div class="hint">받아들임 ${st.accept} · 반박 ${st.rebut}${st.marked ? ` · AI 입장 바꿈 ${st.flips + st.partials}/${st.marked}` : ''}</div>` : ''}
            <div class="row" style="margin-top:6px"><button class="small ghost" data-rec="${x.seat}">기록</button>${x.connected ? `<button class="small ghost" data-rel="${x.seat}">학번 풀기</button>` : '<span class="hint">풀림</span>'}</div>
          </div>`;
        }).join('')
      : '<div class="hint">아직 접속한 학생이 없습니다.</div>';
    document.querySelectorAll('[data-rel]').forEach((b) => (b.onclick = async () => {
      if (!confirm(`학번 ${b.dataset.rel}의 기기 연결을 풀까요? 다른 기기에서 같은 학번으로 다시 들어올 수 있게 됩니다.`)) return;
      try { await api('/api/t/seat/release', { method: 'POST', body: { code: current, seat: b.dataset.rel } }); toast('학번을 풀었습니다.'); loadDashboard(); } catch (e) { toast(e.message); }
    }));
    document.querySelectorAll('[data-rec]').forEach((b) => (b.onclick = () => { $('#f-seat').value = b.dataset.rec; tab('records'); }));
  } catch (e) { toast(e.message); }
}

function setPaused(p) {
  paused = p;
  const b = $('#pause-btn');
  b.textContent = p ? 'AI 다시 켜기' : '모든 AI 일시정지';
  b.className = p ? 'small' : 'small danger';
}
$('#pause-btn').onclick = async () => {
  try { const r = await api('/api/t/pause', { method: 'POST', body: { paused: !paused } }); setPaused(r.paused); toast(r.paused ? 'AI를 멈췄습니다.' : 'AI를 다시 켰습니다.'); } catch (e) { toast(e.message); }
};

// ---------- 기록 ----------
async function loadRecords() {
  if (!current) { $('#record-rows').innerHTML = '<tr><td colspan="6" class="hint">차시를 고르세요.</td></tr>'; return; }
  const q = new URLSearchParams({ code: current });
  if ($('#f-seat').value) q.set('seat', $('#f-seat').value);
  if ($('#f-mode').value) q.set('mode', $('#f-mode').value);
  if ($('#f-flag').checked) q.set('flagged', '1');
  try {
    const r = await api(`/api/t/records?${q}`);
    $('#record-rows').innerHTML = r.messages.map((m) => {
      let content = m.content;
      if (m.mode === 'sparring' && m.role === 'ai') {
        try {
          const o = JSON.parse(m.content);
          content = `${(o.counters || []).map((c) => `반론 ${c.id}: ${c.text}`).join('\n')}\n${(o.questions || []).map((x) => `질문: ${x}`).join('\n')}${o.rebuttal_check ? `\n지난 반박 평가: ${o.rebuttal_check}` : ''}`;
        } catch {}
      }
      return `<tr><td>${m.seat}</td><td>${MODE_NAME[m.mode] || m.mode}</td><td class="msg-${m.role}">${{ student: '학생', ai: 'AI', system: '안내' }[m.role] || m.role}</td>
        <td class="pre">${esc(content)}</td><td>${flagBadges(m.flag)}</td><td>${hhmm(m.created_at)}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="hint">기록이 없습니다.</td></tr>';
  } catch (e) { toast(e.message); }
}
$('#f-go').onclick = loadRecords;

// ---------- 관리 ----------
async function loadManage() {
  try {
    const [u, s, c] = await Promise.all([api('/api/t/usage'), api('/api/t/settings'), api('/api/t/consents')]);
    const won = (usd) => `약 ${Math.round(usd * 1400).toLocaleString()}원 ($${usd.toFixed(2)})`;
    $('#usage').innerHTML = `<p>오늘 AI 호출 <b>${u.today.calls}</b> / ${u.dailyLimit}회 · ${won(u.today.usd)}</p>
      <p>지금까지 <b>${u.total.calls}</b>회 · ${won(u.total.usd)}</p>
      <p class="hint">추정치입니다(1달러 1,400원). 실제 청구액은 Anthropic 콘솔에서 확인하세요.</p>`;
    $('#s-model').value = s.sparringModel || '';
    $('#s-date').value = s.autoDeleteDate || '';
    setPaused(s.paused);
    $('#del-log').innerHTML = s.deletionLog.map((d) => `${new Date(d.deleted_at).toLocaleString('ko-KR')} · ${d.how === 'auto' ? '자동' : '수동'} · ${esc(d.summary)}`).join('<br>') || '없음';
    const on = new Set(c.consents.filter((x) => x.research).map((x) => x.seat));
    $('#consents').innerHTML = c.consents.map(x => x.seat)
      .map((n) => `<label><input type="checkbox" data-consent="${n}" ${on.has(n) ? 'checked' : ''}>${String(n).length === 5 ? n : `이전 ${n}번`}</label>`).join('') || '아직 입장한 학생이 없습니다.';
    document.querySelectorAll('[data-consent]').forEach((b) => (b.onchange = () =>
      api('/api/t/consents', { method: 'POST', body: { seat: b.dataset.consent, research: b.checked } }).catch((e) => { b.checked = !b.checked; toast(e.message); })));
  } catch (e) { toast(e.message); }
}
$('#s-save').onclick = async () => {
  try { await api('/api/t/settings', { method: 'POST', body: { sparringModel: $('#s-model').value, autoDeleteDate: $('#s-date').value } }); toast('설정을 저장했습니다.'); } catch (e) { toast(e.message); }
};
$('#export').onclick = async () => {
  try {
    const res = await api('/api/t/export', { raw: true });
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `생각스파링_기록_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (e) { toast(e.message); }
};
$('#del-btn').onclick = async () => {
  if ($('#del-confirm').value !== '전체 삭제') { toast("'전체 삭제'라고 정확히 입력하세요."); return; }
  if (!confirm('정말 모든 기록을 지울까요? 되돌릴 수 없습니다.')) return;
  try {
    const r = await api('/api/t/delete-all', { method: 'POST', body: { confirm: '전체 삭제' } });
    toast(`삭제했습니다: ${r.summary}`, 6000);
    $('#del-confirm').value = '';
    current = '';
    ss.del('t_code');
    loadSessions();
    loadManage();
  } catch (e) { toast(e.message); }
};

// ---------- 시작 ----------
async function start() {
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  try { await loadSessions(); } catch (e) { toast(e.message); }
}
if (ss.get('t_token')) start(); else showLogin();
