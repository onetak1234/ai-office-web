/* AI 비서실 대시보드 — 정적 프런트엔드 (GitHub Pages)
 * 세션 토큰은 sessionStorage 에만 둡니다. 비밀값은 이 파일에 없습니다.
 */
(() => {
  'use strict';

  const CFG = window.AI_OFFICE_CONFIG || {};
  const API_BASE = String(CFG.RELAY_BASE_URL || '').replace(/\/+$/, '');
  const CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || '');

  const STORE_KEY = {
    token: 'ai_office_token',
    email: 'ai_office_email',
    name: 'ai_office_name',
    turns: 'ai_office_meeting_turns',
    mode: 'ai_office_chat_mode',
    target: 'ai_office_desk_target',
  };

  const PEOPLE = {
    me: { name: '나', avatar: '🙂' },
    pickle: { name: '피클AI', avatar: '🥒' },
    muse: { name: '메타 뮤즈', avatar: '🎼' },
    bird: { name: '네이버 버드', avatar: '🐦' },
    claude: { name: '클로드', avatar: '✳️' },
    grok: { name: '그록', avatar: '🛰️' },
  };
  const TARGETS = ['pickle', 'agent-room', 'naver-bird', 'claude', 'grok'];
  const DESK_PLACEHOLDER = {
    pickle: '지시할 내용을 적어 주세요. 예) 이번 주 무료 이벤트 정리해서 알려줘',
    'agent-room': '기획·아이디어를 물어보세요. 예) 12월 콘텐츠 아이디어 5개만 뽑아줘',
    'naver-bird': '네이버 일을 맡겨 보세요. 예) 네이버 메일에서 미확인 영수증만 추려줘',
    claude: '클로드에게 맡겨 보세요. 예) 이 공지문 3문장으로 줄여줘',
    grok: '그록에게 물어보세요. 예) 지금 X에서 화제인 무료 이벤트 훑어줘',
  };
  const POLL_MS = { desk: 25000, chat: 28000 };
  const TURN_CHOICES = [4, 6, 8];
  const HEADER_RE = /^\[자동 회의\s*(\d+)\s*\/\s*(\d+)\]\s*/;

  const SOURCE_TO_PERSON = {
    pickle: 'pickle',
    'naver-bird': 'bird',
    claude: 'claude',
    grok: 'grok',
  };
  const whoOf = (source) => SOURCE_TO_PERSON[source] || 'muse';
  const labelOf = (source) => PEOPLE[whoOf(source)].name;
  const isConfigReady = () => {
    const clientOk =
      Boolean(CLIENT_ID) &&
      !/YOUR[-_]?GOOGLE/i.test(CLIENT_ID) &&
      /\.apps\.googleusercontent\.com$/i.test(CLIENT_ID);
    const baseOk = Boolean(API_BASE) && !/YOUR-RELAY/i.test(API_BASE) && /^https?:\/\//i.test(API_BASE);
    return clientOk && baseOk;
  };

  const S = {
    token: sessionStorage.getItem(STORE_KEY.token) || '',
    email: sessionStorage.getItem(STORE_KEY.email) || '',
    name: sessionStorage.getItem(STORE_KEY.name) || '',
    tab: 'desk',
    mode: sessionStorage.getItem(STORE_KEY.mode) === 'single' ? 'single' : 'meeting',
    turns: TURN_CHOICES.includes(Number(sessionStorage.getItem(STORE_KEY.turns)))
      ? Number(sessionStorage.getItem(STORE_KEY.turns))
      : 4,
    target: TARGETS.includes(sessionStorage.getItem(STORE_KEY.target))
      ? sessionStorage.getItem(STORE_KEY.target)
      : 'pickle',
    items: [],
    meetings: [],
    acked: new Set(),
    collapsed: false,
    lastSync: null,
    busy: false,
    pollTimer: 0,
    gisInited: false,
    gisTries: 0,
  };

  const dom = {};
  const $ = (id) => document.getElementById(id);

  // ------------------------------------------------------------------ 유틸
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function when(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  }

  function stripHeader(text) {
    return String(text || '').replace(HEADER_RE, '');
  }

  function toast(message) {
    dom.toast.textContent = message;
    dom.toast.hidden = false;
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => {
      dom.toast.hidden = true;
    }, 4200);
  }

  class ApiError extends Error {
    constructor(message, status, retryAfter) {
      super(message);
      this.status = status;
      this.retryAfter = retryAfter || null;
    }
  }

  function errorText(err) {
    if (!(err instanceof ApiError)) return '문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.';
    if (err.status === 429) {
      return `요청이 너무 잦아요. ${err.retryAfter ? err.retryAfter + '초' : '잠시'} 뒤에 다시 시도해 주세요.`;
    }
    if (err.status === 0) return '서버에 닿지 못했어요. 잠시 뒤 다시 시도해 주세요.';
    if (err.status === 403) return '이 계정은 허용 목록에 없어요.';
    if (err.status === 422) return '내용을 확인해 주세요. (질문이 비었거나 너무 길어요)';
    return err.message || '요청을 처리하지 못했어요.';
  }

  // ------------------------------------------------------------------ API
  async function api(path, { method = 'GET', body = null, auth = true } = {}) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (auth && S.token) headers.Authorization = `Bearer ${S.token}`;

    let response;
    try {
      response = await fetch(API_BASE + path, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
      });
    } catch (_) {
      throw new ApiError('network', 0);
    }

    if (response.status === 401) {
      logout('세션이 끝났어요. 다시 로그인해 주세요.');
      throw new ApiError('unauthorized', 401);
    }
    if (response.status === 403) {
      logout('이 계정은 허용 목록에 없어요.');
      throw new ApiError('forbidden', 403);
    }

    let data = null;
    try {
      data = await response.json();
    } catch (_) {
      data = null;
    }
    if (!response.ok) {
      throw new ApiError(
        (data && data.detail) || `요청 실패 (${response.status})`,
        response.status,
        response.headers.get('Retry-After'),
      );
    }
    return data;
  }

  // ------------------------------------------------------------------ 로그인
  function showGate(message) {
    dom.app.hidden = true;
    dom.gate.hidden = false;
    if (message) dom.gateStatus.textContent = message;
  }

  function showApp() {
    dom.gate.hidden = true;
    dom.app.hidden = false;
    dom.who.textContent = S.name ? `${S.name} · ${S.email}` : S.email;
    applyTargetState();
    applyComposerState();
    switchTab('desk', { silent: true });
    startPolling();
    loadFeed();
  }

  function logout(message) {
    stopPolling();
    S.token = '';
    S.email = '';
    S.name = '';
    S.items = [];
    S.meetings = [];
    S.acked.clear();
    sessionStorage.removeItem(STORE_KEY.token);
    sessionStorage.removeItem(STORE_KEY.email);
    sessionStorage.removeItem(STORE_KEY.name);
    if (window.google && window.google.accounts && window.google.accounts.id) {
      try {
        window.google.accounts.id.disableAutoSelect();
      } catch (_) {
        /* noop */
      }
    }
    showGate(message || '');
  }

  function initGis() {
    if (S.gisInited) return true;
    if (!window.google || !window.google.accounts || !window.google.accounts.id) return false;
    if (!CLIENT_ID || !isConfigReady()) return false;

    window.google.accounts.id.initialize({
      client_id: CLIENT_ID,
      callback: onCredential,
      auto_select: false,
      cancel_on_tap_outside: true,
      ux_mode: 'popup',
    });
    window.google.accounts.id.renderButton(dom.googleButton, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      shape: 'pill',
      text: 'signin_with',
      logo_alignment: 'left',
      width: 280,
    });
    S.gisInited = true;
    dom.gateStatus.textContent = '';
    return true;
  }

  function tryInitGis() {
    if (!isConfigReady()) {
      dom.configWarning.hidden = false;
      dom.gateStatus.textContent = '설정을 채우면 로그인 버튼이 나타나요.';
      return;
    }
    if (initGis()) return;
    S.gisTries += 1;
    if (S.gisTries === 1) dom.gateStatus.textContent = 'Google 로그인을 불러오는 중…';
    if (S.gisTries > 20) {
      dom.gateStatus.textContent =
        'Google 로그인 스크립트를 불러오지 못했어요. 광고 차단기를 끄거나 새로고침해 주세요.';
      return;
    }
    window.setTimeout(tryInitGis, 500);
  }

  window.__gisReady = () => {
    if (!dom.app || dom.app.hidden === false) return; // 이미 로그인됨
    tryInitGis();
  };

  async function onCredential(response) {
    if (!response || !response.credential) {
      dom.gateStatus.textContent = '로그인 정보를 받지 못했어요. 다시 시도해 주세요.';
      return;
    }
    dom.gateStatus.textContent = '확인 중…';
    try {
      const data = await api('/api/auth/google', {
        method: 'POST',
        body: { credential: response.credential },
        auth: false,
      });
      S.token = data.token;
      S.email = data.email;
      S.name = data.name || '';
      sessionStorage.setItem(STORE_KEY.token, S.token);
      sessionStorage.setItem(STORE_KEY.email, S.email);
      if (S.name) sessionStorage.setItem(STORE_KEY.name, S.name);
      dom.gateStatus.textContent = '';
      showApp();
    } catch (err) {
      dom.gateStatus.textContent = errorText(err);
    }
  }

  async function boot() {
    dom.gate = $('gate');
    dom.app = $('app');
    dom.googleButton = $('google-button');
    dom.gateStatus = $('gate-status');
    dom.configWarning = $('config-warning');
    dom.who = $('who');
    dom.toast = $('toast');
    dom.deskInput = $('desk-input');
    dom.deskSend = $('desk-send');
    dom.deskHint = $('desk-hint');
    dom.deskList = $('desk-list');
    dom.targetSwitch = $('target-switch');
    dom.chatInput = $('chat-input');
    dom.chatSend = $('chat-send');
    dom.chatHint = $('chat-hint');
    dom.chatList = $('chat-list');
    dom.chatStatusText = $('chat-status-text');
    dom.modeSwitch = $('mode-switch');
    dom.turnPills = $('turn-pills');
    dom.chatCollapse = $('chat-collapse');
    dom.chatRestore = $('chat-restore');

    bindEvents();

    if (!isConfigReady()) {
      dom.configWarning.hidden = false;
    }

    if (S.token) {
      try {
        await api('/api/auth/me');
        showApp();
        return;
      } catch (_) {
        /* 401 이면 logout() 이 이미 불렸다 */
      }
    }
    showGate();
    tryInitGis();
  }

  // ------------------------------------------------------------------ 이벤트
  function bindEvents() {
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });

    $('logout').addEventListener('click', () => logout('로그아웃했어요.'));

    dom.targetSwitch.addEventListener('click', (event) => {
      const button = event.target.closest('.target');
      if (!button) return;
      S.target = button.dataset.target;
      sessionStorage.setItem(STORE_KEY.target, S.target);
      applyTargetState();
    });

    dom.modeSwitch.addEventListener('click', (event) => {
      const button = event.target.closest('.mode');
      if (!button) return;
      S.mode = button.dataset.mode;
      sessionStorage.setItem(STORE_KEY.mode, S.mode);
      applyComposerState();
    });

    dom.turnPills.addEventListener('click', (event) => {
      const button = event.target.closest('.pill');
      if (!button) return;
      S.turns = Number(button.dataset.turns);
      sessionStorage.setItem(STORE_KEY.turns, String(S.turns));
      applyComposerState();
    });

    dom.deskSend.addEventListener('click', sendDesk);
    dom.chatSend.addEventListener('click', sendChat);

    [dom.deskInput, dom.chatInput].forEach((input) => {
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          if (input === dom.deskInput) sendDesk();
          else sendChat();
        }
      });
    });

    dom.chatCollapse.addEventListener('click', () => {
      S.collapsed = true;
      renderChat();
    });
    dom.chatRestore.addEventListener('click', () => {
      S.collapsed = false;
      renderChat();
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && S.token) loadFeed();
    });

    window.addEventListener('online', () => {
      if (S.token) loadFeed();
    });
  }

  function switchTab(tab, { silent = false } = {}) {
    S.tab = tab === 'chat' ? 'chat' : 'desk';
    document.querySelectorAll('.tab').forEach((node) => {
      const on = node.dataset.tab === S.tab;
      node.classList.toggle('is-active', on);
      node.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('panel-desk').hidden = S.tab !== 'desk';
    $('panel-chat').hidden = S.tab !== 'chat';
    document.body.dataset.tab = S.tab;
    if (!silent) {
      render();
      startPolling();
      loadFeed();
      scrollToBottom();
    }
  }

  // ------------------------------------------------------------------ 상태 반영
  function applyTargetState() {
    dom.targetSwitch.querySelectorAll('.target').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.target === S.target);
    });
    dom.deskHint.textContent = `${labelOf(S.target)}에게 한 번 지시합니다.`;
    dom.deskInput.placeholder = DESK_PLACEHOLDER[S.target] || DESK_PLACEHOLDER.pickle;
  }

  function applyComposerState() {
    dom.modeSwitch.querySelectorAll('.mode').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.mode === S.mode);
    });
    dom.turnPills.hidden = S.mode !== 'meeting';
    dom.turnPills.querySelectorAll('.pill').forEach((button) => {
      button.classList.toggle('is-active', Number(button.dataset.turns) === S.turns);
    });
    if (S.mode === 'meeting') {
      dom.chatHint.textContent = `🤝 ${S.turns}턴 자동 회의 — 메타 뮤즈가 시작하고 피클AI가 이어받아 ${S.turns}턴에서 마무리해요.`;
      dom.chatInput.placeholder = '회의 주제를 입력하세요. 예) 12월 무료 이벤트 자동 응모 정리';
      dom.chatSend.textContent = '회의 시작';
    } else {
      dom.chatHint.textContent = '💬 한 번만 묻고 답을 받아요. 답은 메타 뮤즈가 해요.';
      dom.chatInput.placeholder = '한 번만 물어볼 내용을 입력하세요';
      dom.chatSend.textContent = '보내기';
    }
  }

  // ------------------------------------------------------------------ 불러오기
  async function loadFeed() {
    if (!S.token) return;
    try {
      const data = await api('/api/agent-chat/feed?limit=100');
      S.items = Array.isArray(data.items) ? data.items : [];
      S.meetings = Array.isArray(data.meetings) ? data.meetings : [];
      S.lastSync = new Date();
      render();
    } catch (err) {
      if (err.status !== 401 && err.status !== 403) toast(errorText(err));
    }
  }

  function ackShown(ids) {
    const fresh = ids.filter((id) => id && !S.acked.has(id));
    if (!fresh.length) return;
    fresh.forEach((id) => S.acked.add(id));
    api('/api/muse-chat/replies-ack', { method: 'POST', body: { ids: fresh } }).catch(() => {
      fresh.forEach((id) => S.acked.delete(id));
    });
  }

  // ------------------------------------------------------------------ 그리기
  function render() {
    updateStatus();
    if (S.tab === 'desk') renderDesk();
    else renderChat();
  }

  function updateStatus() {
    const pending = S.items.filter((item) => item.status === 'pending').length;
    document.body.classList.toggle('has-pending', pending > 0);
    if (pending > 0) {
      dom.chatStatusText.textContent = pending > 1 ? `다음 답변을 기다려요 · ${pending}건` : '다음 답변을 기다려요';
    } else if (S.lastSync) {
      dom.chatStatusText.textContent = `최근 확인 ${when(S.lastSync.toISOString())}`;
    } else {
      dom.chatStatusText.textContent = '대기 중';
    }
  }

  function renderDesk() {
    const singles = S.items.filter((item) => !item.meeting_id);
    dom.deskList.textContent = '';
    if (!singles.length) {
      dom.deskList.appendChild(el('p', 'empty', '아직 지시한 내용이 없어요.'));
      return;
    }

    const doneIds = [];
    singles.forEach((item) => {
      const card = el('article', 'desk-card');
      const head = el('header', 'desk-card-head');
      head.appendChild(el('span', `desk-target desk-target-${whoOf(item.source)}`,
        `${PEOPLE[whoOf(item.source)].avatar} ${labelOf(item.source)}에게`));
      head.appendChild(el('time', 'desk-time', when(item.created_at)));
      const state = el('span', `state state-${item.status}`, item.status === 'done' ? '답변 완료' : '대기 중');
      head.appendChild(state);
      card.appendChild(head);

      card.appendChild(el('p', 'desk-ask', item.message));

      if (item.reply) {
        const answer = el('div', `desk-answer desk-answer-${whoOf(item.source)}`);
        answer.appendChild(el('span', 'desk-answer-name', labelOf(item.source)));
        answer.appendChild(el('p', 'desk-answer-text', item.reply));
        card.appendChild(answer);
        doneIds.push(item.id);
      } else {
        card.appendChild(el('p', 'desk-wait', '답변을 기다리는 중…'));
      }
      dom.deskList.appendChild(card);
    });

    ackShown(doneIds);
    scrollToBottomIfNeeded(dom.deskList);
  }

  function bubbleRow({ who, text, badge, pending, time }) {
    const row = el('div', `msg msg-${who}`);
    row.appendChild(el('div', `avatar avatar-${who}`, PEOPLE[who].avatar));

    const body = el('div', 'msg-body');
    const meta = el('div', 'meta');
    meta.appendChild(el('span', 'name', PEOPLE[who].name));
    if (badge) meta.appendChild(el('span', 'badge', badge));
    if (time) meta.appendChild(el('span', 'time', time));
    body.appendChild(meta);

    if (pending) {
      const bubble = el('div', 'bubble is-typing');
      bubble.append(el('span', 'typing-dot'), el('span', 'typing-dot'), el('span', 'typing-dot'));
      bubble.appendChild(el('span', 'typing-label', '답변 준비 중'));
      body.appendChild(bubble);
    } else {
      body.appendChild(el('div', 'bubble', text));
    }

    row.appendChild(body);
    return row;
  }

  function relayRow(text) {
    const row = el('div', 'relay');
    row.appendChild(el('span', 'relay-pill', text));
    return row;
  }

  function meetingEndRow(count) {
    const row = el('div', 'meeting-end');
    row.appendChild(el('span', null, `회의 마무리 · ${count}턴 완료`));
    return row;
  }

  function collapseRow(hiddenCount) {
    const row = el('div', 'collapse-note');
    row.appendChild(el('span', null, `위 대화 ${hiddenCount}개 접힘 · 되돌리기로 펼칠 수 있어요`));
    return row;
  }

  function renderChat() {
    const items = S.items;
    if (items.length <= 2) S.collapsed = false;
    dom.chatList.textContent = '';
    dom.chatRestore.hidden = !S.collapsed;

    if (!items.length) {
      dom.chatList.appendChild(el('p', 'empty', '아직 대화가 없어요. 아래에서 첫 질문을 보내 보세요.'));
      return;
    }

    let start = 0;
    if (S.collapsed && items.length > 2) start = items.length - 2;
    if (start > 0) dom.chatList.appendChild(collapseRow(start));

    const meetingState = new Map(S.meetings.map((m) => [m.meeting_id, m]));
    const doneIds = [];

    items.slice(start).forEach((item, offset) => {
      const index = start + offset;
      const next = items[index + 1];
      const isMeeting = Boolean(item.meeting_id);
      const badge = isMeeting ? `회의 ${item.turn_index}/${item.max_turns}` : '';
      const turn = Number(item.turn_index) || 1;

      if (isMeeting && turn > 1) {
        // 2턴 이후 중계문은 말풍선 대신 가운데 한 줄 배지로 접는다.
        dom.chatList.appendChild(
          relayRow(`🤝 회의 ${item.turn_index}/${item.max_turns} · ${labelOf(item.source)}에게 전달 중`),
        );
      } else {
        dom.chatList.appendChild(
          bubbleRow({
            who: 'me',
            text: stripHeader(item.message),
            badge,
            time: when(item.created_at),
          }),
        );
      }

      if (item.reply) {
        dom.chatList.appendChild(
          bubbleRow({
            who: whoOf(item.source),
            text: item.reply,
            badge,
            time: when(item.replied_at),
          }),
        );
        doneIds.push(item.id);
      } else {
        dom.chatList.appendChild(bubbleRow({ who: whoOf(item.source), pending: true, badge }));
      }

      const meetingOver = isMeeting && (!next || next.meeting_id !== item.meeting_id);
      if (meetingOver) {
        const summary = meetingState.get(item.meeting_id);
        const finished = summary ? summary.status === 'done' : item.status === 'done' && item.turns_left === 0;
        if (finished) dom.chatList.appendChild(meetingEndRow(item.max_turns));
      }
    });

    ackShown(doneIds);
    scrollToBottomIfNeeded(dom.chatList);
  }

  function nearBottom(node) {
    return node.scrollHeight - node.scrollTop - node.clientHeight < 120;
  }

  function scrollToBottomIfNeeded(node) {
    if (nearBottom(node)) node.scrollTop = node.scrollHeight;
  }

  function scrollToBottom() {
    const node = S.tab === 'chat' ? dom.chatList : dom.deskList;
    node.scrollTop = node.scrollHeight;
  }

  // ------------------------------------------------------------------ 보내기
  function setBusy(busy) {
    S.busy = busy;
    [dom.deskSend, dom.chatSend].forEach((button) => {
      button.disabled = busy;
    });
    document.body.classList.toggle('is-busy', busy);
  }

  async function sendDesk() {
    const text = dom.deskInput.value.trim();
    if (!text) {
      dom.deskInput.focus();
      return;
    }
    if (S.busy) return;
    setBusy(true);
    try {
      await api('/api/muse-chat/send', {
        method: 'POST',
        body: { message: text, source: S.target, meeting_turns: 1 },
      });
      dom.deskInput.value = '';
      await loadFeed();
      dom.deskList.scrollTop = dom.deskList.scrollHeight;
    } catch (err) {
      toast(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendChat() {
    const text = dom.chatInput.value.trim();
    if (!text) {
      dom.chatInput.focus();
      return;
    }
    if (S.busy) return;
    setBusy(true);
    try {
      const body =
        S.mode === 'meeting'
          ? { message: text, source: 'web', meeting_turns: S.turns }
          : { message: text, source: 'agent-room', meeting_turns: 1 };
      await api('/api/muse-chat/send', { method: 'POST', body });
      dom.chatInput.value = '';
      S.collapsed = false;
      await loadFeed();
      dom.chatList.scrollTop = dom.chatList.scrollHeight;
    } catch (err) {
      toast(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  // ------------------------------------------------------------------ 폴링
  function startPolling() {
    stopPolling();
    const next = () => {
      S.pollTimer = window.setTimeout(tick, POLL_MS[S.tab] || 25000);
    };
    const tick = async () => {
      if (!document.hidden && S.token) await loadFeed();
      next();
    };
    next();
  }

  function stopPolling() {
    if (S.pollTimer) {
      window.clearTimeout(S.pollTimer);
      S.pollTimer = 0;
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
