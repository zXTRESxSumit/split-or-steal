import { COUNTRIES, BLUFF_EMOTES, ROUND_POTS } from './data.js';
import { LANGUAGES, STRINGS, detectLanguage } from './i18n.js';

const KARMA_KEY = 'backstab_my_karma';
const COUNTRY_KEY = 'backstab_country';
const LANG_KEY = 'backstab_lang';
const ROUND_SECONDS = 15;

function detectBrowserCountry() {
  const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '').toLowerCase();
  const tzMap = [
    ['kolkata', 'IN'], ['calcutta', 'IN'],
    ['tokyo', 'JP'], ['seoul', 'KR'], ['singapore', 'SG'], ['jakarta', 'ID'],
    ['karachi', 'PK'], ['dubai', 'AE'], ['lagos', 'NG'],
    ['london', 'GB'], ['paris', 'FR'], ['berlin', 'DE'], ['amsterdam', 'NL'],
    ['rome', 'IT'], ['madrid', 'ES'], ['stockholm', 'SE'],
    ['sao_paulo', 'BR'], ['mexico_city', 'MX'], ['sydney', 'AU'], ['melbourne', 'AU'],
    ['toronto', 'CA'], ['vancouver', 'CA'],
    ['new_york', 'US'], ['chicago', 'US'], ['denver', 'US'], ['los_angeles', 'US'], ['america/', 'US'],
  ];
  for (const [hint, code] of tzMap) {
    if (tz.includes(hint)) return code;
  }
  const lang = navigator.language || '';
  const m = lang.match(/-([A-Za-z]{2})$/);
  if (m) {
    const code = m[1].toUpperCase();
    if (COUNTRIES.some((c) => c.code === code)) return code;
  }
  return 'US';
}

async function autoSelectCountry() {
  const saved = localStorage.getItem(COUNTRY_KEY);
  if (saved && COUNTRIES.some((c) => c.code === saved)) {
    state.countryCode = saved;
    return;
  }
  // 1) Try edge header from server (Cloudflare / Vercel / proxy)
  try {
    const res = await fetch('/api/region');
    if (res.ok) {
      const data = await res.json();
      if (data.countryCode && COUNTRIES.some((c) => c.code === data.countryCode)) {
        state.countryCode = data.countryCode;
        renderCountrySelect();
        renderBoards();
        return;
      }
    }
  } catch {}
  // 2) Fallback to browser timezone / locale
  state.countryCode = detectBrowserCountry();
  renderCountrySelect();
  renderBoards();
}

const state = {
  countries: COUNTRIES.map((c) => ({ ...c })),
  rivalries: [],
  countryCode: localStorage.getItem(COUNTRY_KEY) || detectBrowserCountry(),
  myKarma: JSON.parse(localStorage.getItem(KARMA_KEY) || '{"splits":0,"steals":0,"streak":[]}'),
  sortMode: 'steal', // 'steal' | 'trust'
  lang: detectLanguage(),
  mode: 'live', // 'live' (human vs human) | 'practice' (clearly labeled bot)
  roomCode: null,
  myRole: 'host',
  es: null,
  oppCountry: null,
  oppKarma: '',
  oppPersona: 'titfortat',
  round: 0,
  myScore: 0,
  oppScore: 0,
  history: [],
  myPick: null,
  timer: ROUND_SECONDS,
  timerId: null,
  oppBluffTimer: null,
  queueId: null,
  queueEs: null,
  lastResult: null,
};

const $ = (id) => document.getElementById(id);

function getCountry(code) {
  return state.countries.find((c) => c.code === code) || state.countries[0];
}

function stealPct(c) {
  const total = c.splits + c.steals;
  if (total === 0) return null;
  return Math.round((c.steals / total) * 100);
}

function showView(id) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  $(id).classList.add('active');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

function getMyKarmaLabel() {
  const total = state.myKarma.splits + state.myKarma.steals;
  if (total === 0) return '😇 New Player';
  const s = state.myKarma.streak || [];
  const lastSteals = s.slice(-3).filter((x) => x === 'steal').length;
  const lastSplits = s.slice(-3).filter((x) => x === 'split').length;
  if (s.length >= 3 && lastSteals === 3) return '🗡️ Stole last 3';
  if (s.length >= 3 && lastSplits === 3) return '😇 3 Splits in a row';
  return `${Math.round((state.myKarma.steals / total) * 100)}% Steal rate`;
}

function saveMyMove(move) {
  if (move === 'split') state.myKarma.splits += 1;
  else state.myKarma.steals += 1;
  state.myKarma.streak = [...(state.myKarma.streak || []), move].slice(-8);
  localStorage.setItem(KARMA_KEY, JSON.stringify(state.myKarma));
  updateKarmaLine();
}

function updateKarmaLine() {
  $('myKarmaLine').textContent = `Your Karma: ${getMyKarmaLabel()} · ${state.myKarma.splits} Splits / ${state.myKarma.steals} Steals`;
}

function renderCountrySelect() {
  const sel = $('countrySelect');
  sel.innerHTML = state.countries
    .map((c) => `<option value="${c.code}" ${c.code === state.countryCode ? 'selected' : ''}>${c.flag} ${c.name}</option>`)
    .join('');
  sel.onchange = () => {
    state.countryCode = sel.value;
    localStorage.setItem(COUNTRY_KEY, state.countryCode);
    renderBoards();
  };
}

function renderBoards() {
  const withData = state.countries.filter((c) => c.splits + c.steals > 0);
  const noData = state.countries.filter((c) => c.splits + c.steals === 0);
  withData.sort((a, b) =>
    state.sortMode === 'steal' ? stealPct(b) - stealPct(a) : stealPct(a) - stealPct(b)
  );
  const ordered = [...withData, ...noData];

  const toRow = (c, i) => {
    const sp = stealPct(c);
    const total = c.splits + c.steals;
    if (sp === null) {
      return `
        <div class="rank-row ${c.code === state.countryCode ? 'me' : ''}">
          <div class="r-num">—</div>
          <div class="r-name">${c.flag} ${c.name}</div>
          <div class="r-bar" style="background:rgba(246,243,235,0.12)"></div>
          <div class="r-pct" style="color:var(--dim)">No data</div>
        </div>
      `;
    }
    const val = state.sortMode === 'steal' ? sp : 100 - sp;
    const label = state.sortMode === 'steal' ? 'steal' : 'split';
    return `
      <div class="rank-row ${c.code === state.countryCode ? 'me' : ''}">
        <div class="r-num">#${i + 1}</div>
        <div class="r-name">${c.flag} ${c.name} <span style="color:var(--dim);font-size:0.75rem;font-weight:600">(${total})</span></div>
        <div class="r-bar"><div class="r-fill" style="width:${sp}%"></div></div>
        <div class="r-pct ${state.sortMode === 'steal' ? 'steal' : 'trust'}">${val}% ${label}</div>
      </div>
    `;
  };

  if (withData.length === 0) {
    const emptyMsg = `<div style="text-align:center;color:var(--dim);padding:18px 8px;font-size:0.9rem;font-weight:600">Fresh launch — <strong>0 matches played yet</strong>. Real country stats appear after the first human-vs-human match.</div>`;
    $('homeBoardList').innerHTML = emptyMsg;
    $('fullBoardList').innerHTML = ordered.map(toRow).join('');
  } else {
    $('homeBoardList').innerHTML = ordered.slice(0, 6).map(toRow).join('');
    $('fullBoardList').innerHTML = ordered.map(toRow).join('');
  }

  $('tabStealHome').classList.toggle('active', state.sortMode === 'steal');
  $('tabTrustHome').classList.toggle('active', state.sortMode === 'trust');
  $('tabStealFull').classList.toggle('active', state.sortMode === 'steal');
  $('tabTrustFull').classList.toggle('active', state.sortMode === 'trust');

  const rivTitle = `<div class="riv-title">Who Betrays Whom (Real Matches Only)</div>`;
  const rivHtml = state.rivalries.length
    ? rivTitle + state.rivalries.slice(0, 6).map((r) => {
      const a = getCountry(r.a);
      const b = getCountry(r.b);
      return `<div class="riv-row">${a.flag} <strong>${a.name}</strong> steals from ${b.flag} <strong>${b.name}</strong> <strong>${r.aStealsPct}%</strong> (${r.total} rounds)</div>`;
    }).join('')
    : `${rivTitle}<div class="riv-row">No real rivalries yet — play a live human match to put the first stat on the board.</div>`;

  $('homeRivalries').innerHTML = rivHtml;
  $('fullRivalries').innerHTML = rivHtml;
  updateKarmaLine();
}

async function fetchStats() {
  try {
    const res = await fetch('/api/countries');
    if (res.ok) {
      const data = await res.json();
      const list = Array.isArray(data) ? data : data.countries;
      if (Array.isArray(list) && list.length) {
        state.countries = state.countries.map((c) => {
          const hit = list.find((x) => x.code === c.code);
          return hit ? { ...c, splits: hit.splits, steals: hit.steals } : c;
        });
      }
      if (data && Array.isArray(data.rivalries)) state.rivalries = data.rivalries;
    }
  } catch {}
  renderBoards();
}

function clearAllTimers() {
  clearInterval(state.timerId);
  clearTimeout(state.oppBluffTimer);
  state.timerId = null;
  state.oppBluffTimer = null;
}

function closeConnections() {
  if (state.es) { state.es.close(); state.es = null; }
  if (state.queueEs) { state.queueEs.close(); state.queueEs = null; }
  if (state.queueId) {
    fetch('/api/queue/leave', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ queueId: state.queueId }),
    }).catch(() => {});
    state.queueId = null;
  }
}

function showBubble(side, text) {
  const el = side === 'me' ? $('bubbleMe') : $('bubbleOpp');
  el.textContent = text;
  el.hidden = false;
  setTimeout(() => { el.hidden = true; }, 2400);
}

function t() {
  return STRINGS[state.lang] || STRINGS.en;
}

function renderLangSelect() {
  const sel = $('langSelect');
  if (!sel) return;
  sel.innerHTML = LANGUAGES.map(
    (l) => `<option value="${l.code}" ${l.code === state.lang ? 'selected' : ''}>${l.label}</option>`
  ).join('');
  sel.onchange = () => {
    state.lang = sel.value;
    localStorage.setItem(LANG_KEY, state.lang);
    applyLanguage();
  };
}

function applyLanguage() {
  const s = t();
  document.documentElement.lang = state.lang;
  const set = (id, text) => { const el = $(id); if (el && text) el.textContent = text; };
  set('onlineLabel', s.online);
  set('btnBoard', s.boardBtn);
  set('heroEyebrow', s.eyebrow);
  set('heroSplit', s.splitWord);
  set('heroOr', s.orWord);
  set('heroSteal', s.stealWord);
  set('heroSub', s.subtitle);
  set('rule1Text', s.rule1);
  set('rule2Text', s.rule2);
  set('rule3Text', s.rule3);
  set('btnPlayRandom', s.playRandom);
  set('btnChallengeFriend', s.challengeFriend);
  set('homeBoardTitle', s.boardTitle);
  set('tabStealHome', s.tabSteal);
  set('tabTrustHome', s.tabTrust);
  set('tabStealFull', s.tabSteal);
  set('tabTrustFull', s.tabTrust);
  set('btnCancelQueue', s.cancel);
  set('btnBackHome', s.back);
  set('btnShareX', s.postX);
  set('btnSaveCard', s.savePng);
  set('btnPlayAgain', s.playAgain);
  set('btnViewBoardAfter', s.boardBtn);
  set('lockStatus', s.lockPrompt);
  const splitLbl = $('btnSplit')?.querySelector('.choice-label');
  const stealLbl = $('btnSteal')?.querySelector('.choice-label');
  if (splitLbl) splitLbl.textContent = s.splitWord;
  if (stealLbl) stealLbl.textContent = s.stealWord;
  const botBtn = $('btnPracticeBot');
  if (botBtn) botBtn.textContent = s.practiceBot;
  if ($('bluffRow')?.children.length) renderBluffButtons();
}

function renderBluffButtons() {
  const wrap = $('bluffRow');
  const localized = t().bluffs || {};
  wrap.innerHTML = BLUFF_EMOTES.map(
    (b) => `<button type="button" class="bluff-btn" data-id="${b.id}">${localized[b.id] || b.label}</button>`
  ).join('');
  wrap.querySelectorAll('.bluff-btn').forEach((btn) => {
    btn.onclick = () => {
      const emote = BLUFF_EMOTES.find((x) => x.id === btn.dataset.id);
      if (!emote) return;
      const label = localized[emote.id] || emote.label;
      showBubble('me', label);
      if (state.mode === 'live' && state.roomCode) {
        fetch(`/api/rooms/${state.roomCode}/bluff`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ side: state.myRole, text: label }),
        }).catch(() => {});
      }
    };
  });
}

// REAL human-only matchmaking queue (never silently fakes a bot!)
async function startRandomMatch() {
  clearAllTimers();
  closeConnections();
  $('inviteBox').hidden = true;
  $('queueTitle').textContent = 'Waiting for a real human…';
  $('queueSub').textContent = 'No fake bots here. Share a ?vs= link or wait for another player to join.';
  showView('viewQueue');

  // Show a Practice Bot button inside queue view if user wants solo testing
  let botBtn = document.getElementById('btnPracticeBot');
  if (!botBtn) {
    botBtn = document.createElement('button');
    botBtn.id = 'btnPracticeBot';
    botBtn.type = 'button';
    botBtn.className = 'btn btn-outline btn-sm';
    botBtn.style.marginTop = '10px';
    botBtn.style.marginRight = '8px';
    botBtn.textContent = 'Play Practice Bot (no stats saved)';
    botBtn.onclick = startPracticeBot;
    $('btnCancelQueue').parentNode.insertBefore(botBtn, $('btnCancelQueue'));
  }
  botBtn.hidden = false;

  try {
    const res = await fetch('/api/queue/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ countryCode: state.countryCode, karma: getMyKarmaLabel() }),
    });
    if (!res.ok) throw new Error();
    const data = await res.json();
    if (data.matched) {
      state.mode = 'live';
      state.roomCode = data.roomCode;
      state.myRole = data.role;
      state.oppKarma = data.oppKarma || '😇 New Player';
      connectSSE(data.roomCode);
      beginMatch(getCountry(data.oppCountry));
      return;
    }
    state.queueId = data.queueId;
    const es = new EventSource(`/api/queue/${encodeURIComponent(data.queueId)}/events`);
    state.queueEs = es;
    es.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'matched') {
        es.close();
        state.queueEs = null;
        state.queueId = null;
        state.mode = 'live';
        state.roomCode = msg.roomCode;
        state.myRole = msg.role;
        state.oppKarma = msg.oppKarma || '😇 New Player';
        connectSSE(msg.roomCode);
        beginMatch(getCountry(msg.oppCountry));
      }
    };
  } catch {
    toast('Matchmaking server unavailable.');
  }
}

function startPracticeBot() {
  clearAllTimers();
  closeConnections();
  state.mode = 'practice';
  const others = state.countries.filter((c) => c.code !== state.countryCode);
  const opp = others[Math.floor(Math.random() * others.length)];
  state.oppPersona = 'titfortat';
  state.oppKarma = '🤖 Practice Bot (Unranked)';
  beginMatch(opp);
}

async function startFriendMatch() {
  clearAllTimers();
  closeConnections();
  const botBtn = document.getElementById('btnPracticeBot');
  if (botBtn) botBtn.hidden = true;
  try {
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ countryCode: state.countryCode, karma: getMyKarmaLabel() }),
    });
    if (!res.ok) throw new Error();
    const data = await res.json();
    state.mode = 'live';
    state.roomCode = data.code;
    state.myRole = 'host';
    const url = `${window.location.origin}/?vs=${data.code}`;
    $('queueTitle').textContent = 'Send this link to a friend';
    $('queueSub').textContent = 'Real human 1v1 — live bluffs & simultaneous reveals.';
    $('inviteUrl').textContent = url;
    $('inviteBox').hidden = false;
    showView('viewQueue');
    history.replaceState({}, '', `/?vs=${data.code}`);
    connectSSE(data.code);
  } catch {
    toast('Could not create room.');
  }
}

async function joinFriendMatch(code) {
  closeConnections();
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ countryCode: state.countryCode, karma: getMyKarmaLabel() }),
    });
    if (!res.ok) {
      toast('Room expired or full.');
      return;
    }
    const data = await res.json();
    state.mode = 'live';
    state.roomCode = code;
    state.myRole = 'guest';
    state.oppKarma = data.hostKarma || '😇 New Player';
    connectSSE(code);
    beginMatch(getCountry(data.hostCountry));
  } catch {
    toast('Could not join room.');
  }
}

function connectSSE(code) {
  if (state.es) { state.es.close(); state.es = null; }
  const es = new EventSource(`/api/rooms/${encodeURIComponent(code)}/events`);
  state.es = es;
  es.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'start' && state.myRole === 'host') {
      state.oppKarma = msg.guestKarma || '😇 New Player';
      beginMatch(getCountry(msg.guestCountry));
    } else if (msg.type === 'bluff' && msg.side !== state.myRole) {
      showBubble('opp', msg.text);
    } else if (msg.type === 'reveal') {
      const myMove = state.myRole === 'host' ? msg.hostMove : msg.guestMove;
      const oppMove = state.myRole === 'host' ? msg.guestMove : msg.hostMove;
      resolveRound(myMove, oppMove);
    }
  };
}

function beginMatch(oppCountry) {
  clearAllTimers();
  state.oppCountry = oppCountry;
  state.round = 0;
  state.myScore = 0;
  state.oppScore = 0;
  state.history = [];

  const me = getCountry(state.countryCode);
  $('flagMe').textContent = me.flag;
  $('nameMe').textContent = me.name;
  $('karmaMe').textContent = getMyKarmaLabel();
  $('flagOpp').textContent = oppCountry.flag;
  $('nameOpp').textContent = state.mode === 'practice' ? `${oppCountry.name} (Bot)` : oppCountry.name;
  $('karmaOpp').textContent = state.oppKarma || '😇 New Player';
  $('grudgePill').hidden = true;
  $('scoreMe').textContent = '0';
  $('scoreOpp').textContent = '0';
  $('bubbleMe').hidden = true;
  $('bubbleOpp').hidden = true;
  renderBluffButtons();
  showView('viewArena');
  startRound();
}

function startRound() {
  clearAllTimers();
  if (state.round >= ROUND_POTS.length) {
    finishMatch();
    return;
  }
  const pot = ROUND_POTS[state.round];
  state.myPick = null;
  state.timer = ROUND_SECONDS;

  $('roundTag').textContent = `Round ${state.round + 1} of 3${state.mode === 'practice' ? ' · Practice' : ''}`;
  $('potValue').textContent = pot;
  $('arenaTimer').textContent = `${state.timer}s`;
  $('arenaTimer').classList.remove('urgent');
  $('splitSub').textContent = `Safe +${pot / 2}`;
  $('stealSub').textContent = `All +${pot} or 0`;
  $('btnSplit').disabled = false;
  $('btnSteal').disabled = false;
  $('btnSplit').classList.remove('picked');
  $('btnSteal').classList.remove('picked');
  $('actionRow').hidden = false;
  $('revealBanner').hidden = true;
  $('lockStatus').textContent = 'Tap a bluff above, then lock SPLIT or STEAL.';

  const oppStoleLast = state.history.length && state.history[state.history.length - 1].oppMove === 'steal';
  $('grudgePill').hidden = !oppStoleLast;

  if (state.mode === 'practice') {
    state.oppBluffTimer = setTimeout(() => {
      const b = BLUFF_EMOTES[Math.floor(Math.random() * BLUFF_EMOTES.length)];
      showBubble('opp', b.label);
    }, 1000 + Math.random() * 2000);
  }

  state.timerId = setInterval(() => {
    state.timer -= 1;
    $('arenaTimer').textContent = `${Math.max(0, state.timer)}s`;
    $('arenaTimer').classList.toggle('urgent', state.timer <= 3);
    if (state.timer <= 0) {
      clearInterval(state.timerId);
      if (!state.myPick) lockChoice('split');
    }
  }, 1000);
}

function aiPickMove() {
  const last = state.history[state.history.length - 1];
  if (!last) return Math.random() < 0.6 ? 'split' : 'steal';
  return last.myMove;
}

function lockChoice(move) {
  if (state.myPick) return;
  state.myPick = move;
  $('btnSplit').disabled = true;
  $('btnSteal').disabled = true;
  $(move === 'split' ? 'btnSplit' : 'btnSteal').classList.add('picked');
  $('lockStatus').textContent = `Locked ${move.toUpperCase()} — waiting for ${state.oppCountry.name}…`;

  if (state.mode === 'live' && state.roomCode) {
    fetch(`/api/rooms/${state.roomCode}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ side: state.myRole, move }),
    }).catch(() => {});
    return;
  }

  setTimeout(() => {
    resolveRound(move, aiPickMove());
  }, 550);
}

function resolveRound(myMove, oppMove) {
  clearAllTimers();
  const pot = ROUND_POTS[state.round];
  let myPts = 0;
  let oppPts = 0;
  let title = '';

  if (myMove === 'split' && oppMove === 'split') {
    myPts = pot / 2; oppPts = pot / 2; title = 'BOTH SPLIT!';
  } else if (myMove === 'steal' && oppMove === 'split') {
    myPts = pot; oppPts = 0; title = 'YOU ROBBED THEM!';
  } else if (myMove === 'split' && oppMove === 'steal') {
    myPts = 0; oppPts = pot; title = 'BACKSTABBED!';
  } else {
    myPts = 0; oppPts = 0; title = 'MUTUAL DESTRUCTION';
  }

  state.myScore += myPts;
  state.oppScore += oppPts;
  state.history.push({ round: state.round + 1, pot, myMove, oppMove, myPts, oppPts });

  if (state.mode === 'live') saveMyMove(myMove);

  $('scoreMe').textContent = state.myScore;
  $('scoreOpp').textContent = state.oppScore;
  $('actionRow').hidden = true;
  $('lockStatus').textContent = '';
  $('revMoves').textContent = `${myMove === 'split' ? '🤝' : '🗡'}  vs  ${oppMove === 'split' ? '🤝' : '🗡'}`;
  $('revTitle').textContent = title;
  $('revPts').textContent = `+${myPts} vs +${oppPts}`;
  $('revealBanner').hidden = false;

  state.round += 1;
  setTimeout(startRound, 1800);
}

function getVerdictBadge() {
  const mySteals = state.history.filter((h) => h.myMove === 'steal').length;
  const oppSteals = state.history.filter((h) => h.oppMove === 'steal').length;
  if (mySteals === 0 && oppSteals === 0) return 'PURE TRUST';
  if (mySteals === 3) return 'COLD-BLOODED';
  if (mySteals === 0 && oppSteals > 0) return 'HEARTBROKEN';
  if (state.history[0]?.oppMove === 'steal' && state.history[1]?.myMove === 'steal') return 'REVENGE ARC';
  if (mySteals >= 2 && oppSteals >= 2) return 'MUTUAL CHAOS';
  return 'MIND GAMES';
}

function finishMatch() {
  clearAllTimers();
  closeConnections();
  const me = getCountry(state.countryCode);
  const opp = state.oppCountry;
  const won = state.myScore > state.oppScore;
  const draw = state.myScore === state.oppScore;
  const badge = getVerdictBadge();
  const trailLines = state.history
    .map((h) => `R${h.round} (${h.pot}): ${h.myMove === 'split' ? '🤝' : '🗡'} vs ${h.oppMove === 'split' ? '🤝' : '🗡'}`)
    .join('<br>');

  $('resBadge').textContent = state.mode === 'practice' ? `PRACTICE BOT · ${badge}` : badge;
  $('resHeadline').textContent = draw ? 'Dead tie.' : (won ? 'You won.' : 'You got cooked.');
  $('resMeLabel').textContent = `${me.flag} ${me.name}`;
  $('resScores').textContent = `${state.myScore} – ${state.oppScore}`;
  $('resOppLabel').textContent = `${state.mode === 'practice' ? `${opp.name} (Bot)` : opp.name} ${opp.flag}`;
  $('resRounds').innerHTML = trailLines;

  if (state.mode === 'practice') {
    $('resCountryLine').textContent = 'Practice bot match — global country stats were NOT changed.';
  } else {
    fetchStats().then(() => {
      const updated = getCountry(me.code);
      const sp = stealPct(updated);
      $('resCountryLine').textContent = sp === null
        ? 'Stats saved!'
        : `${updated.flag} ${updated.name} steals ${sp}% of the time (${updated.splits + updated.steals} real rounds).`;
    });
  }

  state.lastResult = { me, opp, won, draw, badge };
  showView('viewResult');
}

function drawCard() {
  const r = state.lastResult;
  if (!r) return null;
  const canvas = $('shareCanvas');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0c0d0e';
  ctx.fillRect(0, 0, 1200, 630);
  ctx.strokeStyle = 'rgba(255,69,58,0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, 1128, 558);

  ctx.fillStyle = '#f4c542';
  ctx.font = 'bold 28px Inter, sans-serif';
  ctx.fillText(`SPLIT OR STEAL  ·  COUNTRY VS COUNTRY  ·  ${r.badge}`, 74, 102);

  ctx.fillStyle = '#f6f3eb';
  ctx.font = 'bold 72px Georgia, serif';
  ctx.fillText(r.draw ? 'Dead tie.' : (r.won ? 'You won.' : 'Backstabbed.'), 74, 210);

  ctx.font = 'bold 54px Inter, sans-serif';
  ctx.fillStyle = '#f4c542';
  ctx.fillText(`${r.me.flag} ${r.me.name}  ${state.myScore} – ${state.oppScore}  ${r.opp.name} ${r.opp.flag}`, 74, 315);

  ctx.font = 'bold 34px Inter, sans-serif';
  ctx.fillStyle = '#f6f3eb';
  let y = 400;
  for (const h of state.history) {
    ctx.fillText(`R${h.round} (${h.pot} pot):  ${h.myMove === 'split' ? 'SPLIT' : 'STEAL'}  vs  ${h.oppMove === 'split' ? 'SPLIT' : 'STEAL'}`, 74, y);
    y += 48;
  }

  ctx.fillStyle = '#9e9b93';
  ctx.font = '600 24px Inter, sans-serif';
  const sp = stealPct(r.me);
  ctx.fillText(sp === null ? 'Split or Steal — Country vs. Country' : `${r.me.name} steals ${sp}% of the time`, 74, 556);
  return canvas;
}

function wire() {
  $('btnHome').onclick = () => { clearAllTimers(); closeConnections(); fetchStats(); showView('viewHome'); };
  $('btnBackHome').onclick = () => { fetchStats(); showView('viewHome'); };
  $('btnBoard').onclick = () => { fetchStats(); showView('viewBoard'); };
  $('btnViewBoardAfter').onclick = () => { fetchStats(); showView('viewBoard'); };

  $('tabStealHome').onclick = () => { state.sortMode = 'steal'; renderBoards(); };
  $('tabTrustHome').onclick = () => { state.sortMode = 'trust'; renderBoards(); };
  $('tabStealFull').onclick = () => { state.sortMode = 'steal'; renderBoards(); };
  $('tabTrustFull').onclick = () => { state.sortMode = 'trust'; renderBoards(); };

  $('btnPlayRandom').onclick = startRandomMatch;
  $('btnPlayAgain').onclick = startRandomMatch;
  $('btnChallengeFriend').onclick = startFriendMatch;
  $('btnCancelQueue').onclick = () => { clearAllTimers(); closeConnections(); showView('viewHome'); };
  $('btnCopyInvite').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('inviteUrl').textContent);
      toast('Copied ?vs= link!');
    } catch { toast('Copy link manually.'); }
  };

  $('btnSplit').onclick = () => lockChoice('split');
  $('btnSteal').onclick = () => lockChoice('steal');

  $('btnShareX').onclick = () => {
    const r = state.lastResult;
    if (!r) return;
    const rounds = state.history
      .map((h) => `R${h.round}: ${h.myMove === 'split' ? '🤝' : '🗡'} vs ${h.oppMove === 'split' ? '🤝' : '🗡'}`)
      .join(' · ');
    const text = `SPLIT OR STEAL: ${r.me.flag} ${r.me.name} ${state.myScore}–${state.oppScore} ${r.opp.name} ${r.opp.flag} [${r.badge}]\n${rounds}`;
    window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };

  $('btnSaveCard').onclick = () => {
    const canvas = drawCard();
    if (!canvas) return;
    const a = document.createElement('a');
    a.download = `split-or-steal-${state.myScore}-${state.oppScore}.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
    toast('Card PNG saved!');
  };
}

function connectPresence() {
  try {
    const es = new EventSource('/api/presence');
    es.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      const el = $('onlineCount');
      if (el && typeof msg.online === 'number') {
        el.textContent = Math.max(1, msg.online).toLocaleString();
      }
    };
  } catch {}
}

function init() {
  renderLangSelect();
  renderCountrySelect();
  applyLanguage();
  renderBoards();
  wire();
  fetchStats();
  autoSelectCountry();
  connectPresence();

  const vs = new URLSearchParams(window.location.search).get('vs');
  if (vs) joinFriendMatch(vs);
}

init();
