/* 班次看板 · 看板与配置逻辑 */
(function () {
  'use strict';

  const SB = window.ShiftBoard;
  const $ = (id) => document.getElementById(id);
  const isPanel = window.parent !== window;
  /* 配置页「实时预览」里嵌入的看板：只显示，不写库 */
  const isPreview = isPanel && /(^|[?&])preview=1(&|$)/.test(location.search);
  const PREVIEW_W = 1180, PREVIEW_H = 800;
  let lastMigReport = null;
  let migExpanded = false;
  /* 外层可调用的迁移报告渲染（bind 内赋值），解决「导入后报告只显示一次、重开就没了」 */
  let renderMigReport = function () {};
  async function loadLastMigReport() {
    try {
      if (chrome && chrome.storage && chrome.storage.local) {
        const r = await chrome.storage.local.get('shiftboard_last_mig');
        if (r && r.shiftboard_last_mig) lastMigReport = r.shiftboard_last_mig;
      } else if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem('shiftboard_last_mig');
        if (raw) lastMigReport = JSON.parse(raw);
      }
    } catch (e) {}
  }
  async function saveLastMigReport(report) {
    lastMigReport = report;
    try {
      if (chrome && chrome.storage && chrome.storage.local) {
        await chrome.storage.local.set({ shiftboard_last_mig: report });
      } else if (typeof localStorage !== 'undefined') {
        localStorage.setItem('shiftboard_last_mig', JSON.stringify(report));
      }
    } catch (e) {}
  }

  let state = null;
  let view = 'board';
  let timer = null;
  let animateProgressOnNextUpdate = false;
  let progressAnimationToken = 0;
  let progressAnimationUntil = 0;
  let calendarSlideOnNextRender = '';
  let calendarSlideDurationOnNextRender = '';
  let calendarSlideDistanceOnNextRender = '';
  let calendarOutgoingOnNextRender = null;
  let monthTravelToken = 0;
  let monthSlideBusy = false;
  let cfgNavIndicatorReady = false;
  /** 配置页草稿：编辑不落库，点「保存配置」才写入 */
  let draft = null;
  /** 自定义主题「调色步骤」是否展开（默认收起） */
  let themeGuideOpen = false;
  /* 夜间模式启用时，编辑日间颜色仍应预览刚改的颜色；离开主题编辑后恢复夜间皮肤。 */
  let previewDayTheme = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  /* 把整板配色注入 CSS 变量 */
  const THEME_CSS = {
    themeAccent: '--theme-accent', pageBg: '--page-bg', cardBg: '--card-bg',
    textMain: '--text-main', textSub: '--text-sub',
    todayBorder: '--today-border', todayBg: '--today-bg',
    restBg: '--rest-bg', restText: '--rest-text', otColor: '--ot-color',
    todoDot: '--todo-dot', todoTodayBorder: '--todo-today-border', todoTodayBg: '--todo-today-bg',
    todoOverdue: '--todo-overdue', todoUpcoming: '--todo-upcoming', todoDone: '--todo-done'
  };
  /* 安全取主题色（state.theme 可能未就绪） */
  function themeColor(key, fallback) {
    const t = (state && state.theme) || {};
    return t[key] || (SB.DEFAULT_THEME && SB.DEFAULT_THEME[key]) || fallback || '#b24a4a';
  }

  function applyTheme(theme) {
    if (!theme) return;
    const r = document.documentElement.style;
    Object.keys(THEME_CSS).forEach((k) => {
      if (theme[k]) r.setProperty(THEME_CSS[k], theme[k]);
    });
  }
  /* 看板/待办：按深色规则取有效主题；配置页调色时用日间 theme 预览 */
  let lastDarkActive = null;
  function applyEffectiveTheme() {
    if (!state) return;
    /* 配置页：按「草稿」实时预览——深色模式开着（全天 / 到点）就整页切深色，选了就立刻看到；
       没开深色时预览日间配色 draft.theme */
    if (view === 'config' && draft && draft.theme) {
      const dk = SB.isDarkActive(draft) && !previewDayTheme;
      applyTheme(dk ? SB.darkThemeColors(draft.darkThemeKey) : draft.theme);
      document.documentElement.toggleAttribute('data-dark', dk);
      lastDarkActive = null;
      postPreview();
      return;
    }
    const dark = SB.isDarkActive(state);
    applyTheme(SB.resolveTheme(state));
    document.documentElement.toggleAttribute('data-dark', dark);
    lastDarkActive = dark;
  }

  /* 配置页「实时预览」：把草稿里的深色设置同步给嵌入的看板（不写库） */
  function postPreview() {
    const frame = $('cfgPreviewIframe');
    if (!frame || !frame.contentWindow || !draft) return;
    frame.contentWindow.postMessage({
      type: 'sb-preview', darkMode: draft.darkMode, darkFrom: draft.darkFrom,
      darkTo: draft.darkTo, darkThemeKey: draft.darkThemeKey
    }, location.origin);
  }
  function fitPreview() {
    const box = $('cfgPreviewBox'), frame = $('cfgPreviewIframe'), card = $('cfgPreviewCard');
    if (!box || !frame || !card || !card.clientWidth) return;
    const cs = getComputedStyle(card);
    const innerW = card.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    /* 宽度与可见高度两个约束取较小者：整板不需要滚动就能看全 */
    const availH = window.innerHeight - box.getBoundingClientRect().top - 96;
    const sc = Math.max(0.2, Math.min(innerW / PREVIEW_W, availH / PREVIEW_H));
    frame.style.transform = 'scale(' + sc + ')';
    box.style.width = (PREVIEW_W * sc) + 'px';
    box.style.height = (PREVIEW_H * sc) + 'px';
  }
  function setupPreview() {
    const card = $('cfgPreviewCard');
    if (card && window.ResizeObserver) new ResizeObserver(fitPreview).observe(card);
    window.addEventListener('resize', fitPreview);
    window.addEventListener('message', (e) => {
      const frame = $('cfgPreviewIframe');
      if (!e.data || e.data.type !== 'sb-ready' || !frame || e.source !== frame.contentWindow) return;
      postPreview();
    });
    fitPreview();
  }

  /* 弹窗模式下把当前问候语放在看板左上角 */
  function pushTitle() {
    if (!isPanel) return;
    const h = new Date().getHours();
    const greeting = h >= 5 && h < 11 ? '早上好' : (h >= 11 && h < 13 ? '中午好' : (h >= 13 && h < 18 ? '下午好' : '晚上好'));
    const person = state && SB.activePerson(state);
    const text = greeting + (person ? '，' + person + '！' : '！');
    const brand = $('boardGreetingText');
    if (brand) brand.textContent = text;
    if (pushTitle.lastText === text) return;
    pushTitle.lastText = text;
  }

  function startTimer() {
    if (timer) return;
    timer = setInterval(() => {
      tickClock();
      if (view === 'board' && curDays().length) updateTodayCard();
      /* 定时深色：跨过起止时刻时自动切肤 */
      if (state && state.darkMode === 'schedule' && view !== 'config') {
        const dark = SB.isDarkActive(state);
        if (dark !== lastDarkActive) applyEffectiveTheme();
      }
      /* 到点检查：待办 / 就餐提醒（前端也做一层，后台通知是另一层保障） */
      checkDueReminders();
      /* 提醒弹窗打开时，实时刷新「还有 X 分钟」文案 */
      refreshOpenRemind();
    }, 1000);
  }

  /* v2.0.23：打开配置页「班次概览」并滚动到加班登记 */
  function openOtSection() {
    if (view !== 'config') { lastTab = 'ot'; showView('config'); } else { switchTab('ot'); }
    /* v2.0.35：提醒点「查看」直接落到概览下面的「加班登记」 */
    setTimeout(() => { const s = $('otRegSection'); if (s) s.scrollIntoView({ block: 'start' }); }, 80);
  }

  function showView(name) {
    if (name === 'board') { animateProgressOnNextUpdate = true; boardMonthKey = ''; }
    if (name !== 'config') previewDayTheme = false;
    view = name;
    /* 离开看板时收起「一句话创建待办」弹层，避免带到配置/待办页 */
    if (name !== 'board' && typeof qtClose === 'function') {
      try { qtClose(); } catch (e) {}
    }
    $('viewBoard').classList.toggle('hidden', name !== 'board');
    $('viewConfig').classList.toggle('hidden', name !== 'config');
    const tv = $('viewTodo');
    if (tv) tv.classList.toggle('hidden', name !== 'todo');
    document.body.classList.toggle('config-mode', name === 'config');
    document.body.classList.toggle('todo-mode', name === 'todo');
    if (name === 'config') {
      draft = buildDraft(state);
      savedSignature = draftSignature(draft);
      markDirty(false);
      renderConfig();
      switchTab(lastTab || 'shift');
    } else if (name === 'todo') {
      draft = buildDraft(state);
      savedSignature = draftSignature(draft);
      markDirty(false);
      renderTodoPage();
    } else {
      renderBoard();
    }
    applyEffectiveTheme();
    tickClock();
  }

  /* ---------- 设置栏模式：常驻 / 悬停展开（默认）/ 收起 ---------- */
  const CFG_SIDE_KEY = 'cfg_side_mode_v1';
  const CFG_SIDE_NAMES = { pin: '常驻', hover: '悬停展开', fold: '收起' };
  let cfgSideMode = 'hover';
  function applyCfgSideMode(m, save) {
    if (!CFG_SIDE_NAMES[m]) m = 'hover';
    cfgSideMode = m;
    const side = document.querySelector('.cfg-side');
    if (side) {
      side.classList.toggle('narrow', m !== 'pin');
      side.classList.toggle('mode-pin', m === 'pin');
      side.classList.toggle('mode-hover', m === 'hover');
      side.classList.toggle('mode-fold', m === 'fold');
    }
    const lbl = $('cfgModeLbl');
    if (lbl) lbl.textContent = CFG_SIDE_NAMES[m];
    document.querySelectorAll('#cfgModeMenu button[data-mode]').forEach((b) => {
      const on = b.dataset.mode === m;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    if (save) { try { localStorage.setItem(CFG_SIDE_KEY, m); } catch (e) {} }
    setTimeout(() => moveCfgNavIndicator(false), 240);
  }
  function setCfgSideMenu(open) {
    const menu = $('cfgModeMenu'), btn = $('cfgModeBtn');
    if (!menu || !btn) return;
    menu.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
  }
  function initCfgSide() {
    let saved = 'hover';
    try { saved = localStorage.getItem(CFG_SIDE_KEY) || 'hover'; } catch (e) {}
    applyCfgSideMode(CFG_SIDE_NAMES[saved] ? saved : 'hover', false);
    const btn = $('cfgModeBtn'), menu = $('cfgModeMenu');
    if (!btn || !menu) return;
    btn.addEventListener('click', (e) => { e.stopPropagation(); setCfgSideMenu(!menu.classList.contains('open')); });
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]');
      if (!b) return;
      applyCfgSideMode(b.dataset.mode, true);
      setCfgSideMenu(false);
    });
    document.addEventListener('click', (e) => {
      if (!(e.target.closest && e.target.closest('#cfgModeWrap'))) setCfgSideMenu(false);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setCfgSideMenu(false); });
  }

  /* 配置页三个通道 */
  let lastTab = 'shift';
  function moveCfgNavIndicator(animate) {
    const nav = document.querySelector('.cfg-nav');
    const indicator = $('cfgNavIndicator');
    const active = nav && nav.querySelector('.tab.on');
    if (!nav || !indicator || !active) return;
    const navRect = nav.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (!navRect.width || !activeRect.height) return;
    const initialize = animate === false || !cfgNavIndicatorReady;
    if (initialize) indicator.style.transition = 'none';
    indicator.style.height = activeRect.height + 'px';
    indicator.style.transform = 'translateY(' + (activeRect.top - navRect.top) + 'px)';
    if (initialize) {
      void indicator.offsetHeight;
      indicator.style.transition = '';
      cfgNavIndicatorReady = true;
    }
  }
  function switchTab(key) {
    lastTab = key;
    if (key !== 'theme') previewDayTheme = false;
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), (t) => {
      t.classList.toggle('on', t.dataset.tab === key);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.pane'), (p) => {
      p.classList.toggle('on', p.id === 'pane' + key.charAt(0).toUpperCase() + key.slice(1));
    });
    moveCfgNavIndicator(true);
    const titles = { shift: '排班配置', todo: '提醒设置', theme: '深色模式', todolist: '待办', ot: '班次概览', backup: '备份与恢复' };
    const titleEl = $('cfgPaneTitle');
    if (titleEl) titleEl.textContent = titles[key] || '设置';
    const scroll = document.querySelector('#viewConfig .cfg-body-scroll');
    if (scroll) scroll.scrollTop = 0;
    if (key === 'todo') { fitPosBar(); if (draft) renderPillPos(); }
    if (key === 'todolist') renderTodoPage();
    if (key === 'ot') renderOtList();
    if (key === 'backup' && lastMigReport) renderMigReport(lastMigReport);
    applyEffectiveTheme();
  }

  function setMsg(text, kind) {
    const node = $('cfgMsg');
    if (!node) return;
    node.textContent = text || '';
    node.className = 'msg' + (kind ? ' ' + kind : '');
  }

  /* 标题旁 i 提示：用 fixed 浮层，避免被配置页滚动容器裁切；不压到左侧导航 */
  function bindHTips() {
    const tip = $('hTipFloat');
    if (!tip) return;
    let hideTimer = null;
    function contentLeftBound() {
      const body = document.querySelector('#viewConfig .cfg-body') ||
        document.querySelector('.cfg-body-scroll') ||
        document.querySelector('.cfg-body');
      if (body) {
        const br = body.getBoundingClientRect();
        return Math.max(12, br.left + 8);
      }
      const side = document.querySelector('.cfg-side');
      if (side) return Math.max(12, side.getBoundingClientRect().right + 8);
      return 12;
    }
    function place(el) {
      const text = el.getAttribute('data-tip') || '';
      if (!text) return;
      tip.textContent = text;
      tip.classList.add('show');
      const r = el.getBoundingClientRect();
      const padR = 12;
      const padL = contentLeftBound();
      tip.style.left = '0px';
      tip.style.top = '0px';
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      let left = r.left + r.width / 2 - tw / 2;
      left = Math.max(padL, Math.min(left, window.innerWidth - tw - padR));
      /* 内容区很窄时仍保证整段可读：贴内容区左缘 */
      if (left + tw > window.innerWidth - padR) {
        left = Math.max(padL, window.innerWidth - tw - padR);
      }
      let top = r.top - th - 10;
      if (top < 8) top = r.bottom + 10;
      tip.style.left = left + 'px';
      tip.style.top = top + 'px';
      tip.style.setProperty('--arrow-x', Math.max(12, Math.min(tw - 12, r.left + r.width / 2 - left)) + 'px');
    }
    function hide() {
      tip.classList.remove('show');
    }
    document.addEventListener('mouseover', (e) => {
      const el = e.target && e.target.closest ? e.target.closest('.h-tip') : null;
      if (!el) return;
      clearTimeout(hideTimer);
      place(el);
    });
    document.addEventListener('mouseout', (e) => {
      const el = e.target && e.target.closest ? e.target.closest('.h-tip') : null;
      if (!el) return;
      const to = e.relatedTarget;
      if (to && el.contains(to)) return;
      hideTimer = setTimeout(hide, 80);
    });
    document.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
  }

  /* ---------------- 月份 / 人员 ---------------- */
  /* 看板月份：只在本次打开期间有效（可用 ‹ › 切换），每次打开看板回到当前月份 */
  let boardMonthKey = '';
  function curMonthKey() {
    if (boardMonthKey && SB.availableMonths(state).indexOf(boardMonthKey) >= 0) return boardMonthKey;
    return SB.resolveMonthKey(state);
  }
  function curMonth() {
    const k = curMonthKey();
    const m = /^(\d{4})-(\d{2})$/.exec(k || '');
    if (m) return { year: Number(m[1]), month: Number(m[2]) };
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
  function curPerson() { return SB.activePerson(state); }
  function curDays() { return SB.currentDays(state); }

  function isTodayInMonth(mi, now) {
    return now.getFullYear() === mi.year && now.getMonth() + 1 === mi.month;
  }

  function clockText() {
    const n = new Date();
    return n.getFullYear() + '年' + (n.getMonth() + 1) + '月' + n.getDate() + '日 周' +
      SB.weekLabel(n.getDay()) + ' ' + SB.pad(n.getHours()) + ':' + SB.pad(n.getMinutes()) + ':' +
      SB.pad(n.getSeconds());
  }

  function tickClock() {
    const t = clockText();
    const a = $('currentTime');
    if (a) a.textContent = t;
    const b = $('currentTime2');
    if (b) b.textContent = t;
    pushTitle();
  }

  /* ---------------- 看板 ---------------- */
  function renderBoard() {
    const days = curDays();
    const empty = !days.length;
    $('boardEmpty').classList.toggle('hidden', !empty);
    $('boardBody').classList.toggle('hidden', empty);

    const mi = curMonth();
    const title = empty ? '班次看板' : mi.year + '年' + mi.month + '月';
    $('boardTitle').textContent = title;
    const months = SB.availableMonths(state);
    const monthIndex = months.indexOf(curMonthKey());
    const now = new Date();
    const currentMonthKey = SB.monthKey(now.getFullYear(), now.getMonth() + 1);
    const currentMonthIndex = months.indexOf(currentMonthKey);
    const currentMonthBtn = $('boardCurrentMonth');
    if (currentMonthBtn) currentMonthBtn.classList.toggle('hidden', curMonthKey() === currentMonthKey || currentMonthIndex < 0);
    const prevMonthBtn = $('boardMonthPrev');
    const nextMonthBtn = $('boardMonthNext');
    if (prevMonthBtn) prevMonthBtn.disabled = monthIndex <= 0;
    if (nextMonthBtn) nextMonthBtn.disabled = monthIndex < 0 || monthIndex >= months.length - 1;
    const todayLabel = $('boardTodayLabel');
    if (todayLabel) {
      const now = new Date();
      todayLabel.textContent = '今天 · ' + (now.getMonth() + 1) + '月' + now.getDate() + '日 周' + SB.weekLabel(now.getDay());
    }
    pushTitle();
    tickClock();

    if (empty) { renderFooter(); return; }
    buildCalendar();
    const calendar = $('calendarGrid');
    const slideClass = calendarSlideOnNextRender;
    calendarSlideOnNextRender = '';
    if (calendar && slideClass) {
      calendar.classList.remove('month-slide-from-right', 'month-slide-from-left');
      if (calendarSlideDurationOnNextRender) calendar.style.setProperty('--month-slide-duration', calendarSlideDurationOnNextRender);
      if (calendarSlideDistanceOnNextRender) calendar.style.setProperty('--month-slide-distance', calendarSlideDistanceOnNextRender);
      const outgoing = calendarOutgoingOnNextRender;
      calendarOutgoingOnNextRender = null;
      if (outgoing) {
        outgoing.classList.remove('month-slide-from-right', 'month-slide-from-left');
        outgoing.classList.add(slideClass === 'month-slide-from-right' ? 'month-slide-out-left' : 'month-slide-out-right');
        if (calendarSlideDurationOnNextRender) outgoing.style.setProperty('--month-slide-duration', calendarSlideDurationOnNextRender);
        if (calendarSlideDurationOnNextRender) outgoing.style.setProperty('--month-slide-out-duration', calendarSlideDurationOnNextRender);
        if (calendarSlideDistanceOnNextRender) outgoing.style.setProperty('--month-slide-distance', calendarSlideDistanceOnNextRender);
        const panel = calendar.closest('.cal-panel');
        if (panel) panel.appendChild(outgoing);
        outgoing.addEventListener('animationend', () => outgoing.remove(), { once: true });
      }
      void calendar.offsetWidth;
      calendar.classList.add(slideClass);
      calendar.style.zIndex = '2';
      calendarSlideDurationOnNextRender = '';
      calendarSlideDistanceOnNextRender = '';
      calendar.addEventListener('animationend', () => {
        calendar.classList.remove(slideClass);
        calendar.style.removeProperty('z-index');
        calendar.style.removeProperty('--month-slide-duration');
        calendar.style.removeProperty('--month-slide-out-duration');
        calendar.style.removeProperty('--month-slide-distance');
        monthSlideBusy = false;
      }, { once: true });
    }
    renderStats();
    updateTodayCard();
    renderLog();
    renderFooter();
  }

  /* ===== 日历格：农历 / 节气 / 节日（纯本地计算，无网络） ===== */
  const LUNAR_MONTH_NAME = ['', '正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];
  const LUNAR_DAY_NAME = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
    '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
    '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
  const LUNAR_FMT = (typeof Intl !== 'undefined')
    ? new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Shanghai' })
    : null;
  /* 农历按北京时间计算；ms 取北京时间当天中午对应的 UTC 时刻 */
  function lunarOfMs(ms) {
    if (!LUNAR_FMT) return null;
    try {
      const parts = LUNAR_FMT.formatToParts(new Date(ms));
      const mon = parts.find((p) => p.type === 'month');
      const day = parts.find((p) => p.type === 'day');
      const mm = mon && /^(\d+)(bis)?$/.exec(mon.value);
      if (!mm || !day) return null;
      return { month: Number(mm[1]), leap: !!mm[2], day: Number(day.value) };
    } catch (e) { return null; }
  }
  function lunarLabel(lu) {
    if (!lu || !LUNAR_MONTH_NAME[lu.month] || !LUNAR_DAY_NAME[lu.day - 1]) return '';
    return (lu.leap ? '闰' : '') + LUNAR_MONTH_NAME[lu.month] + '月' + LUNAR_DAY_NAME[lu.day - 1];
  }

  /* 二十四节气：按太阳视黄经（Meeus 低精度公式，误差约 0.01°）求各节气的北京时间日期 */
  const TERM_LONGITUDES = [[285, '小寒'], [300, '大寒'], [315, '立春'], [330, '雨水'], [345, '惊蛰'], [0, '春分'],
    [15, '清明'], [30, '谷雨'], [45, '立夏'], [60, '小满'], [75, '芒种'], [90, '夏至'],
    [105, '小暑'], [120, '大暑'], [135, '立秋'], [150, '处暑'], [165, '白露'], [180, '秋分'],
    [195, '寒露'], [210, '霜降'], [225, '立冬'], [240, '小雪'], [255, '大雪'], [270, '冬至']];
  const termCache = {};
  function sunLon(ms) {
    const r = Math.PI / 180;
    const jd = ms / 86400000 + 2440587.5;
    const T = (jd - 2451545) / 36525;
    const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
    const M = (357.52911 + 35999.05029 * T - 0.0001537 * T * T) * r;
    const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M)
      + (0.019993 - 0.000101 * T) * Math.sin(2 * M) + 0.000289 * Math.sin(3 * M);
    const omega = (125.04 - 1934.136 * T) * r;
    const lam = (L0 + C - 0.00569 - 0.00478 * Math.sin(omega)) % 360;
    return lam < 0 ? lam + 360 : lam;
  }
  function lonDiff(ms, target) {
    const x = sunLon(ms) - target;
    return ((x % 360) + 540) % 360 - 180;
  }
  function termTable(y) {
    if (termCache[y]) return termCache[y];
    const map = {};
    const jan1 = Date.UTC(y, 0, 1);
    TERM_LONGITUDES.forEach(([L, name]) => {
      const base = jan1 + ((((L - 280.4 + 360) % 360) / 0.98565) * 86400000);
      let lo = null;
      for (let s = -10; s < 10; s++) {
        const a = base + s * 86400000;
        if (lonDiff(a, L) < 0 && lonDiff(a + 86400000, L) >= 0) { lo = a; break; }
      }
      if (lo == null) return;
      let a = lo, b = lo + 86400000;
      for (let i = 0; i < 40; i++) {
        const mid = (a + b) / 2;
        if (lonDiff(mid, L) < 0) a = mid; else b = mid;
      }
      const bj = new Date(a + 8 * 3600000);
      map[(bj.getUTCMonth() + 1) + '-' + bj.getUTCDate()] = name;
    });
    return (termCache[y] = map);
  }

  /* 农历节日（农历月-日）与公历节日（公历月-日） */
  const LUNAR_FESTS = { '1-1': '春节', '1-15': '元宵节', '2-2': '龙抬头', '5-5': '端午节', '7-7': '七夕节',
    '7-15': '中元节', '8-15': '中秋节', '9-9': '重阳节', '12-8': '腊八节', '12-23': '北方小年', '12-24': '南方小年' };
  const SOLAR_FESTS = { '1-1': '元旦', '3-8': '妇女节', '3-12': '植树节', '5-1': '劳动节', '5-4': '青年节',
    '6-1': '儿童节', '7-1': '建党节', '8-1': '建军节', '9-10': '教师节', '10-1': '国庆节' };

  /* 国务院办公厅公布的年度放假日期；节日当天显示节名，其余日期显示“节名假期”。 */
  const PUBLIC_HOLIDAYS = {
    2026: [
      { start: '01-01', end: '01-03', name: '元旦', event: '01-01' },
      { start: '02-15', end: '02-23', name: '春节', event: '02-17' },
      { start: '04-04', end: '04-06', name: '清明节', event: '04-05' },
      { start: '05-01', end: '05-05', name: '劳动节', event: '05-01' },
      { start: '06-19', end: '06-21', name: '端午节', event: '06-19' },
      { start: '09-25', end: '09-27', name: '中秋节', event: '09-25' },
      { start: '10-01', end: '10-07', name: '国庆节', event: '10-01' }
    ],
    2027: [
      { start: '01-01', end: '01-03', name: '元旦', event: '01-01' },
      { start: '02-05', end: '02-13', name: '春节', event: '02-06' },
      { start: '04-03', end: '04-05', name: '清明节', event: '04-05' },
      { start: '05-01', end: '05-05', name: '劳动节', event: '05-01' },
      { start: '06-09', end: '06-09', name: '端午节', event: '06-09' },
      { start: '09-15', end: '09-15', name: '中秋节', event: '09-15' },
      { start: '10-01', end: '10-07', name: '国庆节', event: '10-01' }
    ]
  };
  function publicHolidayInfo(y, m, d) {
    const ranges = PUBLIC_HOLIDAYS[y];
    if (!ranges) return null;
    const key = String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    const range = ranges.find((x) => key >= x.start && key <= x.end);
    if (!range) return null;
    return { name: key === range.event ? range.name : range.name + '假期', range: range };
  }

  /* 某公历日的农历 / 节气 / 节日；没有的字段返回空字符串（位置仍保留） */
  function calInfo(y, m, d) {
    const ms = Date.UTC(y, m - 1, d, 4);
    const lu = lunarOfMs(ms);
    const term = termTable(y)[m + '-' + d] || '';
    const fests = [];
    if (lu && !lu.leap) {
      const nx = lunarOfMs(ms + 86400000);
      if (lu.month === 12 && nx && nx.month === 1 && nx.day === 1) fests.push('除夕');
      const lf = LUNAR_FESTS[lu.month + '-' + lu.day];
      if (lf) fests.push(lf);
    }
    if (term === '清明') fests.push('清明节');
    const sf = SOLAR_FESTS[m + '-' + d];
    if (sf) fests.push(sf);
    const holiday = publicHolidayInfo(y, m, d);
    if (holiday && fests.indexOf(holiday.name) < 0) fests.push(holiday.name);
    return { lunar: lunarLabel(lu), term: term, fest: fests.join(' '), holiday: holiday };
  }
  /* 日期格头部：日期与节日/节气标签同一行，农历独立一行，避免右侧多行信息被裁切 */
  function calHeadHtml(y, m, d, extraHtml) {
    const ci = calInfo(y, m, d);
    return '<div class="day-head"><span class="day-number">' + d + '</span>' + (extraHtml || '') +
      '<div class="day-almanac">' +
      (ci.term ? '<span class="day-term day-badge">' + esc(ci.term) + '</span>' : '') +
      (ci.fest ? '<span class="day-fest day-badge">' + esc(ci.fest) + '</span>' : '') +
      '</div></div><div class="day-lunar">' + esc(ci.lunar) + '</div>';
  }

  /* 相邻月份的某一天：有那个月的排班就按排班显示，没有就只显示日期 */
  function adjRec(year, month, day) {
    const key = SB.monthKey(year, month);
    const m = state.months && state.months[key];
    if (!m || !m.people) return null;
    const list = m.people[curPerson()] || m.people[SB.activePerson(state, key)] || null;
    return list ? (list.find((x) => x.date === day) || null) : null;
  }
  function adjDayCell(year, month, day) {
    const div = document.createElement('div');
    div.className = 'calendar-day adj-day';
    const holiday = publicHolidayInfo(year, month, day);
    if (holiday) div.classList.add('holiday-day');
    const rec = adjRec(year, month, day);
    let html = calHeadHtml(year, month, day, '');
    if (rec) {
      if (SB.isRest(state, rec.shift)) {
        div.classList.add('rest-day');
        html += '<div class="day-content"><div class="shift-row"><span class="shift">休</span></div><span class="day-meta">休息</span></div>';
      } else {
        const ot = rec.overtime != null ? rec.overtime : SB.shiftOvertime(state, rec.shift);
        let body = '<div class="day-content"><div class="shift-row"><span class="shift">' + esc(rec.shift || '未排') + '</span>';
        if (ot) body += '<span class="overtime-badge">加班</span>';
        body += '</div>';
        const t = SB.dayShiftText(state, rec);
        if (t) body += '<span class="time">' + esc(t) + '</span>';
        if (rec.meal && rec.meal !== '无') body += '<span class="meal">' + esc(rec.meal) + '</span>';
        html += body + '</div>';
      }
    }
    div.innerHTML = html;
    return div;
  }

  /* 有备注的日期：班次名后面的蓝色小圆点（与待办圆点同大小），悬停显示完整备注 */
  function noteDotHtml(d) {
    if (!d || !d.note) return '';
    return '<span class="note-txt" data-full="' + esc(String(d.note)) + '">' + esc(String(d.note)) + '</span>';
  }
  function bindNoteDotTip(grid) {
    if (!grid || grid._noteTipBound) return;
    grid._noteTipBound = true;
    let tip = document.getElementById('otNoteTip');
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'otNoteTip';
      tip.className = 'ot-note-tip';
      document.body.appendChild(tip);
    }
    grid.addEventListener('mouseover', (e) => {
      const dot = e.target.closest && e.target.closest('.note-txt[data-full]');
      if (!dot) return;
      tip.textContent = dot.getAttribute('data-full');
      tip.classList.add('on');
      const r = dot.getBoundingClientRect();
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      const left = Math.max(8, Math.min(r.left + r.width / 2 - tw / 2, window.innerWidth - tw - 8));
      let top = r.top - th - 10;
      if (top < 8) top = r.bottom + 10;
      tip.style.left = left + 'px';
      tip.style.top = top + 'px';
    });
    grid.addEventListener('mouseout', (e) => {
      const dot = e.target.closest && e.target.closest('.note-txt[data-full]');
      if (!dot) return;
      if (e.relatedTarget && dot.contains(e.relatedTarget)) return;
      tip.classList.remove('on');
    });
  }

  function buildCalendar() {
    const grid = $('calendarGrid');
    while (grid.children.length > 7) grid.removeChild(grid.lastChild);

    /* 周日、周六表头弱化区分 */
    Array.prototype.forEach.call(grid.children, (el, i) => {
      if (i >= 5) el.classList.add('weekend');
      else el.classList.remove('weekend');
    });

    const days = curDays();
    const mi = curMonth();
    const key = curMonthKey();
    const person = curPerson();
    const now = new Date();
    const inMonth = isTodayInMonth(mi, now);

    const firstDay = (new Date(mi.year, mi.month - 1, 1).getDay() + 6) % 7;
    /* 月初之前的空位：补上上个月的最后几天（有上月排班就显示班次，没有只显示日期） */
    const prevY = mi.month === 1 ? mi.year - 1 : mi.year;
    const prevM = mi.month === 1 ? 12 : mi.month - 1;
    const prevDim = SB.daysInMonth(prevY, prevM);
    for (let i = 0; i < firstDay; i++) {
      grid.appendChild(adjDayCell(prevY, prevM, prevDim - firstDay + 1 + i));
    }

    const frag = document.createDocumentFragment();
    days.forEach((d) => {
      const div = document.createElement('div');
      div.className = 'calendar-day';
      const holiday = publicHolidayInfo(mi.year, mi.month, d.date);
      if (holiday) div.classList.add('holiday-day');
      /* v3.0.10：节假日只在右上角显示节日名，不再自动显示「休」 */
      if (SB.isRest(state, d.shift)) div.classList.add('rest-day');
      const dow = new Date(mi.year, mi.month - 1, d.date).getDay();
      if ((dow === 0 || dow === 6) && !SB.isRest(state, d.shift)) div.classList.add('weekend');
      if (inMonth && d.date === now.getDate()) div.classList.add('today-highlight');

      const org = SB.originOf(state, key, person, d.date);
      const changed = org && (org.shift !== d.shift || org.meal !== d.meal);
      if (changed) div.classList.add('modified');

      /* 当天待办：角标只统计「待处理」= 未完成且未在做且未作废 */
      const dayTodos = todosOnDate(mi.year, mi.month, d.date);
      const pendingOnly = dayTodos.filter((t) => t && !t.done && !t.doing && !t.archived);
      const isToday = inMonth && d.date === now.getDate();
      if (pendingOnly.length > 0) div.classList.add('day-openable');
      /* ★ 今天有待处理 → 自定义边框色 */
      if (isToday && pendingOnly.length) div.classList.add('has-todo');

      let dots = '';
      if (changed) dots += '<span class="mod-dot"></span>';

      /* ★ 待办圆点：仅待处理数量；全部处理完则不显示任何点 */
      if (pendingOnly.length > 0) {
        const n = pendingOnly.length;
        dots += '<span class="todo-dot on' + (n > 1 ? ' multi' : '') + '">' + (n > 1 ? n : '') + '</span>';
      }
      let html = calHeadHtml(mi.year, mi.month, d.date, dots);
      if (SB.isRest(state, d.shift)) {
        html += '<div class="day-content"><div class="shift-row"><span class="shift">' + esc(d.shift || '休') + '</span>' + noteDotHtml(d) + '</div><span class="day-meta">休息</span></div>';
      } else {
        const ot = d.overtime != null ? d.overtime : SB.shiftOvertime(state, d.shift);
        let body = '<div class="day-content"><div class="shift-row"><span class="shift">' + esc(d.shift || '未排') + '</span>';
        if (ot) body += '<span class="overtime-badge">加班</span>';
        body += noteDotHtml(d) + '</div>';
        const t = SB.dayShiftText(state, d);
        if (t) body += '<span class="time">' + esc(t) + '</span>';
        if (d.meal && d.meal !== '无') body += '<span class="meal">' + esc(d.meal) + '</span>';
        body += '</div>';
        html += body;
      }
      div.innerHTML = html;

      if (pendingOnly.length > 0) {
        div.addEventListener('click', () => openSheet(d.date));
      }
      frag.appendChild(div);
    });

    const total = firstDay + days.length;
    /* 固定六行：五周月份也补齐到 42 格，避免切月时日期格高度与上方布局跳变 */
    const nextY = mi.month === 12 ? mi.year + 1 : mi.year;
    const nextM = mi.month === 12 ? 1 : mi.month + 1;
    for (let i = total; i < 42; i++) frag.appendChild(adjDayCell(nextY, nextM, i - total + 1));
    grid.appendChild(frag);
    bindNoteDotTip(grid);

    /* 表头 + 固定六行，所有月份共用相同日历尺寸 */
    grid.classList.add('fixed-six-rows');
    $('boardBody').classList.add('fixed-six-rows');
    grid.style.gridTemplateRows = 'auto repeat(6, minmax(0, 1fr))';
  }

  function renderStats() {
    const st = SB.computeStats(state, curDays());
    let html = '';
    const shiftKeys = Object.keys(state.shifts || {});
    const order = shiftKeys.filter((k) => !SB.isRest(state, k))
      .concat(shiftKeys.filter((k) => SB.isRest(state, k)));
    const done = {};

    order.forEach((k) => {
      if (!st.byShift[k]) return;
      done[k] = 1;
      html += '<span class="stat-chip' + (SB.isRest(state, k) ? ' rest' : '') + '">' +
        '<b>' + st.byShift[k] + '</b>' + esc(k) + '</span>';
    });
    Object.keys(st.byShift).forEach((k) => {
      if (done[k]) return;
      html += '<span class="stat-chip"><b>' + st.byShift[k] + '</b>' + esc(k) + '</span>';
    });
    html += '<span class="stat-chip"><b>' + st.work + '</b>工作</span>';
    html += '<span class="stat-chip rest"><b>' + st.rest + '</b>休息</span>';
    html += '<span class="stat-chip ot"><b>' + st.ot + '</b>加班</span>';
    $('statsRow').innerHTML = html;
  }

  function applyDisplayToggles() {
    const showCd = state.showCountdown !== false;
    const showRest = state.showNextRest !== false;
    [[$('cdBlock'), $('cdSep'), showCd], [$('restBlock'), $('restSep'), showRest]].forEach((p) => {
      if (p[0]) p[0].classList.toggle('hidden', !p[2]);
      if (p[1]) p[1].classList.toggle('hidden', !p[2]);
    });
  }

  /* 今日备注：固定两行区域；字号从 14px 逐步缩小到最小 10px，仍放不下就两行截断（…） */
  function fitTodayNote() {
    const el = $('todayNote');
    if (!el) return;
    el.classList.remove('clamp');
    el.style.fontSize = '';
    if (!el.textContent) return;
    const box = el.clientHeight;
    if (!box) return;                       /* 所在页面未显示时无法测量，显示时会再算 */
    let size = 14;
    el.style.fontSize = size + 'px';
    while (size > 10 && el.scrollHeight > box + 0.5) {
      size = Math.max(10, size - 0.5);
      el.style.fontSize = size + 'px';
    }
    if (el.scrollHeight > box + 0.5) el.classList.add('clamp');
  }
  /* 被截断时，鼠标放上去显示完整备注（与加班备注同一种气泡） */
  function bindTodayNoteTip() {
    const el = $('todayNote');
    if (!el || el._tipBound) return;
    el._tipBound = true;
    window.addEventListener('resize', () => { try { fitTodayNote(); } catch (e) {} });
    let tip = document.getElementById('otNoteTip');
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'otNoteTip';
      tip.className = 'ot-note-tip';
      document.body.appendChild(tip);
    }
    el.addEventListener('mouseenter', () => {
      if (!el.classList.contains('clamp') || !el.textContent) return;
      tip.textContent = el.textContent;
      tip.classList.add('on');
      const r = el.getBoundingClientRect();
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      let left = Math.max(8, Math.min(r.left, window.innerWidth - tw - 8));
      let top = r.top - th - 10;
      if (top < 8) top = r.bottom + 10;
      tip.style.left = left + 'px';
      tip.style.top = top + 'px';
    });
    el.addEventListener('mouseleave', () => { tip.classList.remove('on'); });
  }

  function updateTodayCard() {
    const days = curDays();
    const mi = curMonth();
    const now = new Date();
    const todayLabel = $('boardTodayLabel');
    if (todayLabel) todayLabel.textContent = '今天 · ' + (now.getMonth() + 1) + '月' + now.getDate() + '日 周' + SB.weekLabel(now.getDay());
    const shiftEl = $('todayShift');
    const timeEl = $('todayShiftTime');
    const noteEl = $('todayNote');
    if (noteEl) {
      const tmKey = SB.monthKey(now.getFullYear(), now.getMonth() + 1);
      const tmDay = SB.currentDays(state, tmKey).find((d) => Number(d.date) === now.getDate());
      noteEl.textContent = (tmDay && tmDay.note) ? String(tmDay.note) : '';
      fitTodayNote();
      bindTodayNoteTip();
    }
    const otEl = $('todayOt');
    const mealEl = $('todayMeal');
    const cdEl = $('countdown');
    const cdLabelEl = $('cdLabel');
    if (cdLabelEl) cdLabelEl.textContent = '下班倒计时';
    const restEl = $('nextRestDays');
    const restDateEl = $('nextRestDate');
    const mealHintEl = $('todayMealHint');
    const nextDayLabelEl = $('nextDayLabel');
    const nextDayDateBadgeEl = $('nextDayDateBadge');
    const nextDayWeekBadgeEl = $('nextDayWeekBadge');
    const nextDayShiftEl = $('nextDayShift');
    const nextDayTimeEl = $('nextDayTime');
    const progressEl = $('shiftProgress');
    const progressPctEl = $('shiftProgressPct');
    const setProgress = (pct) => {
      /* 向下取整：上班中最多显示 99%，只有真正下班才显示 100%（避免 99.8% 被四舍五入成 100%） */
      const value = Math.max(0, Math.min(100, Math.floor(pct)));
      if (animateProgressOnNextUpdate) {
        animateProgressOnNextUpdate = false;
        const token = ++progressAnimationToken;
        if (progressEl) {
          progressEl.style.transition = 'none';
          progressEl.style.strokeDashoffset = '100';
        }
        if (progressPctEl) progressPctEl.textContent = '0%';
        requestAnimationFrame(() => {
          if (token !== progressAnimationToken) return;
          const start = performance.now() + 420;   /* 先停顿一下再开始动画 */
          progressAnimationUntil = start + 850;
          const step = (time) => {
            if (token !== progressAnimationToken) return;
            const t = Math.max(0, Math.min(1, (time - start) / 850));
            const eased = 1 - Math.pow(1 - t, 3);
            if (progressEl) progressEl.style.strokeDashoffset = String(100 - value * eased);
            if (progressPctEl) progressPctEl.textContent = Math.round(value * eased) + '%';
            if (t < 1) requestAnimationFrame(step);
            else {
              if (progressEl) {
                progressEl.style.strokeDashoffset = String(100 - value);
                progressEl.style.transition = '';
              }
              progressAnimationUntil = 0;
            }
          };
          requestAnimationFrame(step);
        });
        return;
      }
      if (progressAnimationUntil > performance.now()) return;
      progressAnimationUntil = 0;
      progressAnimationToken++;
      if (progressEl) {
        progressEl.style.transition = '';
        progressEl.style.strokeDashoffset = String(100 - value);
      }
      if (progressPctEl) progressPctEl.textContent = value + '%';
    };
    const nextDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const nextRec = adjRec(nextDate.getFullYear(), nextDate.getMonth() + 1, nextDate.getDate());
    const mealAdvance = Number(state.mealAdvance) || 0;
    if (mealHintEl) mealHintEl.textContent = mealAdvance > 0 ? '提前' + mealAdvance + 'min提醒' : '按配置';
    if (nextDayLabelEl) nextDayLabelEl.textContent = '次日班次';
    if (nextDayDateBadgeEl) nextDayDateBadgeEl.textContent = (nextDate.getMonth() + 1) + '/' + nextDate.getDate() + ' 周' + SB.weekLabel(nextDate.getDay());
    if (nextDayWeekBadgeEl) nextDayWeekBadgeEl.textContent = '周' + SB.weekLabel(nextDate.getDay());
    if (nextDayShiftEl) nextDayShiftEl.textContent = !nextRec ? '暂无排班' : (SB.isRest(state, nextRec.shift) ? '休息' : (nextRec.shift || '未排班'));
    /* 班次名与时间之间留两个空格（.nd-time 为 white-space: pre，空格会保留） */
    if (nextDayTimeEl) nextDayTimeEl.textContent = !nextRec || SB.isRest(state, nextRec.shift) ? '' : '  ' + [SB.dayShiftText(state, nextRec), nextRec.meal && nextRec.meal !== '无' ? '就餐 ' + nextRec.meal : ''].filter(Boolean).join('  ');

    applyDisplayToggles();

    const inMonth = isTodayInMonth(mi, now);
    const afterMonth = now.getFullYear() > mi.year ||
      (now.getFullYear() === mi.year && now.getMonth() + 1 > mi.month);

    /* 加班标记：与日历一致 */
    function setOt(show, text) {
      otEl.textContent = text || '';
      otEl.className = 'tc-tag' + (show ? (text === '加班' ? ' on' : ' norm') : '');
    }

    if (!inMonth) {
      shiftEl.textContent = afterMonth ? '本月已结束' : '未到本月';
      timeEl.textContent = '可预览整月日历';
      setOt(false, '');
      mealEl.textContent = '--';
      cdEl.textContent = afterMonth ? '已结束' : '未到本月';
      const firstRest = days.find((d) => SB.isRest(state, d.shift));
      restEl.textContent = firstRest ? firstRest.date + ' 日' : '--';
      if (restDateEl) restDateEl.textContent = '--';
      setProgress(0);
      return;
    }

    const today = days.find((d) => d.date === now.getDate());

    if (!today) {
      shiftEl.textContent = '未排班';
      timeEl.textContent = '今日无排班记录';
      setOt(false, '');
      mealEl.textContent = '--';
      cdEl.textContent = '--';
      setProgress(0);
    } else if (SB.isRest(state, today.shift)) {
      shiftEl.textContent = '休班';
      timeEl.textContent = '全天休息';
      setOt(false, '');
      mealEl.textContent = '无';
      cdEl.textContent = '休息日';
      setProgress(0);
    } else {
      const meta = SB.shiftMeta(state, today.shift) || {};
      const startSec = SB.parseHM(meta.start);
      const endSec = SB.dayEndSec(state, today);
      const ot = today.overtime != null ? today.overtime : SB.shiftOvertime(state, today.shift);
      shiftEl.textContent = today.shift;
      timeEl.textContent = SB.dayShiftText(state, today) || '';
      setOt(true, ot ? '加班' : '正常');
      mealEl.textContent = today.meal || '无';

      const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
      if (startSec != null && endSec != null) {
        if (nowSec < startSec) { cdEl.textContent = fmtDur(startSec - nowSec); setProgress(0); if (cdLabelEl) cdLabelEl.textContent = '上班倒计时'; }
        else if (nowSec < endSec) { cdEl.textContent = fmtDur(endSec - nowSec); setProgress((nowSec - startSec) / (endSec - startSec) * 100); }
        else { cdEl.textContent = '已下班'; setProgress(100); }
      } else { cdEl.textContent = '--'; setProgress(0); }
    }

    /* 距下次休息：含当天。
       今天休息 → 「今天」；今天 26 号、下次休息 28 号 → 「2 天」（含今天） */
    const nextRest = days.find((d) => d.date >= now.getDate() && SB.isRest(state, d.shift));
    if (nextRest) {
      const gap = nextRest.date - now.getDate();
      restEl.textContent = gap <= 0 ? '今天' : gap + ' 天';
      if (restDateEl) restDateEl.textContent = mi.month + '/' + nextRest.date + ' 周' + SB.weekLabel(new Date(mi.year, mi.month - 1, nextRest.date).getDay());
    } else {
      /* 本月后面没有休息了：往下个月的排班里接着找；下个月没排班才显示「本月无休」 */
      let gap = null;
      if (inMonth) {
        const ny = mi.month === 12 ? mi.year + 1 : mi.year;
        const nm = mi.month === 12 ? 1 : mi.month + 1;
        const dim = SB.daysInMonth(ny, nm);
        for (let dd = 1; dd <= dim && gap === null; dd++) {
          const rec = adjRec(ny, nm, dd);
          if (rec && SB.isRest(state, rec.shift)) {
            gap = Math.round((new Date(ny, nm - 1, dd) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
          }
        }
      }
      restEl.textContent = gap === null ? '本月无休' : (gap <= 0 ? '今天' : gap + ' 天');
      if (restDateEl) restDateEl.textContent = '';
    }
  }

  function fmtDur(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return h + '小时' + m + '分' + s + '秒';
    if (m > 0) return m + '分' + s + '秒';
    return s + '秒';
  }

  function renderFooter() {
    const src = state.source;
    const keys = SB.availableMonths(state);
    const note = $('footerNote');
    if (note) note.textContent = '';
    /* 待办入口带数量 */
    const tp = $('btnTodoPage');
    if (tp) {
      const n = (state.todos || []).filter((t) => t && !t.done && !t.archived).length;
    }
  }

  function renderLog() {
    const panel = $('logPanel');
    if (!panel) return;
    if (!state.log.length) {
      panel.innerHTML = '<div class="log-item">暂无修改记录</div>';
      return;
    }
    panel.innerHTML = state.log.map((item) => (
      '<div class="log-item"><div class="ts">' + [item.ts, item.person, item.monthLabel].filter(Boolean).map(esc).join(' · ') + '</div>' +
      '<div class="chg">' + esc((item.changes || []).join('；')) + '</div></div>'
    )).join('');
  }

  /* ---------------- 待办（数据 + 日历打点 + 当日详情） ---------------- */

  /* 某年某月某日的待办 */
  function todosOnDate(year, month, day) {
    const key = SB.monthKey(year, month) + '-' + SB.pad(day);
    return (state.todos || []).filter((t) => t && !t.archived && SB.occursOn(t, key));
  }

  /* 待办状态：done / overdue / upcoming */
  function todoState(t, nowMs) {
    if (t.done) return 'done';
    const now = nowMs || Date.now();
    const due = todoDueMs(t);
    return (due && due < now) ? 'overdue' : 'upcoming';
  }

  /* 待办到期毫秒：有 time 用 time，否则当天 23:59 */
  function todoDueMs(t) {
    if (!t || !t.date) return 0;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.date);
    if (!m) return 0;
    let hh = 23, mm = 59;
    if (t.time) {
      const tm = /^(\d{1,2}):(\d{2})$/.exec(t.time);
      if (tm) { hh = Number(tm[1]); mm = Number(tm[2]); }
    }
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hh, mm, 0, 0).getTime();
  }

  /* ---------- 当日详情面板 ---------- */
  let sheetDate = 0;
  /* 日详情弹窗里每条待办的操作：完成 / 编辑 / 作废；已完成的可撤销 */
  function sheetTodoOps(t, st) {
    const id = esc(t.id);
    if (st === 'done') {
      return '<div class="tops"><button type="button" data-act="undo" data-id="' + id + '">撤销</button></div>';
    }
    return '<div class="tops">' +
      '<button type="button" data-act="done" data-id="' + id + '" title="完成">' + CTD_ICO.done + '</button>' +
      '<button type="button" data-act="edit" data-id="' + id + '" title="编辑">' + CTD_ICO.edit + '</button>' +
      '<button type="button" class="danger" data-act="arch" data-id="' + id + '" title="作废">' + CTD_ICO.arch + '</button>' +
      '</div>';
  }

  function openSheet(day) {
    const mi = curMonth();
    const key = curMonthKey();
    const person = curPerson();
    const m = state.months[key];
    const d = ((m && m.people[person]) || []).find((x) => x.date === day);
    if (!d) return;
    sheetDate = day;

    const dow = new Date(mi.year, mi.month - 1, day).getDay();
    const list = todosOnDate(mi.year, mi.month, day);
    $('sheetTitle').innerHTML = mi.month + '月' + day + '日 <small>周' + SB.weekLabel(dow) +
      ' · 待办 ' + list.length + ' 条</small>';

    const rest = SB.isRest(state, d.shift);
    const ot = d.overtime != null ? d.overtime : SB.shiftOvertime(state, d.shift);
    let warn = '';
    if (!rest && d.meal && d.meal !== '无' && state.mealNotify !== false) {
      const at = SB.mealRemindAt(state, d, mi.year, mi.month);
      if (at) {
        warn = '<div class="meal">就餐提醒 ' + SB.pad(at.getHours()) + ':' + SB.pad(at.getMinutes()) +
          '（提前 ' + state.mealAdvance + ' 分钟）</div>';
      }
    }
    $('sheetShift').innerHTML =
      '<div class="r1"><span class="shift">' + esc(rest ? (d.shift || '休班') : d.shift) + '</span>' +
      '<span class="time">' + esc(SB.dayShiftText(state, d)) + '</span>' +
      (ot && !rest ? '<span class="badge">加班</span>' : '') + '</div>' +
      '<div class="meal">就餐 ' + esc(rest ? '无' : (d.meal || '无')) + '</div>' + warn;

    const now = Date.now();
    $('sheetTodos').innerHTML = list.length
      ? list.map((t) => {
          const st = todoState(t, now);
          const tm = (t.time || '全天') + ' · ' +
            (st === 'overdue' ? '已逾期' : st === 'done' ? '已完成' : '待处理');
          return '<div class="titem ' + st + '"><span class="bar"></span><div>' +
            '<div class="tt">' + esc(t.title) + '</div>' +
            (t.note ? '<div class="tn">' + esc(t.note) + '</div>' : '') +
            imgsHtml(t, 'tit-imgs', '') +
            '<div class="tm">' + esc(tm) + '</div></div>' + sheetTodoOps(t, st) + '</div>';
        }).join('')
      : '<div class="tempty">这一天没有待办<br>点击下方「添加待办」直接记一条</div>';

    /* 过去的日子不能再新增待办 */
    const dayStart = new Date(mi.year, mi.month - 1, day).getTime();
    const todayStart = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()).getTime();
    const addBtn = $('sheetAddTodo');
    if (addBtn) addBtn.style.display = dayStart < todayStart ? 'none' : '';
    $('sheetMask').classList.add('open');
  }
  function closeSheet() { $('sheetMask').classList.remove('open'); }

  /* ---------- 待办页（独立设置区） ---------- */
  let todoSeg = 'pending';        /* pending / done / archived */
  let todoEditId = null;          /* 正在编辑的待办 id */

  function groupOf(t) {
    if (!t) return 'pending';
    if (t.archived) return 'archived';
    if (t.done) return 'done';
    return 'pending';
  }

  /* 日期友好显示：今天 18:00 / 明天 09:00 / 10月29日 14:30 */
  function fmtTodoWhen(t) {
    if (!t || !t.date) return '未排日期';
    if (t.repeatType && t.repeatType !== 'none') {
      const today = new Date();
      const todayKey = SB.ymdOf(today);
      const todayOccurs = SB.occursOn(t, todayKey);
      const dateLabel = todayOccurs ? '今天' : (SB.nextOccurDate(t, todayKey) ? SB.dateLabelCn(SB.nextOccurDate(t, todayKey)) : '已结束');
      const hm = t.time ? SB.hmText(t.time) : '';
      return dateLabel + (hm ? ' ' + hm : '');
    }
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.date);
    if (!m) return t.date;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const now = new Date();
    const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    const tmr = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const hm = t.time ? SB.hmText(t.time) : '';
    if (same(d, now)) return '今天' + (hm ? ' ' + hm : '');
    if (same(d, tmr)) return '明天' + (hm ? ' ' + hm : '');
    return (d.getMonth() + 1) + '月' + d.getDate() + '日' + (hm ? ' ' + hm : '');
  }

  function segCounts(list) {
    const c = { pending: 0, done: 0, archived: 0 };
    (list || []).forEach((t) => { c[groupOf(t)] += 1; });
    return c;
  }

  function renderTodoPage() {
    if (!draft) draft = buildDraft(state);
    TODO_VIEWS.forEach(renderTodoView);
  }

  let todoSearchQ = '';
  /* 看板「待办」与配置页「待办」共用同一套布局：统计、分段、搜索、日期分组列表 */
  const TODO_VIEWS = [
    { box: 'todoManage', seg: 'todoSeg', search: 'todoSearch',
      stats: { overdue: 'todoStatOverdue', today: 'todoStatToday', done: 'todoStatDone' },
      cnt: { pending: 'segPendingCnt', done: 'segDoneCnt', archived: 'segArchCnt' } },
    { box: 'cfgTodoTable', seg: 'cfgTodoSeg', search: 'cfgTodoSearch',
      stats: { overdue: 'cfgTodoStatOverdue', today: 'cfgTodoStatToday', done: 'cfgTodoStatDone' },
      cnt: { pending: 'cfgSegPending', done: 'cfgSegDone', archived: 'cfgSegArch' } }
  ];
  const CTD_ICO = {
    done: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M2.5 7.5l3 3 6-7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    edit: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M2 12l.8-3L9.5 2.3a1.2 1.2 0 011.7 0l.5.5a1.2 1.2 0 010 1.7L5 11.2 2 12z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
    arch: '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'
  };

  function renderTodoView(v) {
    const box = $(v.box);
    if (!box) return;
    const all = (draft && draft.todos) || (state && state.todos) || [];
    const cnt = segCounts(all);
    const setT = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
    setT(v.cnt.pending, String(cnt.pending));
    setT(v.cnt.done, String(cnt.done));
    setT(v.cnt.archived, String(cnt.archived));

    /* 「一键清空」条固定占位：切换分段时列表位置不动 */
    const bulkSlot = '<div class="td-bulk-slot">' + (todoSeg === 'archived'
      ? '<div class="td-bulk"><span>已作废 ' + cnt.archived + ' 条</span>' +
        '<button class="btn btn-danger btn-sm" type="button" data-bulk="clear-archived">一键清空</button></div>'
      : '') + '</div>';
    const nowMs = Date.now();
    const todayKey = SB.ymdOf(new Date());
    let overdueN = 0;
    let todayN = 0;
    all.forEach((t) => {
      if (groupOf(t) !== 'pending') return;
      if (todoState(t, nowMs) === 'overdue') overdueN += 1;
      if (SB.occursOn(t, todayKey)) todayN += 1;
    });
    setT(v.stats.overdue, '逾期 ' + overdueN);
    setT(v.stats.today, '今日 ' + todayN);
    setT(v.stats.done, '已完成 ' + cnt.done);

    const segRoot = $(v.seg);
    if (segRoot) Array.prototype.forEach.call(segRoot.querySelectorAll('button[data-seg]'), (b) => {
      b.classList.toggle('on', b.dataset.seg === todoSeg);
    });
    const searchEl = $(v.search);
    if (searchEl && document.activeElement !== searchEl && searchEl.value !== todoSearchQ) searchEl.value = todoSearchQ;

    const q = (todoSearchQ || '').trim().toLowerCase();
    let list = all.filter((t) => groupOf(t) === todoSeg);
    if (q) {
      list = list.filter((t) => {
        const title = String(t.title || '').toLowerCase();
        const note = String(t.note || '').toLowerCase();
        return title.indexOf(q) >= 0 || note.indexOf(q) >= 0;
      });
    }
    list = list.sort((a, b) => {
      if (todoSeg === 'done') return (b.doneAt || 0) - (a.doneAt || 0);
      if (a.date !== b.date) return String(a.date || '').localeCompare(String(b.date || ''));
      return String(a.time || '99').localeCompare(String(b.time || '99'));
    });

    if (!list.length) {
      const tips = {
        pending: q ? '没有匹配的待处理待办' : '还没有待处理的待办，点右上角「新建待办」，或在看板用「一句话帮你创建待办？」。',
        done: q ? '没有匹配的已完成待办' : '还没有已完成的待办',
        archived: q ? '没有匹配的已作废待办' : '还没有已作废的待办'
      };
      box.innerHTML = bulkSlot + '<div class="td-empty">' + tips[todoSeg] + '</div>';
      return;
    }

    const GL = { overdue: '逾期', today: '今天', week: '最近 7 天', later: '之后', done: '已完成', archived: '已作废' };
    const WD = ['日', '一', '二', '三', '四', '五', '六'];
    const dayMs = (ymd) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
      return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : 0;
    };
    const todayMs = dayMs(todayKey);
    const info = list.map((t) => {
      const g = groupOf(t);
      const rep = !!(t.repeatType && t.repeatType !== 'none');
      let dShow = t.date || '';
      if (rep && g === 'pending') {
        dShow = SB.occursOn(t, todayKey) ? todayKey : (SB.nextOccurDate(t, todayKey) || t.date || '');
      }
      const overdue = g === 'pending' && !rep && todoState(t, nowMs) === 'overdue';
      let sec = g;
      if (g === 'pending') {
        const diff = Math.round((dayMs(dShow) - todayMs) / 86400000);
        if (overdue || diff < 0) sec = 'overdue';
        else if (diff === 0) sec = 'today';
        else if (diff <= 7) sec = 'week';
        else sec = 'later';
      }
      return { t, g, rep, dShow, sec };
    });

    const rowHtml = (x) => {
      const { t, g, rep, dShow, sec } = x;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dShow || '');
      const dateTxt = m ? (m[2] + '-' + m[3] + ' 周' + WD[new Date(+m[1], +m[2] - 1, +m[3]).getDay()]) : '—';
      const tag = sec === 'overdue' ? '<span class="tl-tag bad">逾期</span>' :
        sec === 'today' ? '<span class="tl-tag today">今天</span>' : '';
      const timeTxt = t.time ? esc(SB.hmText(t.time)) : '全天';
      const repTxt = rep ? '<span class="tl-rep">' + esc(SB.repeatLabel(t)) + '</span>' : '';
      const id = esc(t.id);
      let ops;
      if (g === 'pending') {
        ops = '<button class="tl-op ok" type="button" data-act="done" data-id="' + id + '" title="完成">' + CTD_ICO.done + '</button>' +
          '<button class="tl-op" type="button" data-act="edit" data-id="' + id + '" title="编辑">' + CTD_ICO.edit + '</button>' +
          '<button class="tl-op danger" type="button" data-act="arch" data-id="' + id + '" title="作废">' + CTD_ICO.arch + '</button>';
      } else if (g === 'done') {
        ops = '<button class="tl-op" type="button" data-act="undo" data-id="' + id + '" title="撤销">↺</button>' +
          '<button class="tl-op" type="button" data-act="edit" data-id="' + id + '" title="编辑">' + CTD_ICO.edit + '</button>';
      } else {
        ops = '<button class="tl-op" type="button" data-act="restore" data-id="' + id + '" title="恢复">↺</button>' +
          '<button class="tl-op danger" type="button" data-act="del" data-id="' + id + '" title="删除">🗑</button>';
      }
      const cls = 'tl-row' + (sec === 'overdue' ? ' bad' : sec === 'today' ? ' today' : g === 'done' ? ' done' : g === 'archived' ? ' arch' : '');
      return '<div class="' + cls + '" data-id="' + id + '"><span class="tl-bar"></span>' +
        '<span class="tl-date">' + dateTxt + tag + '</span>' +
        '<span class="tl-time">' + timeTxt + '</span>' +
        '<div class="tl-main"><div class="tl-title">' + esc(t.title || '（未命名）') + '</div>' +
        (t.note ? '<div class="tl-note">' + esc(t.note) + '</div>' : '') + imgsHtml(t, 'td-imgs', '') + '</div>' +
        '<span>' + repTxt + '</span>' +
        '<div class="tl-ops">' + ops + '</div></div>';
    };

    const ORDER = todoSeg === 'pending' ? ['overdue', 'today', 'week', 'later'] : [todoSeg];
    let groupsHtml = '';
    ORDER.forEach((s) => {
      const rows = info.filter((x) => (todoSeg === 'pending' ? x.sec : x.g) === s);
      if (!rows.length) return;
      groupsHtml += '<div class="tl-group"><div class="tl-gh ' +
        (s === 'overdue' ? 'bad' : s === 'today' ? 'today' : '') + '">' + GL[s] + ' · ' + rows.length + '</div>' +
        rows.map(rowHtml).join('') + '</div>';
    });
    box.innerHTML = bulkSlot + '<div class="tl-list">' + groupsHtml + '</div>';
  }

  /* 导出待办为 CSV（Excel 可直接打开） */
  function exportTodosCsv() {
    const list = (draft && draft.todos) || (state && state.todos) || [];
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const stLabel = { pending: '待处理', done: '已完成', archived: '已作废' };
    const rows = [['标题', '内容', '日期', '时间', '重复', '状态']].concat(list.map((t) => [
      t.title, t.note, t.date, t.time ? SB.hmText(t.time) : '',
      (t.repeatType && t.repeatType !== 'none') ? SB.repeatLabel(t) : '', stLabel[groupOf(t)]
    ]));
    const csv = '\ufeff' + rows.map((r) => r.map(q).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = '待办_' + SB.ymdOf(new Date()) + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* 待办一行的操作（独立待办页和配置页「待办」共用） */
  function todoRowAction(btn) {
    if (!btn || !draft) return;
    const id = btn.dataset.id;
    const item = draft.todos.find((t) => t.id === id);
    if (!item) return;
    const act = btn.dataset.act;
    if (act === 'edit') { openTodoEditor(id); return; }
    if (act === 'done') {
      item.done = true; item.doneAt = Date.now(); item.doing = false;
    } else if (act === 'undo') {
      item.done = false; item.doneAt = 0;
    } else if (act === 'arch') {
      item.archived = true;
    } else if (act === 'restore') {
      item.archived = false;
    } else if (act === 'del') {
      if (!confirm('确认彻底删除这条待办？')) return;
      draft.todos = draft.todos.filter((t) => t.id !== id);
    }
    renderTodoPage();
    persistTodos();
  }

  /* ---------- 待办图片 ---------- */
  const TODO_IMG_MAX = 4;
  let todoEditImages = [];
  function imgsHtml(t, wrapCls, imgCls) {
    const list = (t && t.images) || [];
    if (!list.length) return '';
    return '<div class="' + wrapCls + '">' + list.map((src) =>
      '<img' + (imgCls ? ' class="' + imgCls + '"' : '') + ' src="' + esc(src) + '" alt="图片">').join('') + '</div>';
  }
  function openLightbox(src) {
    const box = $('imgLightbox');
    if (!box) return;
    box.querySelector('img').src = src;
    box.classList.add('open');
  }
  function renderTodoEditImgs() {
    const box = $('todoEditImgs');
    if (!box) return;
    let html = todoEditImages.map((src, i) =>
      '<div class="timg-tile"><img src="' + esc(src) + '" alt="图片"><button class="x" type="button" data-del="' + i + '">×</button></div>').join('');
    if (todoEditImages.length < TODO_IMG_MAX) html += '<button class="timg-add" type="button" data-add="1">＋</button>';
    box.innerHTML = html;
  }
  /* 压缩：长边不超过 1280px，转 JPEG，存进浏览器本地也不会太占空间 */
  function compressImage(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('read'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('decode'));
        img.onload = () => {
          const MAXS = 1280;
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          const k = Math.min(1, MAXS / Math.max(w, h));
          w = Math.max(1, Math.round(w * k));
          h = Math.max(1, Math.round(h * k));
          const cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          const cx = cv.getContext('2d');
          cx.fillStyle = '#fff';
          cx.fillRect(0, 0, w, h);
          cx.drawImage(img, 0, 0, w, h);
          resolve(cv.toDataURL('image/jpeg', 0.82));
        };
        img.src = String(fr.result);
      };
      fr.readAsDataURL(file);
    });
  }
  async function addTodoImages(files) {
    const list = Array.prototype.filter.call(files || [], (f) => f && /^image\//.test(f.type));
    if (!list.length) return;
    const err = $('todoEditErr');
    for (let i = 0; i < list.length; i++) {
      if (todoEditImages.length >= TODO_IMG_MAX) {
        if (err) { err.textContent = '最多添加 ' + TODO_IMG_MAX + ' 张图片。'; err.style.display = ''; }
        break;
      }
      try { todoEditImages.push(await compressImage(list[i])); } catch (e) {}
    }
    renderTodoEditImgs();
  }

  /* ---------- 待办编辑弹窗 ---------- */
  function openTodoEditor(id, preferDate) {
    if (!draft) draft = buildDraft(state);
    todoEditId = id || null;
    const item = id ? draft.todos.find((t) => t.id === id) : null;
    $('todoEditTitle').textContent = item ? '编辑待办' : '记一条待办';
    $('todoEditTitleInput').value = item ? (item.title || '') : '';
    $('todoEditNote').value = item ? (item.note || '') : '';
    todoEditImages = item && Array.isArray(item.images) ? item.images.slice(0, TODO_IMG_MAX) : [];
    renderTodoEditImgs();
    if ($('todoEditErr')) { $('todoEditErr').style.display = 'none'; $('todoEditErr').textContent = ''; }
    const mi = curMonth();
    let defaultDate = SB.monthKey(mi.year, mi.month) + '-' + SB.pad(new Date().getDate());
    if (preferDate != null) {
      defaultDate = SB.monthKey(mi.year, mi.month) + '-' + SB.pad(preferDate);
    }
    /* 新建待办不能选过去的日期；编辑已有的保持原样 */
    const tnow = new Date();
    const todayStr = tnow.getFullYear() + '-' + SB.pad(tnow.getMonth() + 1) + '-' + SB.pad(tnow.getDate());
    if (!item && defaultDate < todayStr) defaultDate = todayStr;
    $('todoEditDate').min = item ? '' : todayStr;
    $('todoEditDate').value = (item && item.date) || defaultDate;
    $('todoEditTime').value = (item && SB.hmText(item.time)) || '';

    /* 重复规则 */
    const rt = (item && item.repeatType) || 'none';
    $('todoEditRepeat').value = rt;
    $('todoEditWeekday').value = String((item && item.repeatWeekday != null) ? item.repeatWeekday : 1);
    fillMonthdayOptions((item && item.repeatMonthday) || (item && item.date ? Number(item.date.slice(8, 10)) : 1));
    syncRepeatUI();

    $('todoEditDelete').style.display = item ? '' : 'none';
    $('todoMask').classList.add('open');
    setTimeout(() => { try { $('todoEditTitleInput').focus(); } catch (e) {} }, 30);
  }

  /* 「每月 N 日」下拉：1-31，多余的日期在短月自动跳过 */
  function fillMonthdayOptions(sel) {
    const el = $('todoEditMonthday');
    if (!el) return;
    let html = '';
    for (let i = 1; i <= 31; i++) html += '<option value="' + i + '">每月 ' + i + ' 日</option>';
    el.innerHTML = html;
    el.value = String(Math.min(31, Math.max(1, Number(sel) || 1)));
  }

  /* 按当前重复类型显示对应下拉 + 说明 */
  function syncRepeatUI() {
    const rt = $('todoEditRepeat').value;
    const wd = $('todoEditWeekday');
    const md = $('todoEditMonthday');
    if (wd) wd.style.display = rt === 'weekly' ? '' : 'none';
    if (md) md.style.display = rt === 'monthly' ? '' : 'none';
    const hint = $('todoEditRepeatHint');
    const dateLbl = $('todoEditDateLabel');
    if (dateLbl) dateLbl.textContent = rt === 'none' ? '日期' : '开始日期';
    if (!hint) return;
    let preview = '';
    if (rt === 'daily') preview = '从开始日期起，每天都会出现（时间相同）';
    else if (rt === 'weekly') preview = '从开始日期起，每' + SB.WEEK_FULL[Number(wd ? wd.value : 1)] + '出现';
    else if (rt === 'monthly') preview = '从开始日期起，每月 ' + (md ? md.value : 1) + ' 日出现（短月跳过）';
    else preview = '只在开始日期那一天出现';
    hint.textContent = preview + '。完成后只影响当天那一条，系列继续。';
  }

  function closeTodoEditor() {
    $('todoMask').classList.remove('open');
    todoEditId = null;
  }

  /* 直接写入真实状态（待办页是即时生效，不跟「保存配置」绑定） */
  async function persistTodos() {
    if (!draft) return;
    const todoChanges = diffTodoChanges(state.todos, draft.todos);
    const patch = { todos: JSON.parse(JSON.stringify(draft.todos)) };
    if (todoChanges.length) {
      patch.log = [{ ts: SB.tsLabel(new Date()), person: '', monthLabel: '', changes: todoChanges }]
        .concat(Array.isArray(state.log) ? state.log : []).slice(0, 200);
    }
    state = await SB.Store.set(patch);
    draft.todos = JSON.parse(JSON.stringify(state.todos));
    renderTodoPage();
  }

  async function saveTodoEditor() {
    if (!draft) return;
    const title = ($('todoEditTitleInput').value || '').trim();
    if (!title) { $('todoEditTitleInput').focus(); return; }
    const note = ($('todoEditNote').value || '').trim();
    const date = ($('todoEditDate').value || '').trim();
    const time = SB.hmText($('todoEditTime').value);
    const rt = $('todoEditRepeat').value || 'none';
    const wd = Number($('todoEditWeekday').value) || 0;
    const md = Number($('todoEditMonthday').value) || 1;
    if (!date) { $('todoEditDate').focus(); return; }
    if (!todoEditId) {
      const tn = new Date();
      const today = tn.getFullYear() + '-' + SB.pad(tn.getMonth() + 1) + '-' + SB.pad(tn.getDate());
      if (date < today) {
        const er = $('todoEditErr');
        if (er) { er.textContent = '不能给过去的日期新增待办，请选今天或以后。'; er.style.display = ''; }
        $('todoEditDate').focus();
        return;
      }
    }
    if (todoEditId) {
      const item = draft.todos.find((t) => t.id === todoEditId);
      if (item) {
        item.title = title;
        item.note = note;
        item.date = date;
        item.time = time;
        item.repeatType = rt;
        item.repeatWeekday = wd;
        item.repeatMonthday = md;
        item.images = todoEditImages.slice();
      }
    } else {
      draft.todos.push({
        id: SB.todoId(), title: title, note: note, date: date, time: time,
        repeatType: rt, repeatWeekday: wd, repeatMonthday: md,
        done: false, doneAt: 0, doing: false, archived: false,
        createdAt: Date.now(), notifiedAt: 0, images: todoEditImages.slice()
      });
      todoSeg = 'pending';
    }
    closeTodoEditor();
    renderTodoPage();
    await persistTodos();
  }

  /* ---------------- 批量导入待办（按排班实时映射） ---------------- */
  const BI_REMIND = ['上班时提醒', '下班时提醒', '前一天下班时提醒'];
  const BI_WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  const BI = { step: 1, month: '', start: 1, end: 1, todo: {}, picked: null, rows: [], remindAll: '上班时提醒', bound: false, movedAt: 0 };

  function biPad(n) { return String(n).padStart(2, '0'); }
  function biYmd(dt) { return dt.getFullYear() + '-' + biPad(dt.getMonth() + 1) + '-' + biPad(dt.getDate()); }
  function biDaysIn(ym) { const p = ym.split('-').map(Number); return new Date(p[0], p[1], 0).getDate(); }
  function biLead() {
    const src = draft || state || {};
    const v = Number(src.todoAdvance);
    return v >= 0 ? v : 10;
  }
  function biMinus(hm, n) {
    const p = hm.split(':').map(Number);
    let total = p[0] * 60 + p[1] - n;
    total = ((total % 1440) + 1440) % 1440;
    return biPad(Math.floor(total / 60)) + ':' + biPad(total % 60);
  }
  /* 取某个日期（允许跨月）的排班条目；没有排班返回 null */
  function biDayOf(dt) {
    const key = SB.monthKey(dt.getFullYear(), dt.getMonth() + 1);
    const list = SB.currentDays(state, key) || [];
    return list.find((x) => Number(x.date) === dt.getDate()) || null;
  }
  function biEndHM(day) {
    const sec = SB.dayEndSec(state, day);
    if (sec == null) return null;
    return biPad(Math.floor(sec / 3600) % 24) + ':' + biPad(Math.floor((sec % 3600) / 60));
  }
  /* 按提醒方式得到「班次基准时间」（待办存这个时间，提醒由「提醒设置」的提前分钟决定） */
  function biBase(dt, mode) {
    if (mode === '前一天下班时提醒') {
      const prev = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - 1);
      const pd = biDayOf(prev);
      if (!pd) return { error: '缺少前一天排班数据' };
      if (SB.isRest(state, pd.shift)) return { error: '前一天休息，无下班时间' };
      const hm = biEndHM(pd);
      return hm ? { hm: hm, date: biYmd(prev), prevDay: true } : { error: '前一天班次时间未知' };
    }
    const day = biDayOf(dt);
    if (!day) return { error: '排班里没有这一天' };
    if (SB.isRest(state, day.shift)) return { error: '休息日无班次时间' };
    if (mode === '上班时提醒') {
      const meta = SB.shiftMeta(state, day.shift);
      return meta && meta.start ? { hm: meta.start, date: biYmd(dt) } : { error: '班次时间未知' };
    }
    const hm = biEndHM(day);
    return hm ? { hm: hm, date: biYmd(dt) } : { error: '班次时间未知' };
  }
  function biApply(r) {
    const dt = new Date(r.y, r.m - 1, r.d);
    const was = !!r.error;
    const b = biBase(dt, r.remind);
    r.error = null; r.prevDay = false;
    if (b.error) { r.error = b.error; r.checked = false; r.date = biYmd(dt); }
    else {
      r.base = b.hm;
      r.date = b.date;
      r.prevDay = !!b.prevDay;
      r.shown = biMinus(b.hm, biLead());
      if (was) r.justFixed = true;
    }
  }
  function biBuildRows() {
    const p = BI.month.split('-').map(Number);
    const existing = (draft && draft.todos) || (state && state.todos) || [];
    const rows = [];
    for (let d = BI.start; d <= BI.end; d++) {
      const title = String(BI.todo[d] || '').replace(/\s*\n\s*/g, ' ').trim();
      if (!title) continue;
      const old = BI.rows.find((r) => r.y === p[0] && r.m === p[1] && r.d === d && r.title === title);
      const r = { y: p[0], m: p[1], d: d, date: biYmd(new Date(p[0], p[1] - 1, d)), title: title, remind: old ? old.remind : BI.remindAll, checked: old ? old.checked : true, fresh: !old };
      biApply(r);
      rows.push(r);
    }
    BI.rows = rows;
    biMarkDup();
  }
  /* 时段是否冲突：只看批量导入产生的待办；手动新建、一句话创建的待办不参与 */
  function biIsBatchTodo(t) {
    /* 批量导入的待办：新版带 source 标记；v3.0.22–3.0.23 生成的没有标记，但带 remindType */
    if (t.source) return t.source === 'batch';
    return t.remindType !== undefined;
  }
  /* 时段冲突：同一日期、同一工作时间的所有待办（不论来源），都要提示确认 */
  /* 只有「待处理」的待办才算时段冲突；已完成、已作废、已删除的都不算 */
  function biActive(t) { return !!t && !t.done && !t.archived; }
  function biIsBatchSlot(t, r) {
    return t.date === r.date && (t.time || '') === (r.base || '');
  }
  function biMarkDup() {
    const existing = (((draft && draft.todos) || (state && state.todos) || [])).filter(biActive);
    BI.rows.forEach((r) => {
      r.dup = !r.error && existing.some((t) => biIsBatchSlot(t, r));
      if (r.fresh) { r.checked = !r.dup && !r.error; r.fresh = false; }
      if (r.justFixed) { r.checked = !r.dup; r.justFixed = false; }
    });
  }
  function biDateLabel(ymd) {
    const p = ymd.split('-').map(Number);
    const dt = new Date(p[0], p[1] - 1, p[2]);
    return (p[1]) + '月' + p[2] + '日 周' + BI_WEEK[dt.getDay()];
  }
  function biWillImport() { return BI.rows.filter((r) => r.checked && !r.error && (!r.dup || r.mode)); }

  function biMonthOptions() {
    const keys = SB.availableMonths(state);
    return keys;
  }
  function biSetMonth(ym) {
    BI.month = ym;
    const n = biDaysIn(ym);
    BI.start = 1; BI.end = n; BI.todo = {}; BI.picked = null; BI.rows = [];
  }
  function biFillSelects() {
    const n = biDaysIn(BI.month);
    let opts = '';
    for (let d = 1; d <= n; d++) opts += '<option value="' + d + '">' + d + '日</option>';
    $('biStart').innerHTML = opts; $('biEnd').innerHTML = opts;
    $('biStart').value = BI.start; $('biEnd').value = BI.end;
    $('biMonth').innerHTML = biMonthOptions().map((k) => {
      const p = k.split('-');
      return '<option value="' + k + '">' + p[0] + '年' + Number(p[1]) + '月</option>';
    }).join('');
    $('biMonth').value = BI.month;
  }

  function biHead(days, label) {
    const p = BI.month.split('-').map(Number);
    let h = '<thead><tr><th class="bi-rowh">' + label + '</th>';
    days.forEach((d) => {
      const w = new Date(p[0], p[1] - 1, d).getDay();
      const cls = w === 0 ? 'sun' : (w === 6 ? 'sat' : '');
      h += '<th class="' + cls + (BI.picked === d ? ' picked' : '') + '" data-d="' + d + '">' + d + '<small>周' + BI_WEEK[w] + '</small></th>';
    });
    return h + '</tr></thead>';
  }
  function biCols(n) {
    let c = '<colgroup><col style="width:84px">';
    for (let i = 0; i < n; i++) c += '<col style="width:96px">';
    return c + '</colgroup>';
  }
  function biRenderGrid() {
    const hasMonth = !!BI.month;
    $('biEmpty').classList.toggle('hidden', hasMonth);
    $('biArea').classList.toggle('hidden', !hasMonth);
    if (!hasMonth) return;
    const p = BI.month.split('-').map(Number);
    const days = [];
    for (let d = BI.start; d <= BI.end; d++) days.push(d);
    const tw = 84 + 96 * days.length + 'px';
    const ro = (label, pick, cls) => '<tr><td class="bi-rowh">' + label + '</td>' + days.map((d) => {
      const w = new Date(p[0], p[1] - 1, d).getDay();
      const wc = w === 0 ? 'sun' : (w === 6 ? 'sat' : '');
      const dayObj = biDayOf(new Date(p[0], p[1] - 1, d)) || {};
      const v = String(pick(dayObj) || '');
      const extra = cls === 'note' ? (v ? ' note' : ' note empty') : '';
      return '<td class="bi-ro ' + wc + extra + (BI.picked === d ? ' picked' : '') + '" title="' + esc(v) + '">' + esc(v || '—') + '</td>';
    }).join('') + '</tr>';
    $('biMap').style.width = tw;
    $('biMap').innerHTML = biCols(days.length) + biHead(days, '日期') +
      '<tbody>' + ro('班次', (x) => x.shift, '') + ro('就餐时间', (x) => (x.meal && x.meal !== '无' ? x.meal : ''), '') +
      ro('备注', (x) => x.note, 'note') + '</tbody>';
    $('biTodo').style.width = tw;
    $('biTodo').innerHTML = biCols(days.length) + biHead(days, '待办导入') + '<tbody><tr><td class="bi-rowh">填写</td>' +
      days.map((d) => {
        const w = new Date(p[0], p[1] - 1, d).getDay();
        const cls = w === 0 ? 'sun' : (w === 6 ? 'sat' : '');
        const v = BI.todo[d] || '';
        return '<td class="bi-cell ' + cls + (BI.picked === d ? ' picked' : '') + '"><textarea class="bi-tx' + (v ? ' filled' : '') + '" data-d="' + d +
          '" aria-label="' + d + '日待办" rows="2">' + esc(v) + '</textarea></td>';
      }).join('') + '</tr></tbody>';
    biFit();
  }
  /* 填写格字体固定与日期一致（不再自动缩放），文字自动换行 */
  function biFit() {
    document.querySelectorAll('#biTodo textarea.bi-tx').forEach((el) => { el.style.fontSize = ''; });
  }

  function biRenderPrev() {
    const rows = BI.rows, total = rows.length;
    const err = rows.filter((r) => r.error).length;
    const dup = rows.filter((r) => r.dup).length;
    $('biSummary').innerHTML =
      '<span class="bi-chip all">待办 ' + total + ' 条</span>' +
      '<span class="bi-chip ok">可导入 ' + (total - dup - err) + '</span>' +
      '<span class="bi-chip dup">时段已有 ' + dup + '</span>' +
      '<span class="bi-chip err">异常 ' + err + '</span>';
    $('biSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.remind === BI.remindAll));
    if (!total) {
      $('biPrevBody').innerHTML = '<tr><td colspan="6" class="bi-hint" style="padding:18px;text-align:center">范围内的「待办导入」行还没有内容</td></tr>';
    } else {
      $('biPrevBody').innerHTML = rows.map((r, i) => {
        let st, cls = '';
        if (r.error) { st = '<span class="bi-tag err">异常</span> <span class="bi-err" title="' + esc(r.error) + '">' + esc(r.error) + '</span>'; cls = 'bad'; }
        else if (r.dup) { st = '<span class="bi-tag dup">时段已有</span>' + (r.mode ? '<span class="bi-cfm">已确认重复添加</span>' : ''); cls = 'dup'; }
        else st = '<span class="bi-tag ok">可导入</span>';
        /* 时间列显示工作时间（班次时间），不是提醒时间 */
        const timeCell = r.error ? '<span class="bi-hint">—</span>' : (r.prevDay ? '前一天 ' : '') + esc(r.base);
        return '<tr class="' + cls + '">' +
          '<td><input type="checkbox" data-i="' + i + '"' + (r.checked ? ' checked' : '') + (r.error ? ' disabled' : '') + '></td>' +
          '<td>' + esc(biDateLabel(r.date)) + '</td>' +
          '<td>' + esc(r.title) + '</td>' +
          '<td>' + timeCell + '</td>' +
          '<td><select class="bi-rsel" data-i="' + i + '">' + BI_REMIND.map((o) => '<option value="' + o + '"' + (r.remind === o ? ' selected' : '') + '>' + o + '</option>').join('') + '</select></td>' +
          '<td>' + st + '</td></tr>';
      }).join('');
    }
    const on = rows.filter((r) => r.checked).length;
    $('biCheckAll').checked = total > 0 && on === total;
    $('biCheckAll').indeterminate = on > 0 && on < total;
    biRenderNext();
  }
  function biRenderNext() {
    const n = BI.step === 2 ? biWillImport().length : 0;
    const btn = $('biNext');
    if (BI.step === 2) { btn.textContent = '导入 ' + n + ' 条待办'; btn.disabled = n === 0; }
  }
  function biRenderStep() {
    const s = BI.step;
    document.querySelectorAll('#batchMask [data-bi]').forEach((el) => el.classList.toggle('hidden', Number(el.dataset.bi) !== s));
    document.querySelectorAll('#batchMask .bi-step').forEach((el) => {
      const n = Number(el.dataset.step);
      el.classList.toggle('on', n === s);
      el.classList.toggle('done', n < s);
      el.querySelector('b').textContent = n < s ? '✓' : n;
    });
    $('biBack').classList.toggle('hidden', s === 1 || s === 3);
    $('biCancel').classList.toggle('hidden', s === 3);
    const next = $('biNext');
    next.classList.toggle('hidden', s === 3);
    next.disabled = false;
    if (s === 1) next.textContent = '下一步：检查';
    if (s === 2) biRenderNext();
    if (s === 3) next.textContent = '完成';
  }

  function biOpen() {
    if (!state) return;
    if (!draft) draft = buildDraft(state);
    /* 以已保存的待办为准：别的页面里删除的待办不能再算作「时段已有」 */
    draft.todos = JSON.parse(JSON.stringify(state.todos || []));
    const months = biMonthOptions();
    if (!months.length) { qtToast('还没有导入排班，先在班次配置里导入排班表'); return; }
    const nowKey = SB.monthKey(new Date().getFullYear(), new Date().getMonth() + 1);
    biSetMonth(months.indexOf(nowKey) >= 0 ? nowKey : months[months.length - 1]);
    BI.step = 1; BI.rows = []; BI.remindAll = '上班时提醒';
    biFillSelects();
    biRenderGrid();
    biRenderStep();
    $('batchMask').classList.add('open');
  }
  function biClose() { $('batchMask').classList.remove('open'); }

  /* 同一日期、同一时段已有待办的（即将导入的）行 */
  /* 勾选「时段已有」的待办时，立即确认：保留原有并添加 / 覆盖原有并添加 / 取消（取消则不勾选） */
  let biPending = [];
  /* 时间或提醒方式改变后：已勾选、且变成「时段已有」但还没确认的，弹出确认 */
  function biAfterChange() {
    const need = BI.rows.filter((r) => r.checked && r.dup && !r.mode && !r.error);
    if (need.length) biAskDup(need);
    biRenderPrev();
  }
  function biAskDup(list) {
    biPending = list;
    const existing = ((draft && draft.todos) || []).filter(biActive);
    $('biConfirmList').innerHTML = list.map((r) => {
      const old = existing.filter((t) => biIsBatchSlot(t, r));
      return '<div class="bi-cline">' + esc(biDateLabel(r.date)) + ' ' + esc(r.base) + '　已有「' + esc(old.map((t) => t.title).join('、')) + '」　→　将加入「' + esc(r.title) + '」</div>';
    }).join('');
    $('biConfirm').classList.remove('hidden');
  }
  function biImport() {
    const picks = biWillImport();
    if (!picks.length) { qtToast('没有勾选可导入的待办，请先在上一步勾选'); return; }
    if (!draft) draft = buildDraft(state);
    let added = 0, removed = 0;
    picks.forEach((r) => {
      if (r.dup && r.mode === 'overwrite') {
        const before = draft.todos.length;
        draft.todos = draft.todos.filter((t) => !(biIsBatchSlot(t, r) && biActive(t)));
        removed += before - draft.todos.length;
      }
      draft.todos.push({
        id: SB.todoId(), source: 'batch', title: r.title, note: '', date: r.date, time: r.base || '', remindType: r.remind,
        repeatType: 'none', repeatWeekday: 0, repeatMonthday: 1,
        done: false, doneAt: 0, doing: false, archived: false, createdAt: Date.now(), notifiedAt: 0, images: []
      });
      added++;
    });
    const skipped = BI.rows.length - picks.length;
    BI.step = 3;
    $('biDoneT').textContent = '已导入 ' + picks.length + ' 条待办';
    $('biDoneS').textContent = '新增 ' + added + ' 条' + (removed ? '，覆盖删除原有 ' + removed + ' 条' : '') + (skipped ? '，未导入 ' + skipped + ' 条' : '');
    biRenderStep();
    persistTodos();
    qtToast('已导入 ' + added + ' 条待办' + (removed ? '，覆盖 ' + removed + ' 条' : ''));
  }

  function biBind() {
    if (BI.bound) return;
    BI.bound = true;
    $('biClose').addEventListener('click', biClose);
    $('biCancel').addEventListener('click', biClose);
    $('biCAdd').addEventListener('click', () => { biPending.forEach((r) => { r.mode = 'add'; }); biPending = []; $('biConfirm').classList.add('hidden'); biRenderPrev(); });
    $('biCOver').addEventListener('click', () => { biPending.forEach((r) => { r.mode = 'overwrite'; }); biPending = []; $('biConfirm').classList.add('hidden'); biRenderPrev(); });
    $('biCCancel').addEventListener('click', () => { biPending.forEach((r) => { r.checked = false; r.mode = undefined; }); biPending = []; $('biConfirm').classList.add('hidden'); biRenderPrev(); });
    $('batchMask').addEventListener('click', (e) => { if (e.target === $('batchMask')) biClose(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('batchMask').classList.contains('open')) biClose(); });
    $('biMonth').addEventListener('change', (e) => { biSetMonth(e.target.value); biFillSelects(); biRenderGrid(); });
    $('biStart').addEventListener('change', (e) => { BI.start = Number(e.target.value); if (BI.start > BI.end) BI.end = BI.start; biFillSelects(); biRenderGrid(); });
    $('biEnd').addEventListener('change', (e) => { BI.end = Number(e.target.value); if (BI.end < BI.start) BI.start = BI.end; biFillSelects(); biRenderGrid(); });
    $('biClear').addEventListener('click', () => { BI.todo = {}; biRenderGrid(); });
    $('biArea').addEventListener('click', (e) => {
      const th = e.target.closest('th[data-d]');
      if (!th) return;
      BI.picked = Number(th.dataset.d);
      biRenderGrid();
      const inp = $('biTodo').querySelector('textarea[data-d="' + BI.picked + '"]');
      if (inp) inp.focus();
    });
    $('biArea').addEventListener('input', (e) => {
      const el = e.target;
      if (!el.classList.contains('bi-tx')) return;
      BI.todo[Number(el.dataset.d)] = el.value;
      el.classList.toggle('filled', !!el.value);
      biFit();
    });
    $('biArea').addEventListener('paste', (e) => {
      const el = e.target;
      if (!el.classList.contains('bi-tx')) return;
      const cd = e.clipboardData || window.clipboardData;
      const text = (cd && (cd.getData('text/plain') || cd.getData('text'))) || '';
      const line = text.replace(/\r/g, '').split('\n').filter((l) => l.length)[0] || '';
      const vals = line.split('\t').map((s) => s.trim());
      if (vals.length <= 1) return;
      e.preventDefault();
      const start = Number(el.dataset.d);
      let n = 0;
      vals.forEach((v, k) => { const d = start + k; if (d >= BI.start && d <= BI.end) { BI.todo[d] = v; n++; } });
      biRenderGrid();
      qtToast('已粘贴 ' + n + ' 条待办');
    });
    $('biBack').addEventListener('click', () => { if (BI.step === 2) { BI.step = 1; biRenderStep(); } });
    $('biNext').addEventListener('click', (e) => {
      try { biNextClick(e); } catch (err) { console.error('批量导入出错', err); qtToast('批量导入出错：' + (err && err.message ? err.message : err)); }
    });
    function biNextClick(e) {
      /* 双击（第二次 click 的 detail>1）或换步后短时间内的重复点击，不能直接跳过第二步导入 */
      if (e && e.detail > 1) return;
      if (BI.step === 2 && Date.now() - (BI.movedAt || 0) < 800) return;
      if (BI.step === 1) {
        biBuildRows();
        if (!BI.rows.length) { qtToast('请先在「待办导入」行填写内容'); return; }
        BI.step = 2; BI.movedAt = Date.now(); biRenderStep(); biAfterChange();
      } else if (BI.step === 2) biImport();
      else biClose();
    }
    $('biSeg').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      BI.remindAll = b.dataset.remind;
      BI.rows.forEach((r) => { r.remind = BI.remindAll; biApply(r); });
      biMarkDup(); biAfterChange();
    }));
    $('biPrevBody').addEventListener('change', (e) => {
      const t = e.target;
      if (t.classList.contains('bi-rsel')) {
        const r = BI.rows[Number(t.dataset.i)];
        r.remind = t.value; biApply(r); biMarkDup(); biAfterChange();
        return;
      }
      const i = Number(t.dataset.i);
      if (t.type === 'checkbox' && !isNaN(i) && BI.rows[i] && !BI.rows[i].error) {
        const r = BI.rows[i];
        r.checked = t.checked;
        if (!t.checked) r.mode = undefined;
        if (t.checked && r.dup && !r.mode) biAskDup([r]);
        biRenderPrev();
      }
    });
    $('biCheckAll').addEventListener('change', (e) => {
      const on = e.target.checked;
      BI.rows.forEach((r) => { if (!r.error) { r.checked = on; if (!on) r.mode = undefined; } });
      const need = on ? BI.rows.filter((r) => r.checked && r.dup && !r.mode) : [];
      if (need.length) biAskDup(need);
      biRenderPrev();
    });
    window.addEventListener('resize', biFit);
  }
  function openBatchImport() { biBind(); biOpen(); }

  /* ---------------- 提醒弹窗（待办 / 就餐共用） ---------------- */
  const ICON_TODO = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none">' +
    '<path d="M12 8.6V13" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' +
    '<circle cx="12" cy="16.3" r="1.05" fill="currentColor"/>' +
    '<path d="M12 3.2a8.8 8.8 0 1 0 0 17.6 8.8 8.8 0 0 0 0-17.6Z" stroke="currentColor" stroke-width="1.7"/></svg>';
  const ICON_OT = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none">' +
    '<circle cx="12" cy="12" r="8.4" stroke="currentColor" stroke-width="1.8"/>' +
    '<path d="M12 7.4V12l3.1 1.9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_MEAL = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none">' +
    '<path d="M6 3.5v7.2a2.4 2.4 0 0 0 4.8 0V3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
    '<path d="M8.4 10.7V20.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
    '<path d="M16.6 3.5c1.6 0 2.6 1.6 2.6 3.8s-1 3.6-2.6 3.6-2.6-1.4-2.6-3.6 1-3.8 2.6-3.8Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>' +
    '<path d="M16.6 11.1V20.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

  let remindDate = 0;
  let remindOpenUrl = '';
  /* 当前打开的提醒上下文，用于按分钟刷新「还有 X 分钟」文案 */
  let activeRemind = null; /* { kind, pick?, day? } */

  function showRemind(opt) {
    const o = opt || {};
    $('remindTitle').innerHTML = o.title || '';
    $('remindSub').innerHTML = o.sub || '';
    $('remindIcon').innerHTML = o.icon || '';
    document.documentElement.style.setProperty('--remind-color', o.color || themeColor('todoOverdue'));
    if (o.items && o.items.length) {
      $('remindList').style.display = '';
      $('remindList').innerHTML = o.items.map((it, i) => (
        '<div class="ri"><span class="rn">' + (i + 1) + '</span><span class="rt">' + esc(it) + '</span></div>'
      )).join('');
    } else {
      $('remindList').style.display = 'none';
      $('remindList').innerHTML = '';
    }
    const viewBtn = $('remindView');
    const hasView = !!(o.viewLabel && String(o.viewLabel).trim());
    viewBtn.textContent = hasView ? o.viewLabel : '';
    viewBtn.style.display = hasView ? '' : 'none';
    const kn = $('remindKnow');
    if (kn) kn.textContent = o.knowLabel || '知道了';
    const hint = document.querySelector('.remind-hint');
    if (hint) hint.textContent = '提醒不会自动消失，点「' + (o.knowLabel || '知道了') + '」关闭';
    $('remindMask').dataset.kind = o.kind || 'todo';
    remindDate = o.day || 0;
    $('remindMask').classList.add('open');
  }
  function closeRemind() {
    $('remindMask').classList.remove('open');
    activeRemind = null;
  }

  /* 弹窗仍打开时，每秒刷新标题/副文案里的倒计时（按分钟变化） */
  function refreshOpenRemind() {
    if (!activeRemind || !$('remindMask').classList.contains('open')) return;
    const k = activeRemind.kind;
    if (k === 'todo') {
      const pick = activeRemind.pick;
      const mi = curMonth();
      const today = todosOnDate(mi.year, mi.month, new Date().getDate()).filter((t) => !t.done && !t.doing);
      let list = (pick && pick.length) ? pick.slice() : today;
      list = list.slice().sort((a, b) => (todoDueMs(a) - todoDueMs(b)));
      const first = list[0];
      const now = Date.now();
      const vars = {
        count: today.length || list.length, countCn: SB.cnNum(today.length || list.length),
        dueCount: list.length, dueCountCn: SB.cnNum(list.length),
        first: first ? first.title : '', title: first ? first.title : '',
        time: (first && first.time) ? SB.hmText(first.time) : '今天',
        remain: first ? SB.fmtRemain(todoDueMs(first), now) : '',
        after: first ? SB.fmtAfter(todoDueMs(first), now) : '',
        date: SB.monthKey(mi.year, mi.month) + '-' + SB.pad(new Date().getDate())
      };
      $('remindTitle').innerHTML = SB.fillTemplateHtml(tplText('todoDueTitle'), vars, SB.HIGHLIGHT_KEYS.todoDueTitle);
      $('remindSub').innerHTML = SB.fillTemplateHtml(tplText('todoDueSub'), vars, SB.HIGHLIGHT_KEYS.todoDueSub);
    } else if (k === 'meal') {
      const useDay = activeRemind.day || new Date().getDate();
      const mi = curMonth();
      const person = curPerson();
      const m = state.months[curMonthKey()];
      const d = ((m && m.people[person]) || []).find((x) => x.date === useDay);
      if (!d) return;
      const at = SB.mealRemindAt(state, d, mi.year, mi.month);
      const vars = {
        mealTime: d.meal ? SB.hmText(String(d.meal).split(/[-–—～~]/)[0]) : '12:00',
        advance: state.mealAdvance,
        mealRange: d.meal || '',
        date: SB.monthKey(mi.year, mi.month) + '-' + SB.pad(useDay)
      };
      /* 计算距离就餐还有多少分钟，动态写进标题 */
      let remainMin = '';
      if (d.meal) {
        const startHm = String(d.meal).split(/[-–—～~]/)[0];
        const tm = /^(\d{1,2}):(\d{2})$/.exec(SB.hmText(startHm));
        if (tm) {
          const mealMs = new Date(mi.year, mi.month - 1, useDay, Number(tm[1]), Number(tm[2]), 0, 0).getTime();
          const diff = Math.max(0, Math.round((mealMs - Date.now()) / 60000));
          remainMin = String(diff);
        }
      }
      vars.remain = remainMin ? (remainMin + ' 分钟') : '';
      vars.after = remainMin ? (remainMin + ' 分钟') : '';
      let title = SB.fillTemplateHtml(tplText('mealTitle'), vars, SB.HIGHLIGHT_KEYS.mealTitle);
      /* 若模板含「还有 {advance} 分钟」类，也尝试用实时剩余分钟替换常见文案 */
      if (remainMin !== '') {
        title = title.replace(/还有\s*\d+\s*分钟/g, '还有 ' + remainMin + ' 分钟');
        title = title.replace(/\{advance\}/g, remainMin);
      }
      $('remindTitle').innerHTML = title;
      $('remindSub').innerHTML = SB.fillTemplateHtml(tplText('mealSub'), vars, SB.HIGHLIGHT_KEYS.mealSub) +
        (at ? ' · 提醒时间 ' + SB.pad(at.getHours()) + ':' + SB.pad(at.getMinutes()) : '');
    }
  }

  /* 提醒按钮文字（可在配置里改） */
  function tplText(key) {
    return SB.tplOf(state || {}, key);
  }

  function remindTodo(pick) {
    const mi = curMonth();
    const today = todosOnDate(mi.year, mi.month, new Date().getDate()).filter((t) => !t.done && !t.doing);
    /* 传入实际到点的那批；没传就用今天全部待办 */
    let list = (pick && pick.length) ? pick.slice() : today;
    list = list.slice().sort((a, b) => (todoDueMs(a) - todoDueMs(b)));
    const first = list[0];
    const vars0 = { count: list.length, countCn: SB.cnNum(list.length) };
    const now = Date.now();
    const vars = {
      count: today.length || list.length, countCn: SB.cnNum(today.length || list.length),
      dueCount: list.length, dueCountCn: SB.cnNum(list.length),
      first: first ? first.title : '', title: first ? first.title : '',
      time: (first && first.time) ? SB.hmText(first.time) : '今天',
      remain: first ? SB.fmtRemain(todoDueMs(first), now) : '',
      after: first ? SB.fmtAfter(todoDueMs(first), now) : '',
      date: SB.monthKey(mi.year, mi.month) + '-' + SB.pad(new Date().getDate())
    };
    void vars0;
    activeRemind = { kind: 'todo', pick: list };
    showRemind({
      kind: 'todo',
      day: new Date().getDate(),
      title: SB.fillTemplateHtml(tplText('todoDueTitle'), vars, SB.HIGHLIGHT_KEYS.todoDueTitle),
      sub: SB.fillTemplateHtml(tplText('todoDueSub'), vars, SB.HIGHLIGHT_KEYS.todoDueSub),
      icon: ICON_TODO,
      color: themeColor('todoOverdue'),
      items: list.map((t) => t.title + (t.time ? '（' + SB.hmText(t.time) + '）' : '')),
      viewLabel: tplText('todoGo'),
      knowLabel: tplText('know')
    });
  }

  /* 每日待办汇总提醒（固定时点 / 当天首次打开） */
  function remindTodoDaily() {
    const mi = curMonth();
    const list = todosOnDate(mi.year, mi.month, new Date().getDate()).filter((t) => !t.done && !t.doing);
    const first = list[0];
    const vars = {
      count: list.length, countCn: SB.cnNum(list.length),
      dueCount: list.length, dueCountCn: SB.cnNum(list.length),
      time: first && first.time ? SB.hmText(first.time) : '今天',
      remain: '', after: first ? SB.fmtAfter(todoDueMs(first), Date.now()) : '',
      date: SB.monthKey(mi.year, mi.month) + '-' + SB.pad(new Date().getDate())
    };
    showRemind({
      kind: 'todo',
      day: new Date().getDate(),
      title: SB.fillTemplateHtml(tplText('todoDailyTitle'), vars, SB.HIGHLIGHT_KEYS.todoDailyTitle),
      sub: SB.fillTemplateHtml(tplText('todoDailySub'), vars, SB.HIGHLIGHT_KEYS.todoDailySub),
      icon: ICON_TODO,
      color: themeColor('todoOverdue'),
      items: list.map((t) => t.title + (t.time ? '（' + SB.hmText(t.time) + '）' : '')),
      viewLabel: tplText('todoGo'),
      knowLabel: tplText('know')
    });
  }

  function remindMeal(day) {
    const mi = curMonth();
    const person = curPerson();
    const m = state.months[curMonthKey()];
    const useDay = day || new Date().getDate();
    const d = ((m && m.people[person]) || []).find((x) => x.date === useDay);
    if (!d) return;
    const at = SB.mealRemindAt(state, d, mi.year, mi.month);
    const vars = {
      mealTime: d.meal ? SB.hmText(String(d.meal).split(/[-–—～~]/)[0]) : '12:00',
      advance: state.mealAdvance,
      mealRange: d.meal || '',
      date: SB.monthKey(mi.year, mi.month) + '-' + SB.pad(useDay)
    };
    activeRemind = { kind: 'meal', day: useDay };
    showRemind({
      kind: 'meal',
      day: useDay,
      title: SB.fillTemplateHtml(tplText('mealTitle'), vars, SB.HIGHLIGHT_KEYS.mealTitle),
      sub: SB.fillTemplateHtml(tplText('mealSub'), vars, SB.HIGHLIGHT_KEYS.mealSub) +
        (at ? ' · 提醒时间 ' + SB.pad(at.getHours()) + ':' + SB.pad(at.getMinutes()) : ''),
      icon: ICON_MEAL,
      color: themeColor('otColor'),
      items: [],
      viewLabel: tplText('mealGo'),
      knowLabel: tplText('know')
    });
  }

  /* 刚打开看板时不要立刻挡屏：延后 1.2 秒再弹（期间用户已在看板上了） */
  const openedAt = Date.now();
  function deferRemind(fn) {
    const run = () => {
      /* 期间可能已经切到待办页 / 配置页，这时不要再弹 */
      if (view !== 'board') return;
      if ($('remindMask').classList.contains('open')) return;
      if ($('sheetMask').classList.contains('open')) return;
      if ($('todoMask') && $('todoMask').classList.contains('open')) return;
      fn();
    };
    const wait = Math.max(0, 1200 - (Date.now() - openedAt));
    if (wait <= 0) run();
    else setTimeout(run, wait);
  }

  /* 前端到点检查：待办 / 就餐，各只弹一次
     已提醒记录持久化在 state.fired 里（键含日期），重启/保存配置后不会重复弹 */
  function firedMap() {
    if (!state.fired || typeof state.fired !== 'object') state.fired = {};
    return state.fired;
  }
  function markFired(key) {
    const f = firedMap();
    f[key] = Date.now();
    /* 只保留最近 30 天，避免无限增长 */
    const cutoff = Date.now() - 30 * 86400000;
    Object.keys(f).forEach((k) => { if (f[k] < cutoff) delete f[k]; });
    SB.Store.set({ fired: f });
  }
  function checkDueReminders() {
    /* 弹窗模式：提醒由工作台顶栏的居中胶囊负责，看板内不再叠一层全屏遮罩 */
    if (isPanel) return;
    /* 正在配置页 / 已有弹窗时不要叠加提醒，避免打断操作 */
    if (view !== 'board') return;
    if ($('remindMask').classList.contains('open')) return;
    if ($('sheetMask').classList.contains('open')) return;

    const now = new Date();
    const nowMs = now.getTime();
    const mi = curMonth();
    const isThisMonth = now.getFullYear() === mi.year && (now.getMonth() + 1) === mi.month;
    if (!isThisMonth) return;

    const fired = firedMap();

    /* 待办：同一天同一组待办只提醒一次 */
    if (state.todoNotify !== false) {
      const tAdv = Number(state.todoAdvance) >= 0 ? Number(state.todoAdvance) : 10;
      const dueList = (state.todos || []).filter((t) => {
        if (!t || t.done || t.archived || t.doing) return false;
        const due = todoDueMs(t);
        return due && due - tAdv * 60000 <= nowMs;
      });
      if (dueList.length) {
        const key = 'todo:' + mi.year + '-' + mi.month + '-' + now.getDate();
        if (!fired[key]) {
          markFired(key);
          const batch = dueList.slice();
          deferRemind(() => remindTodo(batch));
        }
      }
    }

    /* 每日待办汇总：固定时点 / 首次打开（独立页面时由前端弹；弹窗模式由顶栏胶囊负责） */
    if (state.dailyTodoOn !== false) {
      const todayTodos = (state.todos || []).filter((t) => t && !t.done && !t.archived && !t.doing && t.date ===
        SB.monthKey(mi.year, mi.month) + '-' + SB.pad(now.getDate()));
      if (todayTodos.length) {
        let reach = state.dailyTodoMode === 'first';
        if (!reach) {
          const tm = /^(\d{1,2}):(\d{2})$/.exec(String(state.dailyTodoAt || '09:00'));
          if (tm) reach = nowMs >= new Date(now.getFullYear(), now.getMonth(), now.getDate(),
            Number(tm[1]), Number(tm[2]), 0, 0).getTime();
        }
        const key = 'daily:' + mi.year + '-' + mi.month + '-' + now.getDate();
        if (reach && !fired[key]) {
          markFired(key);
          deferRemind(() => remindTodoDaily());
        }
      }
    }

    /* 就餐：当天该就餐时段只提醒一次 */
    if (state.mealNotify !== false) {
      const person = curPerson();
      const m = state.months[curMonthKey()];
      const d = ((m && m.people[person]) || []).find((x) => x.date === now.getDate());
      if (d) {
        const at = SB.mealRemindAt(state, d, mi.year, mi.month);
        if (at && at.getTime() <= nowMs) {
          const key = 'meal:' + mi.year + '-' + mi.month + '-' + now.getDate() + ':' + d.meal;
          if (!fired[key]) {
            markFired(key);
            deferRemind(() => remindMeal(d.date));
          }
        }
      }
    }
  }

  /* 测试通知（在「提醒设置 → 提醒位置」里）：
     ① 在工作台顶栏弹一条测试提醒（位置跟滑块一致）② 同时发一条系统通知，并把结果写在按钮下面 */
  function testNotify() {
    const hint = $('cfgNotifyHint');
    const say = (text, kind) => {
      if (!hint) return;
      hint.textContent = text;
      hint.style.color = kind === 'err' ? '#b4432f' : (kind === 'ok' ? '#2f7a4d' : '');
    };
    const TIP = '请在 Windows「设置 → 系统 → 通知」里确认 Google Chrome / Edge 已开启通知，并关闭「专注助手 / 勿扰」。';

    /* ① 顶栏胶囊 */
    let pillMsg = '';
    if (isPanel && draft) {
      try {
        window.parent.postMessage({
          type: 'shift-board-pill-preview', align: draft.pillAlign, top: draft.pillTop
        }, '*');
        pillMsg = '顶栏测试提醒已弹出（8 秒后收起）';
      } catch (e) {}
    } else if (!isPanel) {
      try {
        showRemind({
          kind: 'todo', day: new Date().getDate(),
          title: '测试提醒', sub: '如果你看到这条提醒，说明顶栏提醒正常',
          icon: ICON_TODO, color: themeColor('todoOverdue'),
          items: []
          /* 测试提醒只保留「知道了」，不显示第二个按钮 */
        });
        pillMsg = '看板内测试提醒已弹出';
      } catch (e) {}
    }

    /* ② 系统通知 */
    say(pillMsg ? pillMsg + '，正在发送系统通知…' : '正在发送系统通知…');
    let done = false;
    const finish = (res, errText) => {
      if (done) return;
      done = true;
      const head = pillMsg ? pillMsg + '；' : '';
      if (res && res.ok) {
        say(head + '系统通知已发出，请看屏幕右下角（Windows 通知中心）。如果没看到：' + TIP, 'ok');
      } else if (res && res.level === 'denied') {
        say(head + '系统通知被浏览器拒绝了。' + TIP, 'err');
      } else {
        say(head + '系统通知没有发出去' + (errText || (res && res.error) ? '（' + (errText || res.error) + '）' : '') + '。' + TIP, 'err');
      }
    };
    try {
      chrome.runtime.sendMessage({ type: 'shift-board-test-notify' }, (res) => {
        const le = chrome.runtime.lastError;
        finish(res, le ? le.message : '');
      });
      setTimeout(() => finish(null, '后台没有响应，请到 chrome://extensions 点「重新加载」'), 4000);
    } catch (e) {
      finish(null, '当前环境不支持系统通知');
    }
  }

  /* ---------------- 配置（草稿 + 保存） ---------------- */
  function buildDraft(src) {
    return {
      enabled: src.enabled !== false,
      showCountdown: src.showCountdown !== false,
      showNextRest: src.showNextRest !== false,
      todoNotify: src.todoNotify !== false,
      entryBadge: src.entryBadge !== false,
      todoAdvance: Number(src.todoAdvance) >= 0 ? Number(src.todoAdvance) : 10,
      dailyTodoOn: src.dailyTodoOn !== false,
      dailyTodoMode: src.dailyTodoMode === 'first' ? 'first' : 'time',
      dailyTodoAt: SB.hmText(src.dailyTodoAt) || '09:00',
      mealNotify: src.mealNotify !== false,
      mealAdvance: Number(src.mealAdvance) > 0 ? Number(src.mealAdvance) : 10,
      tplTodoDueTitle: SB.tplOf(src, 'todoDueTitle'),
      tplTodoDueSub: SB.tplOf(src, 'todoDueSub'),
      tplTodoDailyTitle: SB.tplOf(src, 'todoDailyTitle'),
      tplTodoDailySub: SB.tplOf(src, 'todoDailySub'),
      tplMealTitle: SB.tplOf(src, 'mealTitle'),
      tplMealSub: SB.tplOf(src, 'mealSub'),
      otNotify: src.otNotify !== false,
      otNextDayAt: SB.hmText(src.otNextDayAt) || '09:00',
      otHours: Number(src.otHours) > 0 ? Number(src.otHours) : 1,
      otLookback: [0, 7, 14, 30].indexOf(Number(src.otLookback)) >= 0 ? Number(src.otLookback) : 30,
      otKeyword: src.otKeyword || 'IQR48731491',
      otBase: src.otBase || 'https://im-m.tuhu.cn/admin_gray//#/historyMessage/historyMessageList',
      otList: JSON.parse(JSON.stringify(src.otList || [])),
      otOverrides: JSON.parse(JSON.stringify(src.otOverrides || {})),
      otIgnored: JSON.parse(JSON.stringify(src.otIgnored || {})),
      tplOtTitle: SB.tplOf(src, 'otTitle'),
      tplOtSub: SB.tplOf(src, 'otSub'),
      tplOtGo: SB.tplOf(src, 'otGo'),
      tplTodoGo: SB.tplOf(src, 'todoGo'),
      tplMealGo: SB.tplOf(src, 'mealGo'),
      tplKnow: SB.tplOf(src, 'know'),
      month: src.month || '',
      monthStamp: src.monthStamp || '',
      person: src.person || '',
      shifts: JSON.parse(JSON.stringify(src.shifts || {})),
      mealOptions: (src.mealOptions || []).slice(),
      theme: Object.assign({}, src.theme || SB.DEFAULT_THEME),
      customThemes: JSON.parse(JSON.stringify(src.customThemes || [])),
      activeThemeName: src.activeThemeName || '',
      darkMode: (src.darkMode === 'always' || src.darkMode === 'schedule') ? src.darkMode : 'off',
      darkFrom: SB.hmText(src.darkFrom) || '18:00',
      darkTo: SB.hmText(src.darkTo) || '07:00',
      darkThemeKey: 'night',
      pillAlign: (Number(src.pillAlign) >= 0 && Number(src.pillAlign) <= 100) ? Math.round(Number(src.pillAlign)) : 50,
      pillTop: (Number(src.pillTop) >= 0 && Number(src.pillTop) <= 100) ? Math.round(Number(src.pillTop)) : 50,
      todos: JSON.parse(JSON.stringify(src.todos || []))
    };
  }

  function draftSignature(d) {
    return JSON.stringify({
      e: d.enabled, c: d.showCountdown, r: d.showNextRest, n: d.todoNotify, eb: d.entryBadge, ta: d.todoAdvance,
      mn: d.mealNotify, ma: d.mealAdvance,
      dOn: d.dailyTodoOn, dMode: d.dailyTodoMode, dAt: d.dailyTodoAt,
      tt1: d.tplTodoDueTitle, tt2: d.tplTodoDueSub,
      td1: d.tplTodoDailyTitle, td2: d.tplTodoDailySub,
      tm1: d.tplMealTitle, tm2: d.tplMealSub,
      oOn: d.otNotify, oAt: d.otNextDayAt, oH: d.otHours, oL: d.otLookback, oK: d.otKeyword,
      o1: d.tplOtTitle, o2: d.tplOtSub, o3: d.tplOtGo, ot: d.otList,
      ov: d.otOverrides, ig: d.otIgnored,
      tg: d.tplTodoGo, mg: d.tplMealGo, kn: d.tplKnow,
      m: d.month, p: d.person, s: d.shifts, me: d.mealOptions,
      th: d.theme, my: d.customThemes, at: d.activeThemeName,
      dm: d.darkMode, df: d.darkFrom, dto: d.darkTo, dtk: d.darkThemeKey,
      pa: d.pillAlign, pt: d.pillTop, td: d.todos
    });
  }

  let savedSignature = '';

  function markDirty(isDirty) {
    const dirtyEl = $('cfgDirty');
    const savedEl = $('cfgSaved');
    if (dirtyEl) dirtyEl.classList.toggle('on', !!isDirty);
    if (savedEl) savedEl.classList.toggle('on', false);
    /* 底栏整体 + 保存按钮一起变色，未保存时一眼能看到 */
    const bar = document.querySelector('.savebar');
    if (bar) { bar.classList.toggle('is-dirty', !!isDirty); bar.classList.remove('is-saved'); }
    const sb = $('cfgSave');
    if (sb) { sb.classList.toggle('need-save', !!isDirty); sb.classList.remove('just-saved'); sb.textContent = '保存配置'; }
  }

  function touchDraft() {
    if (!draft) return;
    markDirty(draftSignature(draft) !== savedSignature);
  }

  function renderConfig() {
    if (!draft) draft = buildDraft(state);
    savedSignature = draftSignature(buildDraft(state));

    $('cfgEnabled').checked = draft.enabled;
    $('cfgEnabledText').textContent = draft.enabled ? '已开启' : '已关闭';
    $('cfgShowCountdown').checked = draft.showCountdown;
    $('cfgShowNextRest').checked = draft.showNextRest;
    /* 班次配置区：年月/姓名与表格跟随当前数据刷新 */
    try {
      const keepY = $('manYear') && $('manYear').value;
      const keepM = $('manMonth') && $('manMonth').value;
      const keepN = $('manName') && $('manName').value;
      if (manIsDirty()) {
        renderManSaved();           /* 有未保存的格子修改：不重绘表格，免得把改动冲掉 */
      } else {
        initManSelectors();
        if (keepY) { manEnsureYear(Number(keepY)); if ($('manYear')) $('manYear').value = keepY; }
        if (keepM && $('manMonth')) $('manMonth').value = keepM;
        if (keepN && $('manName')) $('manName').value = keepN;
        else if ($('manName') && state && state.person) $('manName').value = state.person;
        renderManGrid();
      }
    } catch (e) {}
    $('cfgEntryBadge').checked = draft.entryBadge;
    $('cfgEntryBadgeText').textContent = draft.entryBadge ? '已开启' : '已关闭';
    $('cfgTodoNotify').checked = draft.todoNotify;
    $('cfgTodoNotifyText').textContent = draft.todoNotify ? '已开启' : '已关闭';
    const taSel = $('cfgTodoAdvance');
    if (taSel) taSel.value = String(draft.todoAdvance);
    $('cfgMealNotify').checked = draft.mealNotify;
    $('cfgMealNotifyText').textContent = draft.mealNotify ? '已开启' : '已关闭';
    $('cfgMealAdvance').value = String(draft.mealAdvance);
    renderMealHint();
    renderRemindTpl();

    const keys = SB.availableMonths(state);
    const src = state.source;
    if (keys.length) {
      const detail = keys.map((k) => SB.monthLabel(k) + '（' + SB.personList(state, k).join('、') + '）').join('；');
      $('cfgScheduleDesc').textContent = '已保存：' + detail +
        (src && src.importedAt ? '（最近保存 ' + src.importedAt + '）' : '') +
        '。看板默认展示本月，跨月自动切换。改班次请在下面「班次配置」里改那一格再保存。';
    } else {
      $('cfgScheduleDesc').textContent =
        '还没有排班。在下面「班次配置」里选好年月和姓名，填写（或从 Excel 整行粘贴）班次与就餐后保存；多个月份分别保存、互不影响。';
    }

    const pSel = $('cfgPerson');
    const people = SB.personList(state);
    pSel.innerHTML = people.length
      ? people.map((p) => '<option value="' + esc(p) + '">' + esc(p) + '</option>').join('')
      : '<option value="">（暂无排班表）</option>';
    if (people.length) pSel.value = draft.person || people[0];

    renderShiftTable();
    $('cfgMeals').value = draft.mealOptions.join('\n');
    $('cfgPeople').innerHTML = people.length
      ? people.map((p) => '<span class="tag">' + esc(p) + (p === curPerson() ? ' · 当前' : '') + '</span>').join('')
      : '<span style="font-size:12px;color:#a0aec0;">暂无</span>';

    const logHtml = !state.log.length
      ? '<div class="log-item">暂无修改记录</div>'
      : state.log.slice(0, 50).map((item) => (
        '<div class="log-item"><div class="ts">' + esc(item.ts) + ' · ' + esc(item.person || '') + ' ' +
        esc(item.monthLabel || '') + '</div><div class="chg">' + esc((item.changes || []).join('；')) +
        '</div></div>'
      )).join('');
    const logPanel = $('cfgLogPanel');
    if (logPanel) logPanel.innerHTML = logHtml;
    const manLogPanel = $('manLogPanel');
    if (manLogPanel) manLogPanel.innerHTML = logHtml;

    renderColors();
    renderPresets();
    renderMyThemes();
    renderPillPos();
    renderOtConfig();
    renderOtList();
    renderTodoPage();
    markDirty(false);
  }

  /* 就餐提醒示例文案 */
  function renderMealHint() {
    const el = $('cfgMealHint');
    if (!el || !draft) return;
    const meal = (draft.mealOptions || []).filter((m) => m && m !== '无')[0] || '12:00-13:00';
    const m = /^(\d{1,2}):(\d{2})/.exec(meal);
    if (m) {
      const startMin = Number(m[1]) * 60 + Number(m[2]);
      const at = ((startMin - draft.mealAdvance) % 1440 + 1440) % 1440;
      const hh = SB.pad(Math.floor(at / 60));
      const mm = SB.pad(at % 60);
      el.textContent = '例：就餐 ' + meal + '、提前 ' + draft.mealAdvance +
        ' 分钟 → ' + hh + ':' + mm + ' 弹提醒。休息日（无就餐）不提醒。';
    } else {
      el.textContent = '休息日（无就餐）不提醒。';
    }
  }

  /* 提醒文案：把草稿里的模板写回输入框 + 实时示例 */
  function renderRemindTpl() {
    if (!draft) return;
    const set = (id, v) => { const el = $(id); if (el) el.value = v == null ? '' : v; };
    set('cfgTplTodoDueTitle', draft.tplTodoDueTitle);
    set('cfgTplTodoDueSub', draft.tplTodoDueSub);
    set('cfgTplTodoDailyTitle', draft.tplTodoDailyTitle);
    set('cfgTplTodoDailySub', draft.tplTodoDailySub);
    set('cfgTplTodoGo', draft.tplTodoGo);
    set('cfgTplKnow', draft.tplKnow);
    set('cfgTplMealTitle', draft.tplMealTitle);
    set('cfgTplMealSub', draft.tplMealSub);
    set('cfgTplMealGo', draft.tplMealGo);

    /* 每日待办提醒 */
    const onEl = $('cfgDailyTodoOn');
    if (onEl) onEl.checked = draft.dailyTodoOn;
    const onTxt = $('cfgDailyTodoOnText');
    if (onTxt) onTxt.textContent = draft.dailyTodoOn ? '已开启' : '已关闭';
    const modeEl = $('cfgDailyTodoMode');
    if (modeEl) modeEl.value = draft.dailyTodoMode === 'first' ? 'first' : 'time';
    const atEl = $('cfgDailyTodoAt');
    if (atEl) atEl.value = SB.hmText(draft.dailyTodoAt) || '09:00';
    const wrap = $('cfgDailyTodoAtWrap');
    if (wrap) wrap.style.display = draft.dailyTodoMode === 'first' ? 'none' : '';

    const today = new Date();
    const todayKey = SB.monthKey(today.getFullYear(), today.getMonth() + 1) + '-' + SB.pad(today.getDate());
    const all = (draft.todos || []).filter((t) => t && !t.done && t.date === todayKey);
    const first = all.slice().sort((a, b) => String(a.time || '99').localeCompare(String(b.time || '99')))[0];
    const vars = {
      count: all.length || 2,
      countCn: SB.cnNum(all.length || 2),
      dueCount: all.length || 2,
      dueCountCn: SB.cnNum(all.length || 2),
      time: (first && first.time) ? SB.hmText(first.time) : '18:00',
      remain: '还剩 1 小时 20 分钟',
      after: '5分钟后',
      first: (first && first.title) ? first.title : '提交周报',
      date: todayKey
    };
    const advHint = $('cfgTodoAdvanceHint');
    if (advHint) {
      advHint.textContent = Number(draft.todoAdvance) > 0
        ? '提前 ' + draft.todoAdvance + ' 分钟开始提醒，到点后仍然保留直到点掉。'
        : '到点时才提醒。';
    }
    const dHint = $('cfgDailyTodoHint');
    if (dHint) {
      dHint.textContent = draft.dailyTodoMode === 'first'
        ? '例：当天第一次打开工作台时 → 「' + SB.fillTemplate(draft.tplTodoDailyTitle, vars) +
          '」。打开过并点掉后，当天不再重复提醒。今天待办 ' + all.length + ' 条。'
        : '例：每天 ' + (SB.hmText(draft.dailyTodoAt) || '09:00') + ' → 「' +
          SB.fillTemplate(draft.tplTodoDailyTitle, vars) + '」。今天待办 ' + all.length + ' 条。';
    }
    const tHint = $('cfgTplTodoHint');
    if (tHint) {
      const parts = ['到点：' + SB.fillTemplate(draft.tplTodoDueTitle, vars)];
      const dueSub = SB.fillTemplate(draft.tplTodoDueSub, vars);
      if (dueSub) parts.push(dueSub);
      parts.push('每日汇总：' + SB.fillTemplate(draft.tplTodoDailyTitle, vars));
      tHint.textContent = '示例 → ' + parts.join(' / ');
    }
    /* 待办文案可视化预览（到点提醒形态） */
    const pvTitle = $('cfgTplTodoPreviewTitle');
    const pvSub = $('cfgTplTodoPreviewSub');
    const pvGo = $('cfgTplTodoPreviewGo');
    const pvKnow = $('cfgTplTodoPreviewKnow');
    if (pvTitle) pvTitle.textContent = SB.fillTemplate(draft.tplTodoDueTitle, vars) || '待办提醒';
    if (pvSub) {
      const sub = SB.fillTemplate(draft.tplTodoDueSub, vars);
      pvSub.textContent = sub || (SB.fillTemplate(draft.tplTodoDailyTitle, vars) || '');
      pvSub.style.display = (sub || draft.tplTodoDailyTitle) ? '' : 'none';
    }
    if (pvGo) {
      const go = (draft.tplTodoGo || '').trim() || '查看';
      pvGo.textContent = go;
      pvGo.style.display = go ? '' : 'none';
    }
    if (pvKnow) pvKnow.textContent = (draft.tplKnow || '').trim() || '知道了';
    const meal = (draft.mealOptions || []).filter((m) => m && m !== '无')[0] || '12:00-13:00';
    const mv = { mealTime: (SB.hmText(meal.split(/[-–—～~]/)[0]) || '12:00'), advance: draft.mealAdvance, mealRange: meal, date: todayKey };
    const mHint = $('cfgTplMealHint');
    if (mHint) {
      const parts = [SB.fillTemplate(draft.tplMealTitle, mv)];
      const sub = SB.fillTemplate(draft.tplMealSub, mv);
      if (sub) parts.push(sub);
      mHint.textContent = '示例 → ' + parts.join(' / ');
    }
  }

  /* 色点面板用的色表（浅→深，好搭配；另有标准色） */
  const PALETTE_THEME = [
    /* 黄/沙 */
    ['#f5c518', '#f7f1e3', '#f5e6b8', '#efd78a', '#c9a227', '#6b4e16'],
    /* 蓝 */
    ['#3a6ea5', '#e8eef6', '#b8cce6', '#7ea0cc', '#3f5b86', '#1e3354'],
    /* 绿 */
    ['#4a9a5c', '#e8f2ea', '#b8d9c0', '#7eb88a', '#3d7a4e', '#1e4a2c'],
    /* 青 */
    ['#2f8a8a', '#e4f2f1', '#a8d4d2', '#5eaeac', '#2f6e6c', '#1a4240'],
    /* 紫 */
    ['#7a6aaa', '#eeeaf5', '#c4b8de', '#9580c0', '#5a4a88', '#32285a'],
    /* 粉/红 */
    ['#c45c6a', '#f8ecee', '#e8b8c0', '#d0808c', '#a04050', '#5c2030'],
    /* 灰 */
    ['#6b7480', '#eef1f4', '#cfd5dc', '#9aa3ae', '#5a6570', '#2a3038']
  ];
  const PALETTE_STD = [
    '#9b1b1b', '#e31c23', '#f5a623', '#f8e71c', '#7ed321', '#1db954',
    '#1eb8e8', '#2f6fed', '#0b1f66', '#8b2fc9', '#ffffff', '#1b2431'
  ];

  function closeColorPop() {
    document.querySelectorAll('.cpop').forEach((el) => { el.remove(); });
  }

  function setThemeColor(key, value) {
    if (!draft || !key || !value) return;
    draft.theme[key] = value;
    previewDayTheme = true;
    applyEffectiveTheme();
    renderPresets();
    renderMyThemes();
    /* 更新该行色点与色值，不必整表重绘 */
    const item = document.querySelector('.color-item[data-k="' + key + '"]');
    if (item) {
      const btn = item.querySelector('.cbtn');
      if (btn) btn.style.background = value;
      const hex = item.querySelector('.hex');
      if (hex) hex.textContent = String(value).toUpperCase();
    }
    touchDraft();
  }

  /* 色板用 fixed 定位并夹在可视区域内：左侧第一列的颜色项不再被容器边缘截掉，靠下时自动向上展开 */
  function placeColorPop(pop, item) {
    const anchor = item.querySelector('.cbtn') || item;
    const r = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    let left = r.right - pw;
    left = Math.max(8, Math.min(left, vw - pw - 8));
    let top = r.bottom + 6;
    if (top + ph > vh - 8) top = Math.max(8, r.top - ph - 6);
    pop.style.position = 'fixed';
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    pop.style.right = 'auto';
    /* 页面滚动 / 窗口变化时直接收起，避免色板和色点错位 */
    const vc = $('viewConfig');
    const close = () => { closeColorPop(); };
    if (vc) vc.addEventListener('scroll', close, { once: true });
    window.addEventListener('resize', close, { once: true });
  }

  function openColorPop(item, key) {
    closeColorPop();
    const cur = ((draft && draft.theme && draft.theme[key]) || '#000000').toLowerCase();
    const pop = document.createElement('div');
    pop.className = 'cpop';
    pop.setAttribute('data-for', key);

    let html = '<div class="cp-title">主题色</div>';
    PALETTE_THEME.forEach((row) => {
      html += '<div class="cp-grid">';
      row.forEach((c) => {
        const on = c.toLowerCase() === cur ? ' on' : '';
        html += '<button type="button" class="cp-dot' + on + '" data-c="' + c +
          '" style="background:' + c + '" ></button>';
      });
      html += '</div>';
    });
    html += '<div class="cp-title" style="margin-top:10px;">标准色</div><div class="cp-grid">';
    PALETTE_STD.forEach((c) => {
      const on = c.toLowerCase() === cur ? ' on' : '';
      const border = (c.toLowerCase() === '#ffffff') ? 'border-color:#d0d8e4;' : '';
      html += '<button type="button" class="cp-dot' + on + '" data-c="' + c +
        '" style="background:' + c + ';' + border + '" ></button>';
    });
    html += '</div><div class="cp-foot">' +
      '<label class="cp-more">更多颜色…' +
      '<input type="color" class="cp-native" value="' + esc(cur) + '">' +
      '</label></div>';
    pop.innerHTML = html;
    item.appendChild(pop);
    placeColorPop(pop, item);

    pop.addEventListener('click', (e) => {
      const dot = e.target.closest('.cp-dot');
      if (dot) {
        setThemeColor(key, dot.getAttribute('data-c'));
        closeColorPop();
      }
    });
    const native = pop.querySelector('.cp-native');
    if (native) {
      /* 与原来 input[type=color] 相同：系统调色器实时改色 */
      native.addEventListener('input', () => { setThemeColor(key, native.value); });
      native.addEventListener('change', () => { closeColorPop(); });
    }
  }

  /* 颜色项：左侧名称说明，右侧圆点按钮（点开色板） */
  function colorItemHtml(groupKey, key, meta, theme) {
    void groupKey;
    const val = theme[key] || '#000000';
    return '<div class="color-item" data-k="' + key + '">' +
      '<span class="cl">' + esc(meta.label) +
      '<span class="hex">' + esc(String(val).toUpperCase()) + '</span>' +
      '<i>' + esc(meta.hint) + '</i></span>' +
      '<button type="button" class="cbtn" data-k="' + key +
      '" style="background:' + esc(val) + '"></button></div>';
  }

  function renderColors() {
    if (!draft) return;
    closeColorPop();
    const theme = draft.theme;
    const meta = SB.THEME_META;
    const build = (grp) => Object.keys(meta[grp].items)
      .map((k) => colorItemHtml(grp, k, meta[grp].items[k], theme)).join('');
    const gb = $('gridBase'), gs = $('gridState'), gt = $('gridTodo');
    if (gb) gb.innerHTML = build('base');
    if (gs) gs.innerHTML = build('state');
    if (gt) gt.innerHTML = build('todo');
  }

  function swatchesHtml(col) {
    return '<span class="sw">' +
      '<i style="background:' + esc(col.themeAccent) + '"></i>' +
      '<i style="background:' + esc(col.pageBg) + '"></i>' +
      '<i style="background:' + esc(col.cardBg) + '"></i>' +
      '<i style="background:' + esc(col.todayBorder) + '"></i>' +
      '<i style="background:' + esc(col.todoDot) + '"></i>' +
      '</span>';
  }

  /* 当前配色是否与该套一致（用来点亮胶囊） */
  function isSameTheme(a, b) {
    const keys = Object.keys(SB.DEFAULT_THEME);
    for (let i = 0; i < keys.length; i++) {
      if (String(a[keys[i]]).toLowerCase() !== String(b[keys[i]]).toLowerCase()) return false;
    }
    return true;
  }

  function renderPresets() {
    const box = $('presetRow');
    if (!box || !draft) return;
    box.innerHTML = SB.THEME_PRESETS.map((p, i) => {
      const col = Object.assign({}, SB.DEFAULT_THEME, p.colors);
      const on = isSameTheme(draft.theme, col) ? ' active' : '';
      return '<button class="preset' + on + '" type="button" data-preset="' + i + '">' +
        swatchesHtml(col) + esc(p.name) + '</button>';
    }).join('');
  }

  /* 自定义主题列表 */
  function renderMyThemes() {
    const box = $('myThemeRow');
    if (!box || !draft) return;
    const list = draft.customThemes || [];
    if (!list.length) {
      box.innerHTML = '<span class="desc" style="margin:0;color:var(--ink-3);">还没有自定义主题，存好后会出现在这里（和预设一样存在本机，刷新后仍在，最多 30 套）。</span>';
    } else {
      box.innerHTML = list.map((t) => {
        const col = SB.validateTheme(t.colors);
        const on = isSameTheme(draft.theme, col) ? ' active' : '';
        return '<span class="my-theme' + on + '" data-id="' + esc(t.id) + '">' +
          '<button class="mt-apply" type="button" data-act="apply" >' +
          swatchesHtml(col) + esc(t.name) + '</button>' +
          '<button class="mt-del" type="button" data-act="del">✕</button>' +
          '</span>';
      }).join('');
    }
    const hint = $('myThemeHint');
    if (hint) {
      const n = list.length;
      hint.textContent = n
        ? '共 ' + n + ' 套（最多 30 套）。点名字套用，点 ✕ 删除；删除后点「保存配置」才真正生效。'
        : '';
    }
    /* 名称框默认填当前选中的那套 */
    const nameEl = $('myThemeName');
    if (nameEl && !nameEl.value && draft.activeThemeName) nameEl.value = draft.activeThemeName;
  }

  /* ---------- 加班登记（提醒配置 + 记录列表） ---------- */
  function renderOtConfig() {
    if (!draft) return;
    const on = $('cfgOtNotify');
    if (on) on.checked = draft.otNotify;
    const onTxt = $('cfgOtNotifyText');
    if (onTxt) onTxt.textContent = draft.otNotify ? '已开启' : '已关闭';
    const at = $('cfgOtNextDayAt');
    if (at) at.value = SB.hmText(draft.otNextDayAt) || '09:00';
    const h = $('cfgOtHours');
    if (h) h.value = String(draft.otHours);
    const lb = $('cfgOtLookback');
    if (lb) lb.value = String(draft.otLookback);
    const t1 = $('cfgTplOtTitle');
    if (t1) t1.value = draft.tplOtTitle || '';
    const t2 = $('cfgTplOtSub');
    if (t2) t2.value = draft.tplOtSub || '';
    const t3 = $('cfgTplOtGo');
    if (t3) t3.value = draft.tplOtGo || '';

    const hint = $('cfgOtHint');
    if (hint) {
      /* 示例优先用最近一条自动识别到的加班，没有就用今天的默认值 */
      const recs = otDerived();
      const today = new Date();
      const sample = recs.length
        ? { date: recs[0].date, start: recs[0].start, end: recs[0].end }
        : { date: SB.ymdOf(today), start: '17:00', end: '18:00' };
      const vars = {
        dateLabel: SB.dateLabelCn(sample.date),
        startText: SB.otStartText(sample),
        endText: SB.otEndText(sample),
        date: sample.date
      };
      const remMs = SB.otRemindMs(draft, sample);
      const remD = new Date(remMs);
      hint.textContent = '以最近一次加班为例 → 「' + SB.fillTemplate(draft.tplOtTitle, vars) + '」/「' +
        SB.fillTemplate(draft.tplOtSub, vars) + '」，' +
        (remD.getMonth() + 1) + '月' + remD.getDate() + '日 ' + SB.pad(remD.getHours()) + ':00 提醒。' +
        '加班提醒中的「查看」会回到本看板查看对应日期。';
    }
  }

  /* 自动识别的加班记录（来自排班表「加班」标识） */
  function otDerived() {
    if (!draft) return [];
    const st = Object.assign({}, state || {}, {
      otHours: draft.otHours,
      otOverrides: draft.otOverrides || {},
      otIgnored: draft.otIgnored || {},
      otList: draft.otList || [],
      months: (state && state.months) || {},
      shifts: (state && state.shifts) || {}
    });
    return SB.deriveOtRecords(st);
  }

  /* 提醒状态：已到提醒时间 → 待登记；还没到 → 次日提醒 */
  function otBadgeOf(o) {
    if (o.registered) return '<span class="ot-st ok">已登记</span>';
    const at = SB.otRemindMs(draft || {}, o);
    if (Date.now() >= at) return '<span class="ot-st pending">待登记</span>';
    const d = new Date(at);
    return '<span class="ot-st wait">' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' +
      SB.pad(d.getHours()) + ':' + SB.pad(d.getMinutes()) + ' 提醒</span>';
  }

  /* 加班页日期筛选：默认本月；筛选项覆盖全部有加班记录的年份 + 当前年 */
  let otFilterReady = false;
  function otFilterKey() {
    const yEl = $('otYear');
    const mEl = $('otMonth');
    const now = new Date();
    const y = yEl && yEl.value ? Number(yEl.value) : now.getFullYear();
    const m = mEl && mEl.value ? Number(mEl.value) : (now.getMonth() + 1);
    return y + '-' + SB.pad(m);
  }
  function ensureOtFilterOptions(list) {
    const yEl = $('otYear');
    const mEl = $('otMonth');
    if (!yEl || !mEl) return;
    const now = new Date();
    const years = {};
    years[now.getFullYear()] = true;
    (list || []).forEach((o) => {
      const y = Number(String(o.date || '').slice(0, 4));
      if (y) years[y] = true;
    });
    /* 排班月份也纳入年份，方便切到有数据的月 */
    const monthsMap = (state && state.months) || {};
    Object.keys(monthsMap).forEach((k) => {
      const y = Number(String(k).slice(0, 4));
      if (y) years[y] = true;
    });
    const sorted = Object.keys(years).map(Number).sort((a, b) => b - a);
    const defY = String(now.getFullYear());
    const defM = String(now.getMonth() + 1);
    /* 首次进入强制本月；之后保留用户选择 */
    const curY = otFilterReady ? (yEl.value || defY) : defY;
    const curM = otFilterReady ? (mEl.value || defM) : defM;
    yEl.innerHTML = sorted.map((y) => '<option value="' + y + '">' + y + '年</option>').join('');
    if (!yEl.querySelector('option[value="' + curY + '"]')) {
      yEl.value = String(sorted[0] || defY);
    } else {
      yEl.value = curY;
    }
    mEl.value = curM;
    otFilterReady = true;
  }

  /* v2.0.23：加班页（表格）：日期 / 班次 / 时间范围 / 时长 / 操作（待登记·已登记、查看、×） */
  function renderOtList() {
    const box = $('otManage');
    if (!box || !draft) return;
    renderOverview();
    const all = otDerived();
    ensureOtFilterOptions(all);
    const monthKey = otFilterKey();
    const list = all.filter((o) => String(o.date).slice(0, 7) === monthKey);

    let hrs = 0;
    let cnt = 0;
    list.forEach((o) => {
      cnt += 1;
      hrs += otHoursOf(o);
    });
    const sh = $('otStatHours');
    if (sh) sh.textContent = String(Math.round(hrs * 10) / 10);
    const sc = $('otStatCount');
    if (sc) sc.textContent = String(cnt);
    const lab = $('otStatLabel');
    if (lab) {
      const nowKey = SB.ymdOf(new Date()).slice(0, 7);
      lab.textContent = (monthKey === nowKey) ? '本月加班' : (Number(monthKey.slice(5)) + '月加班');
    }

    if (!all.length) {
      box.innerHTML = '<div class="ot-empty">排班表里还没有带「加班」标识的班次。</div>';
      return;
    }
    if (!list.length) {
      box.innerHTML = '<div class="ot-empty">所选月份没有加班记录。</div>';
      return;
    }
    /* 列顺序：登记 | 班次 | 日期 | 时间范围 | 时长 | 备注 | 操作；备注列占剩余宽度，列位置不随内容变化 */
    box.innerHTML = '<table class="ot-tbl"><colgroup>' +
      '<col style="width:92px"><col style="width:84px"><col style="width:72px"><col style="width:340px"><col style="width:84px"><col><col style="width:128px">' +
      '</colgroup><thead><tr><th>登记</th><th>班次</th><th>日期</th><th>时间范围</th><th>时长</th><th class="note-h">备注</th><th class="ops-h">操作</th></tr></thead><tbody>' +
      list.map((o) => {
        const reg = !!o.registered;
        const h = otHoursOf(o);
        /* v2.2.17：状态标识 ✓已登记 / ×未登记（已过期未登记）/ 未到期（与班次概览的统计口径一致） */
        const todayYmd = SB.ymdOf(new Date());
        const sCls = reg ? 'ok' : (o.date < todayYmd ? 'miss' : 'wait');
        const sTxt = reg ? '✓ 已登记' : (sCls === 'miss' ? '× 未登记' : '未到期');
        const note = String(o.note || '').trim();
        return '<tr class="' + (reg ? 'reg' : '') + '" data-date="' + esc(o.date) + '">' +
          '<td><span class="ot-pill ot-s-' + sCls + '">' + sTxt + '</span></td>' +
          '<td>' + (o.auto ? esc(o.shift || '加班') : '手工') + '</td>' +
          '<td class="num">' + esc(String(o.date).slice(5)) + '</td>' +
          '<td class="rng" data-act="edit">' + esc(SB.otStartText(o)) + ' - ' + esc(SB.otEndText(o)) + '</td>' +
          '<td class="num">' + (Math.round(h * 10) / 10) + ' 小时</td>' +
          '<td class="ot-note"' + (note ? ' data-full="' + esc(note) + '"' : '') + '><span class="ot-note-txt">' + esc(note) + '</span></td>' +
          '<td class="ops">' +
          '<button class="ot-ck' + (reg ? ' on' : '') + '" type="button" data-act="yes">' + (reg ? '✓' : '') + '</button>' +
          '</td></tr>';
      }).join('') + '</tbody></table>';
    bindOtNoteTip(box);
  }
  /* 备注过长时截断，鼠标放上去显示完整内容（自定义气泡，不用系统 title） */
  function bindOtNoteTip(box) {
    if (box._noteTipBound) return;
    box._noteTipBound = true;
    let tip = document.getElementById('otNoteTip');
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'otNoteTip';
      tip.className = 'ot-note-tip';
      document.body.appendChild(tip);
    }
    box.addEventListener('mouseover', (e) => {
      const td = e.target.closest && e.target.closest('td.ot-note[data-full]');
      if (!td) return;
      const txt = td.querySelector('.ot-note-txt');
      if (!txt || txt.scrollWidth <= txt.clientWidth) return;   /* 没有被截断就不弹 */
      tip.textContent = td.getAttribute('data-full');
      tip.classList.add('on');
      const r = td.getBoundingClientRect();
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      let left = r.left + r.width / 2 - tw / 2;
      left = Math.max(8, Math.min(left, window.innerWidth - tw - 8));
      let top = r.top - th - 10;
      if (top < 8) top = r.bottom + 10;
      tip.style.left = left + 'px';
      tip.style.top = top + 'px';
    });
    box.addEventListener('mouseout', (e) => {
      const td = e.target.closest && e.target.closest('td.ot-note[data-full]');
      if (!td) return;
      if (e.relatedTarget && td.contains(e.relatedTarget)) return;
      tip.classList.remove('on');
    });
  }

  /* ===== v2.0.36：班次概览（登记数据与下方「加班登记」同源联动） ===== */
  let ovYear = '';
  let ovTipData = {};
  let ovQ = '';
  let ovSM = 'all';
  let ovSort = { col: '', dir: 1 };

  function ovFmt(n) { return String(Math.round(n * 10) / 10); }
  const OV_WK = '日一二三四五六';
  function ovWk(ymd) { const d = SB.parseYmd(ymd); return d ? '周' + OV_WK[d.getDay()] : ''; }

  /* 班表：每月人员的每天（与加班登记用同一人员口径） */
  function ovCollect() {
    const st = state || {};
    const months = st.months || {};
    const mks = Object.keys(months).sort();
    const person = SB.activePerson(st, SB.resolveMonthKey(st));
    const order = Object.keys(st.shifts || {});
    const extra = [];
    const seen = {};
    const perMonth = {};
    const days = {};
    let totalDays = 0;
    mks.forEach((mk) => {
      const m = months[mk];
      if (!m || !m.people) return;
      const names = Object.keys(m.people);
      const who = (st.person && m.people[st.person]) ? st.person : (names.indexOf(person) >= 0 ? person : names[0]);
      const cnt = {};
      days[mk] = [];
      (m.people[who] || []).forEach((d) => {
        const s = SB.normShift(d && d.shift);
        if (!s) return;
        cnt[s] = (cnt[s] || 0) + 1;
        totalDays += 1;
        seen[s] = 1;
        if (order.indexOf(s) < 0 && extra.indexOf(s) < 0) extra.push(s);
        days[mk].push({ ymd: mk + '-' + SB.pad(d.date), shift: s, day: d });
      });
      perMonth[mk] = cnt;
    });
    return { mks: mks, perMonth: perMonth, days: days, cols: order.concat(extra).filter((s) => seen[s]), totalDays: totalDays };
  }

  /* 加班核对：四类差异 */
  function ovCheck(d, recs, today) {
    const st = state || {};
    const stx = Object.assign({}, st, { otHours: draft.otHours, otOverrides: draft.otOverrides || {}, otIgnored: draft.otIgnored || {} });
    const due = recs.filter((o) => !o.registered && o.date < today);
    const wait = recs.filter((o) => !o.registered && o.date >= today);
    const have = {};
    recs.forEach((o) => { have[o.date] = 1; });
    const ign = draft.otIgnored || {};
    const orphan = Object.keys(st.otRegistered || {}).filter((k) => !have[k]).sort().reverse()
      .map((k) => ({ ymd: k, why: ign[k] ? '已登记，但这天被「×」忽略' : '已登记，但班表这天没有加班标识' }));
    const mis = [];
    d.mks.forEach((mk) => (d.days[mk] || []).forEach((x) => {
      if (SB.isRest(st, x.shift)) return;
      const named = /\+1H$/.test(x.shift);
      const flag = SB.dayOvertime(stx, x.day);
      if (named !== flag) mis.push({ ymd: x.ymd, shift: x.shift, why: named ? '班次名带 +1H，但这天没算加班' : '这天算加班，但班次名不带 +1H' });
    }));
    return { due: due, wait: wait, orphan: orphan, mis: mis };
  }

  function renderOverview() {
    const box = $('ovBox');
    if (!box || !draft) return;
    const d = ovCollect();
    const recs = otDerived();
    const now = new Date();
    const today = SB.ymdOf(now);
    const nowMk = today.slice(0, 7);
    const qOf = (ymd) => ymd.slice(0, 4) + ' Q' + Math.ceil(Number(ymd.slice(5, 7)) / 3);
    const qRange = (q) => { const y = q.slice(0, 4), n = Number(q.slice(6)); return q + ' = ' + y + '-' + SB.pad(n * 3 - 2) + '–' + y + '-' + SB.pad(n * 3); };

    const qSet = { all: 1 }; qSet[qOf(today)] = 1;
    const ySet = {}; ySet[today.slice(0, 4)] = 1;
    recs.forEach((o) => { qSet[qOf(o.date)] = 1; ySet[o.date.slice(0, 4)] = 1; });
    d.mks.forEach((k) => { ySet[k.slice(0, 4)] = 1; });
    const qs = Object.keys(qSet).filter((q) => q !== 'all').sort().reverse();
    const ys = Object.keys(ySet).sort().reverse();
    if (!ovQ || !qSet[ovQ]) ovQ = qOf(today);
    if (!ovYear || !ySet[ovYear]) ovYear = today.slice(0, 4);
    if (ovSM !== 'all' && d.mks.indexOf(ovSM) < 0) ovSM = 'all';

    const sel = (id, opts, cur) => '<select class="ov-sel" data-ov="' + id + '">' +
      opts.map((o) => '<option value="' + esc(o[0]) + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>';
    const tile = (cls, drill, inner) => '<div class="ov-tile ' + cls + '"' + (drill ? ' data-drill="' + drill + '"' : '') + '>' + inner + '</div>';

    /* ---- 顶部卡片 ---- */
    const qRecs = ovQ === 'all' ? recs.slice() : recs.filter((o) => qOf(o.date) === ovQ);
    const qReg = qRecs.filter((o) => o.registered).length;
    let qHrs = 0; qRecs.forEach((o) => { qHrs += otHoursOf(o); });
    const avgH = qRecs.length ? qHrs / qRecs.length : (Number(draft.otHours) || 1);
    const rate = qRecs.length ? Math.round(qReg / qRecs.length * 1000) / 10 : null;
    const allReg = recs.filter((o) => o.registered);
    let regHrs = 0; allReg.forEach((o) => { regHrs += otHoursOf(o); });
    const regAvgH = allReg.length ? regHrs / allReg.length : 0;
    const first = d.mks[0], last = d.mks[d.mks.length - 1];
    const sub = d.mks.length
      ? '全部已保存月份（' + first + (first !== last ? ' – ' + last : '') + '）：已登记加班 ' + ovFmt(regHrs) + ' 小时（' + allReg.length + ' / ' + recs.length + ' 条；按登记记录实际时长汇总，' + ovFmt(regAvgH) + ' 小时/条）'
      : '还没有已保存的排班，先到「排班配置」保存一个月';
    const ring = '<svg class="ov-ring" viewBox="0 0 36 36"><circle class="bg" cx="18" cy="18" r="15.9" pathLength="100"/><circle class="fg" cx="18" cy="18" r="15.9" pathLength="100" stroke-dasharray="' + (rate || 0) + ' 100" transform="rotate(-90 18 18)"/></svg>';
    const qSel = sel('q', [['all', '全部']].concat(qs.map((q) => [q, q])), ovQ);

    /* ---- 本月登记进度 ---- */
    const mRecs = recs.filter((o) => o.date.slice(0, 7) === nowMk);
    const mReg = mRecs.filter((o) => o.registered).length;
    const mDue = mRecs.filter((o) => !o.registered && o.date < today).length;
    const mWait = mRecs.filter((o) => !o.registered && o.date >= today).length;
    const mPast = mRecs.filter((o) => o.date < today).length;
    const stamp = today + ' ' + SB.pad(now.getHours()) + ':' + SB.pad(now.getMinutes());

    /* ---- 每月：班表标注 vs 已登记 ---- */
    const mm = {};
    d.mks.forEach((k) => { if (k.slice(0, 4) === ovYear) mm[k] = { t: 0, r: 0 }; });
    const yRecs = recs.filter((o) => o.date.slice(0, 4) === ovYear);
    yRecs.forEach((o) => {
      const k = o.date.slice(0, 7);
      if (!mm[k]) mm[k] = { t: 0, r: 0 };
      mm[k].t += 1;
      if (o.registered) mm[k].r += 1;
    });
    ovTipData = mm;
    const mk2 = Object.keys(mm).sort();
    const maxV = Math.max(1, Math.max.apply(null, mk2.map((k) => Math.max(mm[k].t, mm[k].r)).concat([0])));
    const step = maxV > 20 ? 10 : 5;
    const top = Math.max(step, Math.ceil(maxV / step) * step);
    const sumT = mk2.reduce((a, k) => a + mm[k].t, 0);
    const sumR = mk2.reduce((a, k) => a + mm[k].r, 0);

    let bars = '<div class="ot-empty">' + esc(ovYear) + ' 年还没有排班或加班数据。</div>';
    let line = '';
    let head = '暂无加班数据';
    if (mk2.length) {
      const W = 980, H = 260, L = 44, R = 16, T = 20, B = 30;
      const Y = (v) => T + (H - T - B) * (1 - v / top);
      const gw = (W - L - R) / mk2.length;
      const bw = Math.min(gw * 0.36, 72);
      let ticks = '';
      for (let v = 0; v <= top; v += step) ticks += '<line class="ov-grid-l" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text class="ov-ax" x="' + (L - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + v + '</text>';
      const gs = mk2.map((k, i) => {
        const cx = L + gw * i + gw / 2;
        const one = (v, x, cls) => (v > 0 ? '<rect class="' + cls + '" x="' + x.toFixed(1) + '" y="' + Y(v).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (Y(0) - Y(v)).toFixed(1) + '" rx="3"/><text class="ov-val" x="' + (x + bw / 2).toFixed(1) + '" y="' + (Y(v) - 5).toFixed(1) + '" text-anchor="middle">' + v + '</text>' : '');
        return '<g class="ov-g" data-ovm="' + k + '"><rect class="ov-hit" x="' + (cx - gw / 2).toFixed(1) + '" y="' + T + '" width="' + gw.toFixed(1) + '" height="' + (H - T - B) + '"/>' +
          one(mm[k].t, cx - bw - 1, 'ov-b1') + one(mm[k].r, cx + 1, 'ov-b2') +
          '<text class="ov-ax" x="' + cx.toFixed(1) + '" y="' + (H - 9) + '" text-anchor="middle">' + k + '</text></g>';
      }).join('');
      bars = '<div class="ov-legend"><span><i class="g"></i>已登记加班</span><span><i class="a"></i>班表标注加班</span><span class="ov-unit">天 / 条</span></div>' +
        '<div class="ov-tipwrap"><svg class="ov-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img">' + ticks + gs + '</svg><div class="ov-tip" hidden></div></div>' +
        '<div class="ov-cap">口径：班表取「是否加班 = 是」的天数（' + sumT + ' 天），加班登记取已勾选「已登记」的记录条数（' + sumR + ' 条）；两张表按月对齐，某月只有一侧有记录时另一侧记为 0。点柱子可跳到下方查看该月加班登记。</div>';

      /* 折线（平滑） */
      let pk = mk2[0];
      mk2.forEach((k) => { if (mm[k].t >= mm[pk].t) pk = k; });
      const lk = mk2[mk2.length - 1];
      head = ovYear + '年' + Number(pk.slice(5, 7)) + '月加班达峰值 ' + mm[pk].t + ' 天';
      if (lk !== pk && mm[lk].t < mm[pk].t) head += '，' + Number(lk.slice(5, 7)) + '月回落至 ' + mm[lk].t + ' 天';
      const avg = sumT / mk2.length;
      const W2 = 980, H2 = 230;
      const X2 = (i) => L + (W2 - L - R) / mk2.length * (i + 0.5);
      const Y2 = (v) => T + (H2 - T - B) * (1 - v / top);
      const P = mk2.map((k, i) => [X2(i), Y2(mm[k].t), k]);
      let path = 'M' + P[0][0].toFixed(1) + ',' + P[0][1].toFixed(1);
      for (let i = 0; i < P.length - 1; i++) {
        const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2;
        const lo = Math.min(p1[1], p2[1]), hi = Math.max(p1[1], p2[1]);
        const c1y = Math.max(lo, Math.min(hi, p1[1] + (p2[1] - p0[1]) / 6));
        const c2y = Math.max(lo, Math.min(hi, p2[1] - (p3[1] - p1[1]) / 6));
        path += ' C' + (p1[0] + (p2[0] - p0[0]) / 6).toFixed(1) + ',' + c1y.toFixed(1) + ' ' + (p2[0] - (p3[0] - p1[0]) / 6).toFixed(1) + ',' + c2y.toFixed(1) + ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1);
      }
      const area = path + ' L' + P[P.length - 1][0].toFixed(1) + ',' + Y2(0) + ' L' + P[0][0].toFixed(1) + ',' + Y2(0) + ' Z';
      let t2 = '';
      for (let v = 0; v <= top; v += step) t2 += '<line class="ov-grid-l" x1="' + L + '" x2="' + (W2 - R) + '" y1="' + Y2(v) + '" y2="' + Y2(v) + '"/><text class="ov-ax" x="' + (L - 8) + '" y="' + (Y2(v) + 4) + '" text-anchor="end">' + v + '</text>';
      line = '<div class="ov-tipwrap"><svg class="ov-line" viewBox="0 0 ' + W2 + ' ' + H2 + '" role="img">' + t2 +
        '<path class="ov-area" d="' + area + '"/>' +
        '<line class="ov-avg" x1="' + L + '" x2="' + (W2 - R) + '" y1="' + Y2(avg) + '" y2="' + Y2(avg) + '"/>' +
        '<text class="ov-ax" x="' + (L + 4) + '" y="' + (Y2(avg) - 5) + '">月均 ' + ovFmt(avg) + '</text>' +
        '<path class="ov-poly" d="' + path + '"/>' +
        P.map((p) => '<g class="ov-pt" data-ovm="' + p[2] + '"><circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="4.5"/><text class="ov-val" x="' + p[0].toFixed(1) + '" y="' + (p[1] - 10).toFixed(1) + '" text-anchor="middle">' + mm[p[2]].t + '</text>' +
          '<text class="ov-ax" x="' + p[0].toFixed(1) + '" y="' + (H2 - 9) + '" text-anchor="middle">' + p[2] + '</text></g>').join('') + '</svg><div class="ov-tip" hidden></div></div>';
    }

    /* ---- 每月各类型班次天数（可排序，点月份/单元格下钻） ---- */
    let dist = '<div class="ot-empty">还没有已保存的排班。</div>';
    if (d.cols.length) {
      const get = (k, c) => (c === '_t' ? d.cols.reduce((a, s) => a + ((d.perMonth[k] || {})[s] || 0), 0) : ((d.perMonth[k] || {})[c] || 0));
      const rows = d.mks.filter((k) => ovSM === 'all' || k === ovSM);
      if (ovSort.col) rows.sort((a, b) => (ovSort.col === '_m' ? (a < b ? -1 : a > b ? 1 : 0) : get(a, ovSort.col) - get(b, ovSort.col)) * ovSort.dir);
      const sum = {}; let all = 0;
      rows.forEach((k) => d.cols.forEach((c) => { const v = get(k, c); sum[c] = (sum[c] || 0) + v; all += v; }));
      const th = (col, label, cls) => '<th class="' + cls + ' srt" data-sort="' + esc(col) + '">' + esc(label) + '<em>' + (ovSort.col === col ? (ovSort.dir > 0 ? '↑' : '↓') : '⇅') + '</em></th>';
      dist = '<div class="ov-scroll"><table class="ov-tbl zebra"><thead><tr>' + th('_m', '月份', '') + d.cols.map((c) => th(c, c, 'r')).join('') + th('_t', '合计', 'r') + '</tr></thead><tbody>' +
        rows.map((k) => '<tr><td class="lnk" data-label="月份" data-drill="m:' + k + '">' + k + '</td>' +
          d.cols.map((c) => { const v = get(k, c); return '<td data-label="' + esc(c) + '" class="r' + (v ? ' lnk' : '') + '"' + (v ? ' data-drill="c:' + k + '|' + esc(c) + '"' : '') + '>' + (v || '–') + '</td>'; }).join('') +
          '<td data-label="合计" class="r"><b>' + get(k, '_t') + '</b></td></tr>').join('') +
        '<tr class="sum"><td>合计</td>' + d.cols.map((c) => '<td class="r">' + (sum[c] || '–') + '</td>').join('') + '<td class="r"><b>' + all + '</b></td></tr></tbody></table></div>';
    }

    /* ---- 各加班时段分布 ---- */
    const grp = {};
    const rg = (o) => (SB.hmText(o.start) || o.start) + '-' + (SB.hmText(o.end) || o.end);
    yRecs.forEach((o) => {
      const sh = o.auto ? (o.shift || '加班') : '手工';
      const key = sh + '|' + rg(o);
      if (!grp[key]) grp[key] = { shift: sh, range: rg(o), n: 0, r: 0, key: key };
      grp[key].n += 1;
      if (o.registered) grp[key].r += 1;
    });
    const gl = Object.keys(grp).map((k) => grp[k]).sort((a, b) => b.n - a.n);
    const slot = !gl.length ? '<div class="ot-empty">' + esc(ovYear) + ' 年没有加班记录。</div>' :
      '<div class="ov-scroll ov-slotbox"><table class="ov-tbl"><thead><tr><th>#</th><th class="c">班次</th><th>加班时段</th><th style="width:38%">占比</th><th class="r">次数</th><th class="r">已登记</th></tr></thead><tbody>' +
      gl.map((g, i) => {
        const p = g.n / yRecs.length * 100;
        return '<tr class="lnk" data-drill="s:' + esc(g.key) + '"><td><span class="ov-rk r' + Math.min(i + 1, 4) + '">' + (i + 1) + '</span></td><td class="c">' + esc(g.shift) + '</td><td class="num">' + esc(g.range) + '</td>' +
          '<td><div class="ov-pct"><div class="ov-pbar"><i style="width:' + p.toFixed(1) + '%"></i></div><span>' + ovFmt(p) + '%</span></div></td>' +
          '<td class="r"><b>' + g.n + '</b></td><td class="r">' + g.r + '/' + g.n + '</td></tr>';
      }).join('') + '</tbody></table></div>';

    /* ---- 加班核对 ---- */
    const ck = ovCheck(d, recs, today);
    const ckTile = (n, title, desc, drill, bad) => '<div class="ov-tile ck ' + (n ? bad : 'good') + '"' + (n ? ' data-drill="' + drill + '"' : '') + '><h4>' + title + '</h4><div class="ov-num">' + n + '<small>' + (n ? '条' : '无差异') + '</small></div><div class="ov-note">' + desc + '</div></div>';

    box.innerHTML =
      '<div class="ov-top"><div class="ov-sub">' + esc(sub) + '</div></div>' +
      '<div class="ov-grid">' +
      tile('', '', '<h4>排班总天数</h4><div class="ov-num">' + d.totalDays + '</div>') +
      tile('', '', '<h4>班次类型数</h4><div class="ov-num">' + d.cols.length + '</div>') +
      tile('', 'q:all', '<h4>加班时长（' + ovFmt(avgH) + 'h/次）' + qSel + '</h4><div class="ov-num">' + ovFmt(qHrs) + '<small>小时</small></div><div class="ov-note">共 ' + qRecs.length + ' 次</div>') +
      tile('', 'q:all', '<h4>加班登记率' + qSel + '</h4><div class="ov-rate"><div><div class="ov-num">' + (rate == null ? '—' : ovFmt(rate) + '%') + '</div><div class="ov-note">已登记 ' + qReg + ' / ' + qRecs.length + ' 条</div></div>' + ring + '</div>') +
      '</div>' +
      '<div class="ov-cap">加班登记进度 · 统计月份 ' + nowMk + '（口径按 ' + stamp + ' 计算）<br>各季度范围 ' + qs.slice(0, 4).map(qRange).join('、') + '</div>' +
      '<div class="ov-grid g3">' +
      tile('p ok', 'k:reg', '<div><h4>已登记（本月 ' + nowMk + '）</h4><div class="ov-note">本月已到期 ' + mPast + ' 天</div></div><div class="ov-num">' + mReg + '<small>天 / ' + mRecs.length + ' 天</small></div>') +
      tile('p ' + (mDue ? 'bad' : 'good'), 'k:due', '<div><h4>到期未登记</h4><div class="ov-note">加班日期已过且未勾选登记</div></div><div class="ov-num">' + mDue + '<small>天</small></div>') +
      tile('p wait', 'k:wait', '<div><h4>未到期</h4><div class="ov-note">加班日期在 ' + today + ' 当天或之后</div></div><div class="ov-num">' + mWait + '<small>天</small></div>') +
      '</div>' +
      '<div class="ov-cap">口径：统计月份 = 打开页面当天所在月份；「到期未登记」= 加班日期早于今天且未勾选登记，「未到期」= 加班日期在今天当天或之后且未登记。登记状态与下方「加班登记」是同一份数据，勾选后这里立即更新；被「×」忽略的加班日不计入。点任一数字可下钻到对应记录。</div>' +
      '<div class="card"><h2>加班情况（按月）</h2><div class="ov-row"><span class="ov-sub">班表标注的加班天数 与 已勾选登记的条数，按月对照</span>' + sel('y', ys.map((y) => [y, y + ' 年']), ovYear) + '</div>' + bars + '</div>' +
      '<div class="card"><h2>各月班次分布</h2>' +
      '<div class="ov-row">' + sel('sm', [['all', '全部月份']].concat(d.mks.map((k) => [k, k])), ovSM) + '<span class="ov-sub">共 ' + (ovSM === 'all' ? d.mks.length : 1) + ' 个月份 · 合计 ' + (ovSM === 'all' ? d.totalDays : d.cols.reduce((a, c) => a + ((d.perMonth[ovSM] || {})[c] || 0), 0)) + ' 天</span></div>' + dist + '</div>' +
      '<div class="card"><h2>各月加班统计</h2><div class="ov-hd">' + esc(head) + '</div>' +
      '<div class="ov-row"><span class="ov-sub">按班表标注统计，单位：天；虚线为月均值，点折线上的点跳到该月加班登记</span><span class="ov-row-r"><span class="ov-sub">共 ' + mk2.length + ' 个月份 · 合计 ' + sumT + ' 天</span>' + sel('y', ys.map((y) => [y, y + ' 年']), ovYear) + '</span></div>' +
      line + '</div>' +
      '<div class="card"><h2>各加班时段分布（' + esc(ovYear) + ' 年）</h2><div class="ov-sub" style="margin-bottom:8px">条形长度 = 该时段加班次数占全部加班次数的比例；「已登记」来自下方加班登记；点行查看该时段的登记记录</div>' + slot + '</div>' +
      '<div class="card"><h2>加班核对</h2><div class="ov-sub" style="margin-bottom:10px">把班表的加班标识与加班登记对一遍，有差异的才会高亮；点数字看明细</div><div class="ov-grid">' +
      ckTile(ck.due.length, '班表有加班但未登记', '日期已过、还没勾选已登记（全部月份）', 'k:cdue', 'bad') +
      ckTile(ck.orphan.length, '已登记但班表未标加班', '多半是排班改过，或这天被「×」忽略', 'k:orphan', 'bad') +
      ckTile(ck.wait.length, '未到日期的待登记', '加班日期在今天当天或之后（全部月份）', 'k:cwait', 'wait') +
      ckTile(ck.mis.length, '班次名与加班标识不一致', '带 +1H 的班次应算加班，反之亦然', 'k:mis', 'bad') +
      '</div></div>';
  }

  /* 下钻：生成明细行 */
  function ovDrillData(key) {
    const d = ovCollect();
    const recs = otDerived();
    const today = SB.ymdOf(new Date());
    const nowMk = today.slice(0, 7);
    const st = state || {};
    const rg = (o) => (SB.hmText(o.start) || o.start) + '-' + (SB.hmText(o.end) || o.end);
    const stat = (o) => (o.registered ? '已登记' : (o.date < today ? '未登记' : '未到期'));
    const recRows = (list) => list.map((o) => [o.date + ' ' + ovWk(o.date), o.auto ? (o.shift || '加班') : '手工', rg(o), stat(o)]);
    const recCols = ['日期', '班次', '加班时段', '状态'];
    const kind = key.slice(0, 1);
    const arg = key.slice(2);
    if (kind === 'm' || kind === 'c') {
      const parts = arg.split('|');
      const mk = parts[0];
      const list = (d.days[mk] || []).filter((x) => kind === 'm' || x.shift === parts[1]);
      const reg = st.otRegistered || {};
      const stx = Object.assign({}, st, { otHours: draft.otHours, otOverrides: draft.otOverrides || {}, otIgnored: draft.otIgnored || {} });
      return { title: mk + (parts[1] ? ' · ' + parts[1] : ' 排班') + '（' + list.length + ' 天）', cols: ['日期', '班次', '班次时间', '加班', '登记'],
        rows: list.map((x) => { const ot = SB.dayOvertime(stx, x.day); return [x.ymd + ' ' + ovWk(x.ymd), x.shift, SB.shiftText(st, x.shift), ot ? '是' : '', ot ? (reg[x.ymd] ? '已登记' : '未登记') : '']; }) };
    }
    if (kind === 's') {
      const ps = arg.split('|');
      const list = recs.filter((o) => o.date.slice(0, 4) === ovYear && (o.auto ? (o.shift || '加班') : '手工') === ps[0] && rg(o) === ps[1]);
      return { title: ps[0] + ' ' + ps[1] + '（' + list.length + ' 次）', cols: recCols, rows: recRows(list) };
    }
    if (kind === 'q') {
      const qOf = (ymd) => ymd.slice(0, 4) + ' Q' + Math.ceil(Number(ymd.slice(5, 7)) / 3);
      const list = recs.filter((o) => qOf(o.date) === ovQ);
      return { title: ovQ + ' 加班记录（' + list.length + ' 次）', cols: recCols, rows: recRows(list) };
    }
    const ck = ovCheck(d, recs, today);
    const mine = recs.filter((o) => o.date.slice(0, 7) === nowMk);
    if (arg === 'reg') { const l = mine.filter((o) => o.registered); return { title: '本月已登记（' + l.length + ' 天）', cols: recCols, rows: recRows(l) }; }
    if (arg === 'due') { const l = mine.filter((o) => !o.registered && o.date < today); return { title: '本月到期未登记（' + l.length + ' 天）', cols: recCols, rows: recRows(l) }; }
    if (arg === 'wait') { const l = mine.filter((o) => !o.registered && o.date >= today); return { title: '本月未到期（' + l.length + ' 天）', cols: recCols, rows: recRows(l) }; }
    if (arg === 'cdue') return { title: '班表有加班但未登记（' + ck.due.length + ' 条）', cols: recCols, rows: recRows(ck.due) };
    if (arg === 'cwait') return { title: '未到日期的待登记（' + ck.wait.length + ' 条）', cols: recCols, rows: recRows(ck.wait) };
    if (arg === 'orphan') return { title: '已登记但班表未标加班（' + ck.orphan.length + ' 条）', cols: ['日期', '说明'], rows: ck.orphan.map((x) => [x.ymd + ' ' + ovWk(x.ymd), x.why]) };
    if (arg === 'mis') return { title: '班次名与加班标识不一致（' + ck.mis.length + ' 条）', cols: ['日期', '班次', '说明'], rows: ck.mis.map((x) => [x.ymd + ' ' + ovWk(x.ymd), x.shift, x.why]) };
    return null;
  }

  function ovDrill(key) {
    const r = ovDrillData(key);
    const mask = $('ovMask');
    if (!r || !mask) return;
    $('ovMTitle').textContent = r.title;
    $('ovMBody').innerHTML = r.rows.length
      ? '<table class="ov-tbl"><thead><tr>' + r.cols.map((c) => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' +
        r.rows.map((row) => '<tr>' + row.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>'
      : '<div class="ot-empty">没有记录。</div>';
    mask.classList.add('open');
  }

  function ovExport() {
    const d = ovCollect();
    const recs = otDerived();
    const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
    const lines = [['月份'].concat(d.cols, ['班表加班天数', '已登记', '未登记']).map(q).join(',')];
    d.mks.forEach((k) => {
      const r = recs.filter((o) => o.date.slice(0, 7) === k);
      const reg = r.filter((o) => o.registered).length;
      lines.push([k].concat(d.cols.map((c) => (d.perMonth[k] || {})[c] || 0), [r.length, reg, r.length - reg]).map(q).join(','));
    });
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '班次概览_' + SB.ymdOf(new Date()) + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* 点月份：把下方「加班登记」切到该月并滚过去 */
  function ovJump(mk) {
    const y = mk.slice(0, 4);
    const m = String(Number(mk.slice(5, 7)));
    const ye = $('otYear');
    const me = $('otMonth');
    if (ye && ye.querySelector('option[value="' + y + '"]')) ye.value = y;
    if (me) me.value = m;
    renderOtList();
    const s = $('otRegSection');
    if (s) s.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function bindOverview() {
    const box = $('ovBox');
    if (!box) return;
    box.addEventListener('change', (e) => {
      const s = e.target.closest('[data-ov]');
      if (!s) return;
      const k = s.getAttribute('data-ov');
      if (k === 'q') ovQ = s.value;
      else if (k === 'y') ovYear = s.value;
      else if (k === 'sm') ovSM = s.value;
      renderOverview();
    });
    /* 悬停：柱子/折线点高亮，弹出当月两组数值；其它月份淡出 */
    box.addEventListener('mouseover', (e) => {
      const g = e.target.closest && e.target.closest('[data-ovm]');
      const wrap = g && g.closest('.ov-tipwrap');
      if (!g || !wrap) return;
      const k = g.getAttribute('data-ovm');
      const v = ovTipData[k] || { t: 0, r: 0 };
      const tip = wrap.querySelector('.ov-tip');
      if (!tip) return;
      tip.innerHTML = '<b>' + esc(k) + '</b>' +
        '<span><i class="a"></i>班表标注 ' + v.t + ' 天</span>' +
        '<span><i class="g"></i>已登记 ' + v.r + ' 条</span>' +
        '<em>点击查看该月明细</em>';
      wrap.querySelectorAll('.hot').forEach((x) => x.classList.remove('hot'));
      g.classList.add('hot');
      wrap.classList.add('hovering');
      tip.hidden = false;
      const gr = g.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      const left = Math.max(0, Math.min(wr.width - tw, gr.left + gr.width / 2 - wr.left - tw / 2));
      tip.style.left = left + 'px';
      tip.style.top = Math.max(0, gr.top - wr.top - th - 8) + 'px';
    });
    box.addEventListener('mouseout', (e) => {
      const wrap = e.target.closest && e.target.closest('.ov-tipwrap');
      if (!wrap) return;
      if (e.relatedTarget && wrap.contains(e.relatedTarget)) return;
      wrap.classList.remove('hovering');
      wrap.querySelectorAll('.hot').forEach((x) => x.classList.remove('hot'));
      const tip = wrap.querySelector('.ov-tip');
      if (tip) tip.hidden = true;
    });
    box.addEventListener('click', (e) => {
      if (e.target.closest('select')) return;
      const sr = e.target.closest('[data-sort]');
      if (sr) {
        const c = sr.getAttribute('data-sort');
        if (ovSort.col !== c) ovSort = { col: c, dir: 1 };
        else if (ovSort.dir === 1) ovSort.dir = -1;
        else ovSort = { col: '', dir: 1 };
        renderOverview();
        return;
      }
      const m = e.target.closest('[data-ovm]');
      if (m) { ovJump(m.getAttribute('data-ovm')); return; }
      const dr = e.target.closest('[data-drill]');
      if (dr) ovDrill(dr.getAttribute('data-drill'));
    });
    const mask = $('ovMask');
    if (mask) {
      mask.addEventListener('click', (e) => { if (e.target === mask) mask.classList.remove('open'); });
      $('ovMClose').addEventListener('click', () => mask.classList.remove('open'));
    }
  }

  function otHoursOf(o) {
    const tm = (x) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(x || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
    const a = tm(o.start);
    const b = tm(o.end);
    if (a == null || b == null) return 0;
    return Math.max(0, (b >= a ? b - a : b + 1440 - a) / 60);
  }

  let otEditDate = '';

  function openOtEditor(dateStr) {
    if (!draft) draft = buildDraft(state);
    otEditDate = dateStr || '';
    const rec = otEditDate ? SB.otRecordOn(Object.assign({}, state || {}, {
      otHours: draft.otHours, otOverrides: draft.otOverrides || {},
      otIgnored: draft.otIgnored || {}, otList: draft.otList || []
    }), otEditDate) : null;
    const list = otDerived();
    if (!rec && list.length) { otEditDate = list[0].date; }
    const cur = otEditDate ? (rec || list.find((x) => x.date === otEditDate)) : null;
    if (!cur) return;

    $('otEditTitle').textContent = '调整加班时间 · ' + SB.dateLabelCn(cur.date);
    $('otEditDate').value = cur.date;
    $('otEditStart').value = SB.hmText(cur.start) || '17:00';
    $('otEditEnd').value = SB.hmText(cur.end) || '18:00';
    $('otEditNote').value = cur.note || '';
    $('otEditDelete').style.display = '';
    syncOtHint();
    $('otMask').classList.add('open');
  }

  function closeOtEditor() {
    $('otMask').classList.remove('open');
    otEditDate = '';
  }

  function saveOtEditor() {
    if (!draft || !otEditDate) return;
    const start = $('otEditStart').value;
    const end = $('otEditEnd').value;
    if (!start || !end) { setMsg('请填加班起止时间。', 'err'); return; }
    draft.otOverrides = draft.otOverrides || {};
    draft.otOverrides[otEditDate] = { start: start, end: end, note: ($('otEditNote').value || '').trim() };
    closeOtEditor();
    renderOtList();
    touchDraft();
    setMsg('已更新 ' + SB.dateLabelCn(otEditDate) + ' 的加班时间，点「保存配置」生效。', 'ok');
  }

  /* v2.0.23：勾选 = 已登记（立即生效，不需要点「保存配置」；已登记的加班不再提醒） */
  /* 操作日志差异：加班时间/备注调整、忽略加班（保存配置时统一记录） */
  function diffOtChanges(prev, next) {
    const out = [];
    const pO = (prev && prev.otOverrides) || {};
    const nO = (next && next.otOverrides) || {};
    Object.keys(nO).forEach((k) => {
      const a = pO[k];
      const b = nO[k];
      if (!b) return;
      if (!a || JSON.stringify(a) !== JSON.stringify(b)) {
        out.push('加班调整：' + k.slice(5) + ' ' + (b.start || '') + ' - ' + (b.end || '') + (b.note ? '，备注：' + b.note : '，备注清空'));
      }
    });
    Object.keys(pO).forEach((k) => { if (!nO[k]) out.push('清除加班调整：' + k.slice(5)); });
    const pI = (prev && prev.otIgnored) || {};
    const nI = (next && next.otIgnored) || {};
    Object.keys(nI).forEach((k) => { if (!pI[k]) out.push('忽略加班：' + k.slice(5)); });
    Object.keys(pI).forEach((k) => { if (!nI[k]) out.push('取消忽略加班：' + k.slice(5)); });
    return out;
  }

  /* 操作日志差异：待办的新增 / 删除 / 完成 / 归档 / 修改 */
  function diffTodoChanges(prevList, nextList) {
    const out = [];
    const pm = {};
    const nm = {};
    (prevList || []).forEach((t) => { if (t) pm[t.id] = t; });
    (nextList || []).forEach((t) => { if (t) nm[t.id] = t; });
    Object.keys(nm).forEach((id) => {
      const n = nm[id];
      const p = pm[id];
      const label = n.title || '（无标题）';
      if (!p) { out.push('新增待办：' + label); return; }
      if (!p.done && n.done) out.push('完成待办：' + label);
      else if (p.done && !n.done) out.push('取消完成待办：' + label);
      if (!p.archived && n.archived) out.push('归档待办：' + label);
      else if (p.archived && !n.archived) out.push('恢复待办：' + label);
      if (p.title !== n.title || p.date !== n.date || p.time !== n.time || p.note !== n.note || p.repeatType !== n.repeatType) {
        out.push('修改待办：' + label);
      }
    });
    Object.keys(pm).forEach((id) => { if (!nm[id]) out.push('删除待办：' + (pm[id].title || '（无标题）')); });
    return out;
  }

  /* 操作日志：开关、登记等操作也记入总日志（与排班修改记录同一份列表） */
  async function appendOpLog(changes) {
    if (!changes || !changes.length) return;
    const entry = { ts: SB.tsLabel(new Date()), person: '', monthLabel: '', changes: changes };
    const nextLog = [entry].concat(Array.isArray(state.log) ? state.log : []).slice(0, 200);
    state = await SB.Store.set({ log: nextLog });
    renderLog();
  }

  async function setOtRegistered(dateStr, want) {
    if (!dateStr) return;
    const cur = Object.assign({}, (state && state.otRegistered) || {});
    const nowReg = !!want;
    if (!!cur[dateStr] === nowReg) return;
    if (nowReg) cur[dateStr] = Date.now(); else delete cur[dateStr];
    state = await SB.Store.set({ otRegistered: cur });
    renderOtList();
    await appendOpLog(['加班登记：' + SB.dateLabelCn(dateStr) + (nowReg ? ' 已登记' : ' 取消登记')]);
  }

  function ignoreOt(dateStr) {
    if (!draft || !dateStr) return;
    if (!confirm('确认忽略 ' + SB.dateLabelCn(dateStr) + ' 这次加班？忽略后不再提醒。')) return;
    draft.otIgnored = draft.otIgnored || {};
    draft.otIgnored[dateStr] = Date.now();
    if (draft.otOverrides) delete draft.otOverrides[dateStr];
    renderOtList();
    touchDraft();
    setMsg('已忽略 ' + SB.dateLabelCn(dateStr) + '，点「保存配置」生效。', 'ok');
  }

  function syncOtHint() {
    const d = $('otEditDate').value;
    const s0 = $('otEditStart').value;
    const e0 = $('otEditEnd').value;
    const el = $('otEditHint');
    if (!el) return;
    if (!d || !s0 || !e0) { el.textContent = '请填加班起止时间。'; return; }
    const at = $('cfgOtNextDayAt').value || (draft ? draft.otNextDayAt : '09:00');
    el.textContent = '已识别到这天排班带「加班」标识，时间按班次结束时间自动算好，可手动微调。' +
      '次日 ' + at + ' 会提醒登记：' + d + ' ' + s0 + ':00 - ' + d + ' ' + e0 + ':00。';
  }

  /* ---------- 提醒位置（示意图 + 滑块） ---------- */
  function renderPillPos() {
    if (!draft) return;
    const pa = (Number(draft.pillAlign) >= 0 && Number(draft.pillAlign) <= 100) ? Number(draft.pillAlign) : 50;
    const pt = (Number(draft.pillTop) >= 0 && Number(draft.pillTop) <= 100) ? Number(draft.pillTop) : 50;
    const aEl = $('cfgPillAlign');
    const tEl = $('cfgPillTop');
    if (aEl) aEl.value = String(pa);
    if (tEl) tEl.value = String(pt);
    const av = $('cfgPillAlignVal');
    if (av) av.textContent = pa + '%';
    const tv = $('cfgPillTopVal');
    if (tv) tv.textContent = pt + '%';

    fitPosBar();
    /* 示意图里的胶囊跟着动 */
    const pill = $('posPill');
    if (pill) {
      pill.style.left = pa + '%';
      pill.style.top = pt + '%';
    }
    const hint = $('cfgPillHint');
    if (hint) {
      const dx = pa <= 45 ? '偏左' : pa >= 55 ? '偏右' : '水平正中';
      const dy = pt <= 45 ? '偏上' : pt >= 55 ? '偏下' : '垂直居中';
      hint.dataset.base = '当前位置：' + dx + ' · ' + dy + '（' + pa + '% / ' + pt + '%）。' +
        '真实胶囊会按这个百分比贴在工作台顶栏；如果那个位置被按钮占了，会自动退到最近的空位，不会挡住原有按钮。';
      hint.textContent = hint.dataset.base;
    }
    /* 位置定好后测一次是否压住按钮（下一帧，等布局稳定） */
    if (pill) requestAnimationFrame(() => markPosOverlap(pill));
  }

  /* 示意图按真实顶栏 1488×46 的比例绘制，这里整体缩放到卡片宽度 */
  function fitPosBar() {
    const fit = $('posFit');
    const bar = $('posBar');
    if (!fit || !bar) return;
    const w = fit.clientWidth;
    if (!w) return;            /* 所在页签没显示时宽度为 0，切过去再算 */
    const k = w / 1488;
    bar.style.transform = 'scale(' + k + ')';
    fit.style.height = Math.round(46 * k) + 'px';
  }

  /* 示意图：这个位置会不会压住顶栏里原有按钮（真实场景会自动躲开） */
  function markPosOverlap(pill) {
    const bar = $('posBar');
    if (!bar || !pill) return false;
    const pr = pill.getBoundingClientRect();
    const others = bar.querySelectorAll('.pos-queue, .pos-item, .pos-avatar, .pos-name, .pos-online');
    let hit = false;
    Array.prototype.forEach.call(others, (el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      if (pr.right > r.left + 1 && pr.left < r.right - 1 && pr.bottom > r.top + 1 && pr.top < r.bottom - 1) hit = true;
    });
    pill.classList.toggle('pos-overlap', hit);
    const hint = $('cfgPillHint');
    if (hint) {
      const base = hint.dataset.base || '';
      hint.textContent = base + (hit ? ' ⚠ 这里会压住按钮——真实提醒会自动退到最近的空位，不会挡住它们。' : '');
    }
    return hit;
  }

  function setPillPos(pa, pt) {
    if (!draft) return;
    draft.pillAlign = Math.min(100, Math.max(0, Math.round(pa)));
    draft.pillTop = Math.min(100, Math.max(0, Math.round(pt)));
    renderPillPos();
    touchDraft();
    /* 弹窗模式：真实顶栏上的胶囊立即跟着走 */
    if (isPanel) {
      try {
        window.parent.postMessage({
          type: 'shift-board-pill-pos', align: draft.pillAlign, top: draft.pillTop
        }, '*');
      } catch (e) {}
    }
  }

  /* 「在真实顶栏预览」：让父窗口在当前真实位置挂一条示例提醒 */
  function previewPillOnRealBar() {
    if (!draft) return;
    if (!isPanel) {
      setMsg('打开工作台弹窗后才能预览真实顶栏位置（单独打开本页时没有系统顶栏）。', 'err');
      return;
    }
    try {
      window.parent.postMessage({
        type: 'shift-board-pill-preview', align: draft.pillAlign, top: draft.pillTop
      }, '*');
    } catch (e) {}
    setMsg('已在真实顶栏弹出示例提醒，看位置是否合适（8 秒后自动收起）。', 'ok');
  }

  function renderShiftTable() {
    if (!draft) return;
    const body = $('cfgShiftBody');
    body.innerHTML = '';
    Object.keys(draft.shifts).forEach((name) => {
      const m = draft.shifts[name] || {};
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td><input type="text" data-k="name" value="' + esc(name) + '"></td>' +
        '<td><input type="time" data-k="start" value="' + esc(m.start || '') + '"' + (m.rest ? ' disabled' : '') + '></td>' +
        '<td><input type="time" data-k="end" value="' + esc(m.end || '') + '"' + (m.rest ? ' disabled' : '') + '></td>' +
        '<td style="text-align:center;"><input type="checkbox" data-k="ot"' + (m.ot ? ' checked' : '') + (m.rest ? ' disabled' : '') + '></td>' +
        '<td style="text-align:center;"><input type="checkbox" data-k="rest"' + (m.rest ? ' checked' : '') + '></td>' +
        '<td style="text-align:center;"><button class="btn btn-danger btn-sm" type="button" data-del="1">✕</button></td>';
      tr.dataset.origin = name;
      body.appendChild(tr);
    });
  }

  /* 从表格读回草稿（不落库） */
  function syncShiftsFromTable() {
    const rows = Array.prototype.slice.call($('cfgShiftBody').querySelectorAll('tr'));
    const next = {};
    let bad = '';
    rows.forEach((tr) => {
      const q = (k) => tr.querySelector('[data-k="' + k + '"]');
      const name = (q('name').value || '').trim();
      const rest = q('rest').checked;
      const ot = q('ot').checked;
      const start = q('start').value;
      const end = q('end').value;
      if (!name) { bad = '班次名称不能为空。'; return; }
      if (!rest && (!start || !end)) bad = bad || ('班次「' + name + '」需要填写开始和结束时间。');
      next[name] = rest ? { start: '', end: '', ot: false, rest: true }
        : { start: start, end: end, ot: !!ot };
    });
    if (Object.keys(next).length) draft.shifts = next;
    touchDraft();
    return bad;
  }

  async function saveConfig() {
    if (!draft) return;
    const bad = syncShiftsFromTable();
    if (bad) { setMsg(bad, 'err'); return; }

    const now = new Date();
    const patch = {
      enabled: draft.enabled,
      showCountdown: draft.showCountdown,
      showNextRest: draft.showNextRest,
      todoNotify: draft.todoNotify,
      entryBadge: draft.entryBadge,
      todoAdvance: draft.todoAdvance,
      dailyTodoOn: draft.dailyTodoOn,
      dailyTodoMode: draft.dailyTodoMode,
      dailyTodoAt: draft.dailyTodoAt,
      mealNotify: draft.mealNotify,
      mealAdvance: draft.mealAdvance,
      tplTodoDueTitle: draft.tplTodoDueTitle,
      tplTodoDueSub: draft.tplTodoDueSub,
      tplTodoDailyTitle: draft.tplTodoDailyTitle,
      tplTodoDailySub: draft.tplTodoDailySub,
      tplMealTitle: draft.tplMealTitle,
      tplMealSub: draft.tplMealSub,
      otNotify: draft.otNotify,
      otNextDayAt: draft.otNextDayAt,
      otHours: draft.otHours,
      otLookback: draft.otLookback,
      otKeyword: draft.otKeyword,
      otList: JSON.parse(JSON.stringify(draft.otList || [])),
      otOverrides: JSON.parse(JSON.stringify(draft.otOverrides || {})),
      otIgnored: JSON.parse(JSON.stringify(draft.otIgnored || {})),
      tplOtTitle: draft.tplOtTitle,
      tplOtSub: draft.tplOtSub,
      tplOtGo: draft.tplOtGo,
      tplTodoGo: draft.tplTodoGo,
      tplMealGo: draft.tplMealGo,
      tplKnow: draft.tplKnow,
      month: '',
      monthStamp: '',
      person: draft.person,
      shifts: JSON.parse(JSON.stringify(draft.shifts)),
      mealOptions: draft.mealOptions.slice(),
      theme: Object.assign({}, draft.theme),
      customThemes: JSON.parse(JSON.stringify(draft.customThemes || [])),
      activeThemeName: draft.activeThemeName || '',
      darkMode: draft.darkMode || 'off',
      darkFrom: draft.darkFrom || '18:00',
      darkTo: draft.darkTo || '07:00',
      darkThemeKey: draft.darkThemeKey || 'night',
      pillAlign: draft.pillAlign,
      pillTop: draft.pillTop,
      todos: JSON.parse(JSON.stringify(draft.todos))
    };
    const SWITCHES = [
      ['enabled', '插件开关'], ['showCountdown', '显示下班倒计时'], ['showNextRest', '显示距下次休息'],
      ['todoNotify', '待办提醒'], ['entryBadge', '待办入口角标'], ['dailyTodoOn', '每日待办汇总'],
      ['mealNotify', '就餐提醒'], ['otNotify', '加班登记提醒'], ['pillAlign', '提醒对齐方式']
    ];
    const opChanges = [];
    SWITCHES.forEach(([k, label]) => {
      if (patch[k] === undefined || state[k] === undefined) return;
      if (state[k] === patch[k]) return;
      opChanges.push(label + '：' + (typeof patch[k] === 'boolean' ? (patch[k] ? '开启' : '关闭') : String(patch[k])));
    });
    if (state.mealAdvance !== patch.mealAdvance && patch.mealAdvance !== undefined) opChanges.push('就餐提醒提前：' + patch.mealAdvance + ' 分钟');
    if (state.otNextDayAt !== patch.otNextDayAt && patch.otNextDayAt !== undefined) opChanges.push('加班登记提醒时间：次日 ' + patch.otNextDayAt);
    opChanges.push.apply(opChanges, diffOtChanges(state, patch));
    opChanges.push.apply(opChanges, diffTodoChanges(state.todos, patch.todos));
    if (opChanges.length) {
      patch.log = [{ ts: SB.tsLabel(now), person: '', monthLabel: '', changes: opChanges }]
        .concat(Array.isArray(state.log) ? state.log : []).slice(0, 200);
    }
    state = await SB.Store.set(patch);
    applyEffectiveTheme();
    draft = buildDraft(state);
    savedSignature = draftSignature(draft);
    markDirty(false);
    $('cfgSaved').classList.add('on');
    const bar = document.querySelector('.savebar');
    const sbtn = $('cfgSave');
    if (bar) bar.classList.add('is-saved');
    if (sbtn) { sbtn.classList.add('just-saved'); sbtn.textContent = '已保存 ✓'; }
    setTimeout(() => {
      $('cfgSaved').classList.remove('on');
      if (bar) bar.classList.remove('is-saved');
      if (sbtn) { sbtn.classList.remove('just-saved'); sbtn.textContent = '保存配置'; }
    }, 2800);
    setMsg('配置已保存。', 'ok');
    renderBoard();
  }

  /* ---------------- 导入 ---------------- */

  /* ---------- 班次配置（原手工排班）---------- */
  function manSetMsg(text, kind) {
    const el = $('manMsg');
    if (!el) return;
    el.textContent = text || '';
    el.style.color = kind === 'err' ? '#b4432f' : (kind === 'ok' ? '#2f7a4d' : '');
  }
  function manShiftKeys() {
    const shifts = (draft && draft.shifts) || (state && state.shifts) || {};
    const keys = Object.keys(shifts);
    return keys.length ? keys : ['早', '日', '晚1', '晚1+1H', '休'];
  }
  function manMealKeys() {
    return ((draft && draft.mealOptions) || (state && state.mealOptions) ||
      ['无', '11:00-12:00', '12:00-13:00', '13:00-14:00', '14:00-15:00', '15:00-16:00']).slice();
  }
  /* 班次里的 h / H 不分大小写：先按已配置的班次名忽略大小写对上，对不上就把 h 统一成 H（晚1+1h → 晚1+1H） */
  function manIsConfiguredShift(v) {
    const low = String(v || '').toLowerCase();
    return manShiftKeys().some((k) => String(k).toLowerCase() === low);
  }
  function manNormShift(v) {
    const s = SB.normShift(v);       /* h→H、日1→日+1H、早1→早+1H */
    if (!s) return s;
    const low = s.toLowerCase();
    const keys = manShiftKeys();
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i]).toLowerCase() === low) return keys[i];
    }
    return s;
  }

  /* ---- 班次配置表的「查看 / 编辑」模式 + 未保存提示 ----
     已保存过的月份默认只读，只能在「已保存的排班」里点「编辑」才能改；没保存过的月份直接可填 */
  let manMode = 'view';          /* 'view' 只读 | 'edit' 编辑已保存的排班 | 'add' 添加新排班 */
  let manOrigin = null;          /* 编辑时记住原来的 年/月/姓名，用于改名判断 */
  let manLastView = null;        /* 最近一次查看/编辑的排班，取消时回到它 */
  let manSnap = '';              /* 载入时的格子内容，用来判断有没有未保存的修改 */
  let manPrev = null;            /* 上一次载入的 年/月/姓名，取消切换时用来还原 */
  let manSavedTimer = null;
  function manSnapshot() {
    const body = $('manBody');
    if (!body) return '';
    const a = Array.prototype.map.call(body.querySelectorAll('input.man-shift'), (x) => x.value.trim());
    const b = Array.prototype.map.call(body.querySelectorAll('input.man-meal'), (x) => x.value.trim());
    const c = Array.prototype.map.call(body.querySelectorAll('input.man-note'), (x) => x.value.trim());
    return a.join('|') + '##' + b.join('|') + '##' + c.join('|');
  }
  function manIsDirty() {
    if (manMode === 'view') return false;
    if (manSnapshot() !== manSnap) return true;
    return !!(manMode === 'edit' && manOrigin && manSel().name !== manOrigin.name);
  }
  function manDupText(y, m, name) {
    return '已存在「' + y + '年' + m + '月 · ' + name + '」的排班，已切换为查看。要修改请点「编辑」；要新增请换一个月份或姓名。';
  }
  function manSel() {
    return {
      y: Number(($('manYear') && $('manYear').value) || 0),
      m: Number(($('manMonth') && $('manMonth').value) || 0),
      name: (($('manName') && $('manName').value) || '').trim()
    };
  }
  function manHasSaved(y, m, name) {
    const mo = state && state.months && state.months[SB.monthKey(y, m)];
    return !!(name && mo && mo.people && mo.people[name]);
  }
  function setToggleBtn(btn, on) { if (btn) btn.classList.toggle('is-on', !!on); }
  function manRefreshState() {
    const sel = manSel();
    const view = manMode === 'view';
    const add = manMode === 'add';
    const dirty = manIsDirty();
    const wrap = $('manSheetWrap');
    if (wrap) wrap.classList.toggle('locked', view);
    const body = $('manBody');
    if (body) body.querySelectorAll('input').forEach((x) => { x.readOnly = view; });
    const row = $('manSelRow');
    if (row) row.classList.toggle('hidden', view);
    const yEl = $('manYear'), mEl = $('manMonth'), nEl = $('manName');
    if (yEl) yEl.disabled = !add;
    if (mEl) mEl.disabled = !add;
    if (nEl) nEl.readOnly = view;
    const tag = $('manModeTag');
    if (tag) {
      const label = SB.monthLabel(SB.monthKey(sel.y, sel.m)) + (sel.name ? ' · ' + sel.name : '');
      tag.className = 'man-tag ' + (view ? 'view' : 'edit');
      tag.textContent = view
        ? (manHasSaved(sel.y, sel.m, sel.name) ? '查看中（只读）· ' + label : '暂无排班 · 点「添加排班」新增')
        : (add ? '添加中 · ' + label + '（新排班）' : '编辑中 · ' + label);
    }
    const dt = $('manDirtyTag');
    if (dt) dt.classList.toggle('on', dirty);
    const hideIf = (id, hide) => { const b = $(id); if (b) b.classList.toggle('hidden', hide); };
    hideIf('manSave', view);
    hideIf('manPasteShiftBtn', view);
    hideIf('manPasteMealBtn', view);
    hideIf('manAddBtn', !view);
    hideIf('manCancelBtn', view);
    const sv = $('manSave');
    if (sv) sv.classList.toggle('need-save', dirty);
  }
  function manFlashSaved() {
    const t = $('manSavedTag');
    if (!t) return;
    t.classList.add('on');
    clearTimeout(manSavedTimer);
    manSavedTimer = setTimeout(() => t.classList.remove('on'), 3200);
  }
  function manEnsureYear(year) {
    const yEl = $('manYear');
    if (!yEl) return;
    if (!Array.prototype.some.call(yEl.options, (o) => Number(o.value) === year)) {
      const o = document.createElement('option');
      o.value = String(year); o.textContent = String(year);
      yEl.appendChild(o);
    }
  }
  /* 有未保存修改时，切换月份 / 姓名前先确认 */
  function manConfirmLeave() {
    if (!manIsDirty()) return true;
    return confirm('这个月的班次有未保存的修改，放弃这些修改并继续？');
  }
  function manSelectorChanged() {
    if (manMode === 'view') return;
    if (manMode === 'edit') { manRefreshState(); return; }
    const sel = manSel();
    if (!manConfirmLeave()) {
      if (manPrev) {
        manEnsureYear(manPrev.y);
        if ($('manYear')) $('manYear').value = String(manPrev.y);
        if ($('manMonth')) $('manMonth').value = String(manPrev.m);
        if ($('manName')) $('manName').value = manPrev.name;
      }
      return;
    }
    if (sel.name && manHasSaved(sel.y, sel.m, sel.name)) {
      renderManGrid('view');
      manSetMsg(manDupText(sel.y, sel.m, sel.name), 'err');
      return;
    }
    renderManGrid('add');
  }
  function manAddNew() {
    if (!manConfirmLeave()) return;
    const sel = manSel();
    let y = sel.y || new Date().getFullYear();
    let m = sel.m || (new Date().getMonth() + 1);
    const name = sel.name || (state && state.person) || '';
    let guard = 0;
    while (name && manHasSaved(y, m, name) && guard < 24) { m++; if (m > 12) { m = 1; y++; } guard++; }
    manEnsureYear(y);
    if ($('manYear')) $('manYear').value = String(y);
    if ($('manMonth')) $('manMonth').value = String(m);
    if ($('manName')) $('manName').value = name;
    renderManGrid('add');
  }
  function manCancelEdit() {
    if (manIsDirty() && !confirm('放弃未保存的修改？')) return;
    const last = manLastView;
    if (last) {
      manEnsureYear(last.y);
      if ($('manYear')) $('manYear').value = String(last.y);
      if ($('manMonth')) $('manMonth').value = String(last.m);
      if ($('manName')) $('manName').value = last.name;
    }
    renderManGrid('view');
  }
  function fillManDatalists() {
    const sl = $('manShiftList');
    const ml = $('manMealList');
    if (sl) sl.innerHTML = manShiftKeys().map((k) => '<option value="' + esc(k) + '">').join('');
    if (ml) ml.innerHTML = manMealKeys().map((k) => '<option value="' + esc(k) + '">').join('');
  }
  function initManSelectors() {
    const yEl = $('manYear');
    const mEl = $('manMonth');
    if (!yEl || !mEl) return;
    const now = new Date();
    const cy = now.getFullYear();
    let yHtml = '';
    for (let y = cy - 1; y <= cy + 1; y++) {
      yHtml += '<option value="' + y + '"' + (y === cy ? ' selected' : '') + '>' + y + '</option>';
    }
    yEl.innerHTML = yHtml;
    let mHtml = '';
    for (let m = 1; m <= 12; m++) {
      mHtml += '<option value="' + m + '"' + (m === (now.getMonth() + 1) ? ' selected' : '') + '>' + m + ' 月</option>';
    }
    mEl.innerHTML = mHtml;
    const nameEl = $('manName');
    if (nameEl && !nameEl.value) nameEl.value = (state && state.person) || '';
    fillManDatalists();
  }
  function manMarkRestCells() {
    const body = $('manBody');
    if (!body) return;
    body.querySelectorAll('input.man-shift').forEach((inp) => {
      const td = inp.parentElement;
      if (!td) return;
      if (/^休|假/.test((inp.value || '').trim())) td.classList.add('rest-cell');
      else td.classList.remove('rest-cell');
    });
  }
  function manApplyCellsToRow(kind, cells) {
    const body = $('manBody');
    if (!body || manMode === 'view') return 0;
    const isShift = kind === 'shift';
    const kindSel = kind === 'note' ? 'input.man-note' : (isShift ? 'input.man-shift' : 'input.man-meal');
    const inputs = body.querySelectorAll(kindSel);
    let n = 0;
    inputs.forEach((inp, i) => {
      if (cells[i] == null) return;
      let v = String(cells[i]).trim();
      if (kind === 'note') {
        inp.value = v.slice(0, NOTE_MAX);
        n++;
        return;
      }
      if (v === '') {
        if (isShift) return;
        inp.value = '';
        n++;
        return;
      }
      if (isShift && !manIsConfiguredShift(v) && /^休|假|休息/.test(v)) v = '休';
      if (isShift) v = manNormShift(v);
      if (!isShift && /^(休|假|休息|无|—|-|－)$/.test(v)) v = '';
      inp.value = v;
      n++;
    });
    if (isShift) manMarkRestCells();
    manRefreshState();
    return n;
  }
  function manBindSheetEvents() {
    const body = $('manBody');
    if (!body || body._manBound) return;
    body._manBound = true;
    body.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest && e.target.closest('.note-expand');
      if (btn) openNoteEditor(Number(btn.getAttribute('data-day')));
    });
    body.addEventListener('input', (e) => {
      const t = e.target;
      if (t && t.classList && t.classList.contains('man-shift')) manMarkRestCells();
      manRefreshState();
    });
    /* 改完离开格子时自动纠正 h / H */
    body.addEventListener('change', (e) => {
      const t = e.target;
      if (t && t.classList && t.classList.contains('man-shift')) {
        const fixed = manNormShift(t.value);
        if (fixed !== t.value) t.value = fixed;
        manMarkRestCells();
      }
      manRefreshState();
    });
    /* 在格子里 Ctrl+V：整行拆开填进班次行/就餐行（避免全挤在一个格子） */
    body.addEventListener('paste', (e) => {
      const t = e.target;
      if (!t || !t.classList) return;
      const isShift = t.classList.contains('man-shift');
      const isMeal = t.classList.contains('man-meal');
      const isNote = t.classList.contains('man-note');
      if (!isShift && !isMeal && !isNote) return;
      if (manMode === 'view') return;
      const cd = e.clipboardData || window.clipboardData;
      const text = (cd && (cd.getData('text/plain') || cd.getData('text'))) || '';
      if (!text) return;
      /* 备注行的内容是文字，不能当成姓名去掉；只去掉表头「备注」 */
      let cells = t.classList.contains('man-note')
        ? manSplitRow(text).filter((c, i) => !(i === 0 && /^备注$/.test(String(c).trim())))
        : manStripName(manSplitRow(text));
      while (cells.length && !String(cells[cells.length - 1] || '').trim()) cells.pop();
      /* 只有 1 格：当作普通单格粘贴，不拦截 */
      if (cells.length <= 1) return;
      e.preventDefault();
      e.stopPropagation();
      const kind = isShift ? 'shift' : (isMeal ? 'meal' : 'note');
      const n = manApplyCellsToRow(kind, cells);
      manSetMsg('已拆分粘贴 ' + n + ' 格' + (isShift ? '班次' : (isMeal ? '就餐' : '备注')) +
        '（共识别 ' + cells.length + ' 段）。', 'ok');
    });
  }
  /* ---------- 备注展开编辑 ---------- */
  const NOTE_MAX = 60;
  let noteTarget = null;
  function noteSubText(day) {
    const y = Number(($('manYear') && $('manYear').value) || 0);
    const m = Number(($('manMonth') && $('manMonth').value) || 0);
    const name = ($('manName') && $('manName').value.trim()) || '';
    const shiftInp = $('manBody') && $('manBody').querySelector('input.man-shift[data-day="' + day + '"]');
    const shift = shiftInp ? (shiftInp.value.trim() || '未排') : '未排';
    const wk = y && m ? '周' + SB.weekLabel(new Date(y, m - 1, day).getDay()) : '';
    return y + '年' + m + '月' + day + '日 ' + wk + ' · 班次：' + shift + (name ? ' · ' + name : '');
  }
  function noteCountRefresh() {
    const area = $('noteArea');
    const cnt = $('noteCount');
    const len = area.value.length;
    cnt.textContent = len + '/' + NOTE_MAX;
    cnt.classList.toggle('over', len > NOTE_MAX);
  }
  function openNoteEditor(day) {
    const inp = $('manBody') && $('manBody').querySelector('input.man-note[data-day="' + day + '"]');
    if (!inp) return;
    noteTarget = inp;
    const view = manMode === 'view';
    $('noteTitleDay').textContent = '备注';
    $('noteSub').textContent = noteSubText(day);
    $('noteSub').title = $('noteSub').textContent;
    $('noteArea').value = inp.value;
    $('noteArea').readOnly = view;
    $('noteOk').style.display = view ? 'none' : '';
    $('noteCancelBtn').textContent = view ? '关闭' : '取消';
    noteCountRefresh();
    $('noteMask').classList.add('open');
    if (!view) $('noteArea').focus();
  }
  function closeNoteEditor() {
    $('noteMask').classList.remove('open');
    noteTarget = null;
  }
  function confirmNoteEditor() {
    if (noteTarget && manMode !== 'view') {
      noteTarget.value = $('noteArea').value;
      noteTarget.dispatchEvent(new Event('input', { bubbles: true }));
    }
    closeNoteEditor();
  }

  /* 清空整行（班次行 / 就餐行），确认后仍需点「保存本月排班」 */
  function manClearRow(kind) {
    const body = $('manBody');
    if (!body || manMode === 'view') { manSetMsg('当前是查看模式，请先点「添加排班」或在「已保存的排班」里点「编辑」。', 'err'); return; }
    const isShift = kind === 'shift';
    body.querySelectorAll(isShift ? 'input.man-shift' : 'input.man-meal').forEach((inp) => { inp.value = ''; });
    if (isShift) manMarkRestCells();
    manRefreshState();
    manSetMsg('已清空' + (isShift ? '班次行' : '就餐行') + '，确认后点「保存本月排班」。', '');
  }
  async function manPasteFromClipboard(kind) {
    if (manMode === 'view') { manSetMsg('当前是查看模式，请先点「添加排班」或在「已保存的排班」里点「编辑」。', 'err'); return; }
    let text = '';
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        text = await navigator.clipboard.readText();
      }
    } catch (err) {
      manSetMsg('无法读取剪贴板，请先点「班次」或「就餐」行的某个格子，再按 Ctrl+V。', 'err');
      return;
    }
    if (!text || !String(text).trim()) {
      manSetMsg('剪贴板是空的，请先在 Excel 里复制一行。', 'err');
      return;
    }
    let cells = manStripName(manSplitRow(text));
    while (cells.length && !String(cells[cells.length - 1] || '').trim()) cells.pop();
    if (!cells.length) {
      manSetMsg('没有识别到可填入的内容。', 'err');
      return;
    }
    const n = manApplyCellsToRow(kind, cells);
    manSetMsg('已填入 ' + n + ' 格' + (kind === 'shift' ? '班次' : '就餐') +
      '（识别 ' + cells.length + ' 段）。请核对后保存。', 'ok');
  }
  function renderManGrid(modeOpt) {
    const head = $('manHead');
    const body = $('manBody');
    if (!head || !body) return;
    fillManDatalists();
    const y = Number(($('manYear') && $('manYear').value) || new Date().getFullYear());
    const m = Number(($('manMonth') && $('manMonth').value) || (new Date().getMonth() + 1));
    const name = (($('manName') && $('manName').value) || '').trim();
    const key = SB.monthKey(y, m);
    const dim = SB.daysInMonth(y, m);
    const existMap = {};
    if (name && state && state.months && state.months[key] && state.months[key].people) {
      const list = state.months[key].people[name] || [];
      list.forEach((d) => { existMap[d.date] = d; });
    }
    let headHtml = '<tr><th class="xls-corner"></th>';
    let shiftHtml = '<tr><td class="xls-rowh">班次</td>';
    let mealHtml = '<tr><td class="xls-rowh">就餐</td>';
    let noteHtml = '<tr><td class="xls-rowh">备注</td>';
    for (let day = 1; day <= dim; day++) {
      const dow = new Date(y, m - 1, day).getDay();
      const weekend = (dow === 0 || dow === 6);
      const rec = existMap[day] || {};
      const shift = rec.shift || '';
      const meal = rec.meal || '';
      const note = rec.note || '';
      headHtml += '<th class="' + (weekend ? 'weekend' : '') + '"><div class="xd">' + day + '</div><div class="xw">周' +
        SB.weekLabel(dow) + '</div></th>';
      shiftHtml += '<td class="' + (weekend ? 'weekend' : '') + ( /^休/.test(shift) ? ' rest-cell' : '') +
        '"><input class="xls-cell man-shift" data-day="' + day + '" list="manShiftList" value="' +
        esc(manNormShift(shift)) + '" placeholder="—"></td>';
      mealHtml += '<td class="' + (weekend ? 'weekend' : '') +
        '"><input class="xls-cell man-meal" data-day="' + day + '" list="manMealList" value="' +
        esc(meal === '无' ? '' : meal) + '" placeholder="—"></td>';
      noteHtml += '<td class="' + (weekend ? 'weekend' : '') +
        '"><div class="note-cell"><input class="xls-cell man-note" data-day="' + day + '" value="' +
        esc(note) + '" placeholder="—"><button type="button" class="note-expand" data-day="' + day +
        '" title="展开编辑备注"><svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M7.5 1.5H10.5V4.5M4.5 10.5H1.5V7.5M10.5 1.5L7 5M1.5 10.5L5 7" stroke="currentColor" fill="none" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div></td>';
    }
    headHtml += '</tr>';
    shiftHtml += '</tr>';
    mealHtml += '</tr>';
    noteHtml += '</tr>';
    head.innerHTML = headHtml;
    body.innerHTML = shiftHtml + mealHtml + noteHtml;
    body._manBound = false;
    manBindSheetEvents();
    manMarkRestCells();
    manMode = (modeOpt === 'view' || modeOpt === 'edit' || modeOpt === 'add') ? modeOpt : 'view';
    manOrigin = manMode === 'edit' ? { y: y, m: m, name: name } : null;
    if (manMode !== 'add') manLastView = { y: y, m: m, name: name };
    manSnap = manSnapshot();
    manPrev = { y: y, m: m, name: name };
    manRefreshState();
    if (manMode === 'view') {
      manSetMsg(manHasSaved(y, m, name) ? (y + '年' + m + '月 · ' + name + '（只读）') : '这个月还没有排班，点「添加排班」新增。', '');
    } else if (manMode === 'add') {
      manSetMsg('添加排班：选好年月和姓名，填写班次后点「保存排班」。', '');
    } else {
      manSetMsg('编辑中：可修改格子内容；修改姓名会更改这条排班的名字（已存在同名时会提示）。', '');
    }
    renderManSaved();
  }
  function buildScheduleLogEntry(y, m, name, oldList, newList) {
    const oldMap = {};
    (oldList || []).forEach((d) => { oldMap[d.date] = d; });
    const changes = [];
    (newList || []).forEach((d) => {
      const prev = oldMap[d.date] || {};
      const ps = prev.shift || '';
      const pm = prev.meal || '';
      const ns = d.shift || '';
      const nm = d.meal || '';
      if (ps !== ns && (ps || ns)) {
        changes.push(d.date + '日 班次 ' + (ps || '空') + '→' + (ns || '空'));
      } else if (pm !== nm && (pm || nm)) {
        changes.push(d.date + '日 就餐 ' + (pm || '空') + '→' + (nm || '空'));
      }
    });
    if (!changes.length) {
      const had = (oldList || []).length > 0;
      changes.push(had ? '保存排班（内容未变）' : '新建本月排班');
    }
    return {
      ts: SB.tsLabel(new Date()),
      person: name,
      monthLabel: y + '年' + m + '月',
      changes: changes.slice(0, 40)
    };
  }
  async function saveManSchedule() {
    if (manMode === 'view') { manSetMsg('当前是查看模式，请先点「添加排班」或在「已保存的排班」里点「编辑」。', 'err'); return; }
    const y = Number(($('manYear') && $('manYear').value) || 0);
    const m = Number(($('manMonth') && $('manMonth').value) || 0);
    const name = (($('manName') && $('manName').value) || '').trim();
    if (!y || !m) { manSetMsg('请选择年月。', 'err'); return; }
    if (!name) { manSetMsg('请填写姓名。', 'err'); return; }
    const key = SB.monthKey(y, m);
    if (manMode === 'add' && manHasSaved(y, m, name)) { manSetMsg(manDupText(y, m, name), 'err'); return; }
    const renamedFrom = (manMode === 'edit' && manOrigin && manOrigin.name !== name) ? manOrigin.name : '';
    if (renamedFrom && manHasSaved(manOrigin.y, manOrigin.m, name)) { manSetMsg(manDupText(manOrigin.y, manOrigin.m, name), 'err'); return; }
    const body = $('manBody');
    if (!body) return;
    const shiftInputs = body.querySelectorAll('input.man-shift');
    const mealInputs = body.querySelectorAll('input.man-meal');
    const noteInputs = body.querySelectorAll('input.man-note');
    const overNote = Array.prototype.find.call(noteInputs, (x) => x.value.trim().length > NOTE_MAX);
    if (overNote) { manSetMsg('第 ' + overNote.getAttribute('data-day') + ' 日的备注超过 ' + NOTE_MAX + ' 字，请缩短后再保存。', 'err'); return; }
    const list = [];
    const shiftsMap = (draft && draft.shifts) || (state && state.shifts) || {};
    shiftInputs.forEach((inp, i) => {
      const day = Number(inp.getAttribute('data-day')) || (i + 1);
      let shift = manNormShift((inp.value || '').trim()) || '休';
      let meal = (mealInputs[i] && mealInputs[i].value || '').trim() || '无';
      const restShift = SB.isRest({ shifts: shiftsMap }, shift);
      if (restShift || /^休|假/.test(shift)) {
        if (!restShift && shift.indexOf('假') < 0) shift = '休';
        meal = '无';
      }
      const row = { date: day, shift: shift, meal: meal };
      const note = (noteInputs[i] && noteInputs[i].value || '').trim();
      if (note) row.note = note;
      list.push(row);
    });
    const months = JSON.parse(JSON.stringify((state && state.months) || {}));
    let oldList = [];
    if (renamedFrom) {
      const oMo = months[SB.monthKey(manOrigin.y, manOrigin.m)];
      if (oMo && oMo.people) {
        oldList = (oMo.people[renamedFrom] || []).slice();
        delete oMo.people[renamedFrom];
        if (oMo.original) delete oMo.original[renamedFrom];
      }
    }
    if (!months[key]) months[key] = { people: {}, original: {} };
    if (!months[key].people) months[key].people = {};
    if (!renamedFrom) oldList = (months[key].people[name] || []).slice();
    months[key].people[name] = list;
    if (!months[key].original) months[key].original = {};
    months[key].original[name] = JSON.parse(JSON.stringify(list));

    const logEntry = buildScheduleLogEntry(y, m, name, oldList, list);
    if (renamedFrom) logEntry.changes = (['改名：' + renamedFrom + ' → ' + name].concat(logEntry.changes)).slice(0, 40);
    const nextLog = [logEntry].concat(Array.isArray(state.log) ? state.log : []).slice(0, 200);

    const src = (state && state.source) || {};
    state = await SB.Store.set({
      months: months,
      person: name,
      log: nextLog,
      source: {
        fileName: (src.fileName && src.fileName !== '手工排班') ? src.fileName : '班次配置',
        importedAt: SB.tsLabel(new Date())
      },
      month: '',        /* 新增/保存排班不固定展示月份，回到「跟随本月」 */
      monthStamp: '',
      enabled: true
    });
    draft = buildDraft(state);
    savedSignature = draftSignature(draft);
    renderConfig();
    initManSelectors();
    if ($('manName')) $('manName').value = name;
    if ($('manYear')) $('manYear').value = String(y);
    if ($('manMonth')) $('manMonth').value = String(m);
    renderManGrid();
    renderManSaved();
    try { renderCalendar(); updateTodayCard(); renderStats(); renderLog(); } catch (e) {}
    manFlashSaved();
    manSetMsg('已保存 ' + y + '年' + m + '月 · ' + name + ' 共 ' + list.length + ' 天（已同步到日历与「提醒设置」里的加班明细）。', 'ok');
    setMsg('班次配置已保存：' + y + '年' + m + '月 · ' + name, 'ok');
  }
  function manFillAllRest() {
    const body = $('manBody');
    if (!body) return;
    if (manMode === 'view') return;
    body.querySelectorAll('input.man-shift').forEach((inp) => { inp.value = '休'; });
    body.querySelectorAll('input.man-meal').forEach((inp) => { inp.value = ''; });
    manMarkRestCells();
    manRefreshState();
    manSetMsg('已全部填为「休」，确认后点「保存本月排班」。', '');
  }
  /* 已保存排班的班次明细摘要，如「早×9 · 日×6 · 晚1+1H×6 · 休×6」 */
  function manShiftSummary(days) {
    const map = {};
    const order = [];
    (days || []).forEach((d) => {
      const s = String((d && d.shift) || '').trim() || '—';
      if (!map[s]) { map[s] = 0; order.push(s); }
      map[s] += 1;
    });
    if (!order.length) return '';
    /* 休放最后，其余按出现顺序 */
    order.sort((a, b) => {
      if (a === '休' && b !== '休') return 1;
      if (b === '休' && a !== '休') return -1;
      return 0;
    });
    return order.map((k) => k + '×' + map[k]).join(' · ');
  }

  /* ---------- 已保存的排班（多月查看 / 编辑）---------- */
  function renderManSaved() {
    const box = $('manSavedPanel');
    const btn = $('manSavedBtn');
    const months = (state && state.months) || {};
    const keys = Object.keys(months).sort().reverse();
    const sel = manSel();
    const curKey = SB.monthKey(sel.y, sel.m);
    let total = 0;
    let html = '';
    keys.forEach((k) => {
      const people = (months[k] && months[k].people) || {};
      Object.keys(people).forEach((n) => {
        total++;
        const days = people[n] || [];
        const cur = (k === curKey && n === sel.name);
        const detail = manShiftSummary(days);
        html += '<div class="man-saved-row' + (cur ? ' cur' : '') + '"><span class="t">' + esc(SB.monthLabel(k)) + ' · ' + esc(n) + '</span>' +
          '<span class="sub">' + days.length + ' 天' + (cur ? ' · ' + (manMode === 'view' ? '查看中' : '编辑中') : '') + '</span>' +
          (detail ? '<span class="detail" >' + esc(detail) + '</span>' : '<span class="detail"></span>') +
          '<button class="btn btn-ghost btn-sm' + (cur && manMode === 'view' ? ' is-on' : '') + '" type="button" data-mode="view" data-key="' + esc(k) + '" data-name="' + esc(n) + '">查看</button>' +
          '<button class="btn btn-ghost btn-sm' + (cur && manMode === 'edit' ? ' is-on' : '') + '" type="button" data-mode="edit" data-key="' + esc(k) + '" data-name="' + esc(n) + '">编辑</button>' + '<button class="btn btn-ghost btn-sm" type="button" data-mode="del" data-key="' + esc(k) + '" data-name="' + esc(n) + '">删除</button></div>';
      });
    });
    if (btn) btn.textContent = '已保存的排班（' + total + '）';
    if (box) box.innerHTML = total ? html : '<div class="man-saved-empty">还没有保存过排班。</div>';
  }
  function manLoadMonth(year, month, name, mode) {
    const sel = manSel();
    const same = sel.y === year && sel.m === month && sel.name === (name || sel.name);
    if (!same && !manConfirmLeave()) return;
    if (same && mode === 'view' && manIsDirty() && !confirm('这个月的班次有未保存的修改，放弃这些修改并切到查看？')) return;
    const saved = manHasSaved(year, month, name);
    let target = mode || (saved ? 'view' : 'add');
    let dup = false;
    if (target === 'add' && saved) { target = 'view'; dup = true; }
    if (target === 'edit' && !saved) target = 'add';
    manEnsureYear(year);
    if ($('manYear')) $('manYear').value = String(year);
    if ($('manMonth')) $('manMonth').value = String(month);
    if ($('manName') && name) $('manName').value = name;
    renderManGrid(target);
    if (dup) manSetMsg(manDupText(year, month, name), 'err');
    const card = $('manSheetWrap') && $('manSheetWrap').closest('.card');
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  /* 删除整月某人的排班（已保存的排班列表里的「删除」） */
  async function manDeleteSchedule(y, m, name) {
    const key = SB.monthKey(y, m);
    const mo = state && state.months && state.months[key];
    if (!mo || !mo.people || !mo.people[name]) { manSetMsg('没有找到这条排班。', 'err'); return; }
    if (!confirm('确定删除「' + y + '年' + m + '月 · ' + name + '」的排班吗？删除后不可恢复（建议先导出备份）。')) return;
    const months = JSON.parse(JSON.stringify(state.months || {}));
    const oldCount = (months[key].people[name] || []).length;
    delete months[key].people[name];
    if (months[key].original) delete months[key].original[name];
    const entry = { ts: SB.tsLabel(new Date()), person: name, monthLabel: y + '年' + m + '月', changes: ['删除整月排班（' + oldCount + ' 天）'] };
    const nextLog = [entry].concat(Array.isArray(state.log) ? state.log : []).slice(0, 200);
    state = await SB.Store.set({ months: months, log: nextLog });
    draft = buildDraft(state);
    savedSignature = draftSignature(draft);
    renderConfig();
    manEnsureYear(y);
    if ($('manYear')) $('manYear').value = String(y);
    if ($('manMonth')) $('manMonth').value = String(m);
    if ($('manName')) $('manName').value = name;
    renderManGrid('view');
    try { renderCalendar(); updateTodayCard(); renderStats(); renderLog(); } catch (e) {}
    manSetMsg('已删除 ' + y + '年' + m + '月 · ' + name + ' 的排班。', 'ok');
  }
  /* 空状态里的「去班次配置」：进配置 → 排班配置，并把表格定位到当前展示的月份和人 */
  function goEditMonth() {
    let year = new Date().getFullYear();
    let month = new Date().getMonth() + 1;
    try {
      const mi = curMonth();
      if (mi && mi.year && mi.month) { year = mi.year; month = mi.month; }
    } catch (e) {}
    const name = curPerson() || (state && state.person) || '';
    showView('config');
    switchTab('shift');
    manLoadMonth(year, month, name);
  }

  function manSplitRow(raw) {
    const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r/g, '').trim();
    if (!text) return [];
    /* 多行时取内容最多的一行（Excel 有时带表头） */
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
    let line = lines[0] || '';
    lines.forEach((ln) => {
      const a = (ln.match(/\t/g) || []).length;
      const b = (line.match(/\t/g) || []).length;
      if (a > b) line = ln;
      else if (a === b && ln.length > line.length) line = ln;
    });
    if (!line) return [];
    let cells;
    if (line.indexOf('\t') >= 0) {
      cells = line.split('\t');
    } else if (line.indexOf(',') >= 0 && !/\d{1,2}:\d{2}\s*[-–—～~]\s*\d{1,2}:\d{2}/.test(line)) {
      cells = line.split(',');
    } else if (/\s{2,}/.test(line)) {
      cells = line.split(/\s{2,}/);
    } else {
      /* 单空格：按空白切开（「休 休 晚1+1H 早」） */
      cells = line.split(/\s+/);
    }
    return cells.map((c) => String(c || '').trim());
  }
  function manStripName(cells) {
    if (!cells.length) return cells;
    const first = cells[0];
    if (/^(姓名|名字|人员|员工)$/.test(first)) return cells.slice(1);
    if (/^[\u4e00-\u9fa5·]{2,8}$/.test(first) && !/^(早|日|晚|休|长)/.test(first) && !/\d/.test(first)) {
      const nameEl = $('manName');
      if (nameEl && !nameEl.value.trim()) nameEl.value = first;
      return cells.slice(1);
    }
    return cells;
  }

  function bind() {
    const btnCfg = $('btnConfig'); if (btnCfg) btnCfg.addEventListener('click', () => { lastTab = 'shift'; showView('config'); });
    const tp = $('btnTodoPage');
    if (tp) tp.addEventListener('click', () => showView('todo'));
    const monthSlideDistance = (distance) => Math.min(680, Math.max(132, distance * 104)) + 'px';
    const slideToMonth = (target, fromIndex, targetIndex, stamp) => {
      if (monthSlideBusy) return;
      monthSlideBusy = true;
      const token = ++monthTravelToken;
      const distance = Math.abs(targetIndex - fromIndex);
      const direction = targetIndex > fromIndex ? 1 : -1;
      const duration = 380;   /* 推入动画：固定时长，与 demo 一致 */
      const currentCalendar = $('calendarGrid');
      calendarOutgoingOnNextRender = currentCalendar ? currentCalendar.cloneNode(true) : null;
      if (calendarOutgoingOnNextRender) calendarOutgoingOnNextRender.removeAttribute('id');
      boardMonthKey = target;
      Promise.resolve().then(() => {
        if (token !== monthTravelToken) return;
        calendarSlideOnNextRender = direction > 0 ? 'month-slide-from-right' : 'month-slide-from-left';
        calendarSlideDurationOnNextRender = duration + 'ms';
        calendarSlideDistanceOnNextRender = '100%';   /* 新月份从整屏宽度外推入 */
        renderBoard();
        window.setTimeout(() => { if (token === monthTravelToken) monthSlideBusy = false; }, duration + 120);
      }).catch(() => { if (token === monthTravelToken) monthSlideBusy = false; });
    };
    const monthNav = (direction) => {
      if (monthSlideBusy) return;
      if ($('boardMonthPrev') && $('boardMonthPrev').disabled && direction < 0) return;
      if ($('boardMonthNext') && $('boardMonthNext').disabled && direction > 0) return;
      const months = SB.availableMonths(state);
      const index = months.indexOf(curMonthKey());
      const targetIndex = index + direction;
      const target = months[targetIndex];
      if (!target) return;
      const now = new Date();
      slideToMonth(target, index, targetIndex, SB.monthKey(now.getFullYear(), now.getMonth() + 1));
    };
    const monthPrev = $('boardMonthPrev');
    const monthNext = $('boardMonthNext');
    if (monthPrev) monthPrev.addEventListener('click', () => monthNav(-1));
    if (monthNext) monthNext.addEventListener('click', () => monthNav(1));
    const currentMonthBtn = $('boardCurrentMonth');
    if (currentMonthBtn) currentMonthBtn.addEventListener('click', () => {
      if (monthSlideBusy) return;
      const months = SB.availableMonths(state);
      const now = new Date();
      const target = SB.monthKey(now.getFullYear(), now.getMonth() + 1);
      const fromIndex = months.indexOf(curMonthKey());
      const targetIndex = months.indexOf(target);
      if (targetIndex < 0 || targetIndex === fromIndex) return;
      const stamp = SB.monthKey(now.getFullYear(), now.getMonth() + 1);
      slideToMonth(target, fromIndex, targetIndex, stamp);
    });

    /* 三个通道切换 */
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), (t) => {
      t.addEventListener('click', () => switchTab(t.dataset.tab));
    });
    window.addEventListener('resize', () => moveCfgNavIndicator(false));

    /* Jelly Toggle：点击时给 track 加短暂 jellying，实现拉长→回弹 */
    document.addEventListener('change', (e) => {
      const inp = e.target;
      if (!inp || inp.type !== 'checkbox' || !inp.closest) return;
      const sw = inp.closest('.switch');
      if (!sw) return;
      const track = sw.querySelector('.track');
      if (!track) return;
      track.classList.add('jellying');
      setTimeout(() => { try { track.classList.remove('jellying'); } catch (err) {} }, 280);
    }, true);

    /* ---- 待办页（电脑版桌面布局） ---- */
    const todoSegBox = $('todoSeg');
    if (todoSegBox) todoSegBox.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-seg]');
      if (!b) return;
      todoSeg = b.dataset.seg;
      renderTodoPage();
    });
    /* 返回键：看板弹窗里 → 回到看板；独立打开的待办页（没有看板可回）→ 进「班次看板配置」 */
    const todoBack = $('btnTodoBack');
    const todoBackLabel = $('todoBackLabel');
    if (todoBack) {
      const backTargetLabel = isPanel ? '班次看板' : '配置';
      if (todoBackLabel) todoBackLabel.textContent = backTargetLabel;
      todoBack.addEventListener('click', () => {
        if (isPanel) { showView('board'); return; }
        showView('config');
      });
    }
    const btnAdd = $('btnAddTodo');
    if (btnAdd) btnAdd.addEventListener('click', () => openTodoEditor(null));
    const btnExp = $('btnTodoExport');
    if (btnExp) btnExp.addEventListener('click', openBatchImport);
    let searchTimer = null;
    ['todoSearch', 'cfgTodoSearch'].forEach((sid) => {
      const searchEl = $(sid);
      if (!searchEl) return;
      searchEl.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          todoSearchQ = searchEl.value || '';
          renderTodoPage();
        }, 120);
      });
    });

    /* 待办图片：选图 / 删除 / 粘贴 / 放大 */
    $('todoEditImgs').addEventListener('click', (e) => {
      const t = e.target;
      if (!t || !t.closest) return;
      const del = t.closest('button[data-del]');
      if (del) { todoEditImages.splice(Number(del.getAttribute('data-del')), 1); renderTodoEditImgs(); return; }
      if (t.closest('button[data-add]')) { $('todoEditFile').value = ''; $('todoEditFile').click(); return; }
      const im = t.closest('.timg-tile img');
      if (im) openLightbox(im.src);
    });
    $('todoEditFile').addEventListener('change', (e) => addTodoImages(e.target.files));
    $('todoMask').addEventListener('paste', (e) => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      const files = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].kind === 'file' && /^image\//.test(items[i].type)) files.push(items[i].getAsFile());
      }
      if (files.length) { e.preventDefault(); addTodoImages(files); }
    });
    $('imgLightbox').addEventListener('click', () => $('imgLightbox').classList.remove('open'));
    $('sheetTodos').addEventListener('click', async (e) => {
      const im = e.target && e.target.closest ? e.target.closest('.tit-imgs img') : null;
      if (im) { openLightbox(im.src); return; }
      const btn = e.target && e.target.closest ? e.target.closest('button[data-act]') : null;
      if (!btn) return;
      const id = btn.dataset.id;
      const act = btn.dataset.act;
      if (act === 'edit') { openTodoEditor(id); return; }
      if (!draft) draft = buildDraft(state);
      const item = draft.todos.find((t) => t.id === id);
      if (!item) return;
      if (act === 'done') { item.done = true; item.doneAt = Date.now(); item.doing = false; }
      else if (act === 'undo') { item.done = false; item.doneAt = 0; }
      else if (act === 'arch') { item.archived = true; }
      await persistTodos();
      if (sheetDate) openSheet(sheetDate);
    });
    const todoListClick = (e) => {
      const im = e.target && e.target.closest ? e.target.closest('.td-imgs img, .ti__img') : null;
      if (im) { openLightbox(im.src); return; }
      const bulkBtn = e.target.closest ? e.target.closest('button[data-bulk="clear-archived"]') : null;
      if (bulkBtn) {
        if (!draft) return;
        const n = (draft.todos || []).filter((t) => t && t.archived).length;
        if (!n) return;
        if (!confirm('确认清空全部 ' + n + ' 条已作废待办？清空后不可恢复。')) return;
        draft.todos = draft.todos.filter((t) => !(t && t.archived));
        renderTodoPage();
        persistTodos();
        qtToast('已清空 ' + n + ' 条已作废待办');
        return;
      }
      const btn = e.target.closest('button[data-act]');
      if (!btn || !draft) return;
      const id = btn.dataset.id;
      const item = draft.todos.find((t) => t.id === id);
      if (!item) return;
      const act = btn.dataset.act;
      if (act === 'edit') { openTodoEditor(id); return; }
      if (act === 'done') {
        item.done = true; item.doneAt = Date.now(); item.doing = false;
      } else if (act === 'undo') {
        item.done = false; item.doneAt = 0;
      } else if (act === 'arch') {
        item.archived = true;
      } else if (act === 'restore') {
        item.archived = false;
      } else if (act === 'del') {
        if (!confirm('确认彻底删除这条待办？')) return;
        draft.todos = draft.todos.filter((t) => t.id !== id);
      }
      renderTodoPage();
      persistTodos();
    };
    $('todoManage').addEventListener('click', todoListClick);

    /* v2.0.23：配置页「待办」表格 */
    const ctd = $('cfgTodoTable');
    if (ctd) ctd.addEventListener('click', todoListClick);
    const ctdSeg = $('cfgTodoSeg');
    if (ctdSeg) ctdSeg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-seg]');
      if (!b) return;
      todoSeg = b.dataset.seg;
      renderTodoPage();
    });
    const ctdAdd = $('cfgTodoAdd');
    if (ctdAdd) ctdAdd.addEventListener('click', () => openTodoEditor(null));
    const ctdExp = $('cfgTodoExport');
    if (ctdExp) ctdExp.addEventListener('click', openBatchImport);

    /* 重复规则联动 */
    $('todoEditRepeat').addEventListener('change', () => {
      /* 选「每月」时用当前日期兜底 */
      if ($('todoEditRepeat').value === 'monthly') {
        const dv = $('todoEditDate').value;
        if (dv) $('todoEditMonthday').value = String(Number(dv.slice(8, 10)) || 1);
      }
      syncRepeatUI();
    });
    $('todoEditWeekday').addEventListener('change', syncRepeatUI);
    $('todoEditMonthday').addEventListener('change', syncRepeatUI);
    $('todoEditDate').addEventListener('change', () => {
      if ($('todoEditRepeat').value === 'weekly') {
        const dv = $('todoEditDate').value;
        if (dv) { const d = SB.parseYmd(dv); if (d) { $('todoEditWeekday').value = String(d.getDay()); syncRepeatUI(); } }
      }
    });

    /* 待办编辑弹窗 */
    $('todoEditCancel').addEventListener('click', closeTodoEditor);
    $('todoEditSave').addEventListener('click', saveTodoEditor);
    $('todoEditDelete').addEventListener('click', () => {
      if (!draft || !todoEditId) return;
      if (!confirm('确认彻底删除这条待办？')) return;
      draft.todos = draft.todos.filter((t) => t.id !== todoEditId);
      closeTodoEditor();
      renderTodoPage();
      persistTodos();
    });
    $('todoMask').addEventListener('click', (e) => { if (e.target === $('todoMask')) closeTodoEditor(); });

    /* 颜色：点圆点打开色板；点外部关闭 */
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.cbtn[data-k]');
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        const item = btn.closest('.color-item');
        const key = btn.getAttribute('data-k');
        const exist = item && item.querySelector('.cpop');
        closeColorPop();
        if (!exist && item && key) openColorPop(item, key);
        return;
      }
      if (!e.target.closest('.cpop')) closeColorPop();
    });

    /* 预设主题 */
    $('presetRow').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-preset]');
      if (!btn || !draft) return;
      const p = SB.THEME_PRESETS[Number(btn.dataset.preset)];
      draft.theme = Object.assign({}, SB.DEFAULT_THEME, p.colors);
      previewDayTheme = true;
      draft.activeThemeName = p.name;
      applyEffectiveTheme();
      renderColors();
      renderPresets();
      renderMyThemes();
      touchDraft();
      setMsg('已套用「' + p.name + '」，点保存生效。', 'ok');
    });

    /* 自定义主题：保存 / 套用 / 重命名 / 删除 */
    /* 自定义主题「调色步骤」：折叠展开（默认收起，不占版面） */
    const guideBtn = $('cfgThemeGuideBtn');
    const guideBody = $('cfgThemeGuide');
    if (guideBtn && guideBody) {
      const sync = (open) => {
        guideBtn.classList.toggle('on', open);
        guideBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        guideBtn.querySelector('.gt-text').textContent = open ? '收起步骤' : '调色步骤';
        guideBody.classList.toggle('open', open);
        themeGuideOpen = open;
      };
      sync(!!themeGuideOpen);
      guideBtn.addEventListener('click', () => sync(!guideBody.classList.contains('open')));
    }

    $('cfgSaveMyTheme').addEventListener('click', () => {
      if (!draft) return;
      const name = ($('myThemeName').value || '').trim().slice(0, 30);
      if (!name) { setMsg('请先给自定义主题起个名字。', 'err'); $('myThemeName').focus(); return; }
      const list = draft.customThemes || (draft.customThemes = []);
      const idx = list.findIndex((t) => t.name === name);
      if (idx >= 0) {
        if (!confirm('已存在同名主题「' + name + '」，用当前配色覆盖它？')) return;
        list[idx].colors = Object.assign({}, draft.theme);
      } else {
        if (list.length >= 30) { setMsg('自定义主题最多 30 套，先删掉不用的。', 'err'); return; }
        list.push({ id: SB.themeId(), name: name, colors: Object.assign({}, draft.theme) });
      }
      draft.activeThemeName = name;
      renderMyThemes();
      renderPresets();
      touchDraft();
      setMsg('已保存自定义主题「' + name + '」，点「保存配置」后长期生效。', 'ok');
    });

    $('cfgRenameMyTheme').addEventListener('click', () => {
      if (!draft) return;
      const list = draft.customThemes || [];
      if (!list.length) { setMsg('还没有自定义主题可重命名。', 'err'); return; }
      const cur = list.find((t) => t.name === draft.activeThemeName) || list[0];
      const name = ($('myThemeName').value || '').trim().slice(0, 30);
      if (!name) { setMsg('在输入框里写新名字，再点「重命名」。', 'err'); $('myThemeName').focus(); return; }
      if (name === cur.name) { setMsg('名字没变。', 'err'); return; }
      if (list.some((t) => t.name === name)) { setMsg('已有同名主题，换个名字。', 'err'); return; }
      const oldName = cur.name;
      cur.name = name;
      if (draft.activeThemeName === oldName) draft.activeThemeName = name;
      if (!draft.activeThemeName) draft.activeThemeName = name;
      renderMyThemes();
      renderPresets();
      touchDraft();
      setMsg('已重命名为「' + name + '」，点「保存配置」生效。', 'ok');
    });

    $('myThemeRow').addEventListener('click', (e) => {
      if (!draft) return;
      const wrap = e.target.closest('.my-theme');
      if (!wrap) return;
      const id = wrap.dataset.id;
      const item = (draft.customThemes || []).find((t) => t.id === id);
      if (!item) return;
      const act = e.target.closest('button[data-act]');
      if (act && act.dataset.act === 'del') {
        if (!confirm('确认删除自定义主题「' + item.name + '」？')) return;
        draft.customThemes = draft.customThemes.filter((t) => t.id !== id);
        if (draft.activeThemeName === item.name) draft.activeThemeName = '';
        renderMyThemes();
        renderPresets();
        touchDraft();
        setMsg('已删除「' + item.name + '」，点「保存配置」生效。', 'ok');
        return;
      }
      /* 套用 */
      draft.theme = SB.validateTheme(item.colors);
      previewDayTheme = true;
      draft.activeThemeName = item.name;
      applyEffectiveTheme();
      renderColors();
      renderPresets();
      renderMyThemes();
      touchDraft();
      setMsg('已套用自定义主题「' + item.name + '」，点保存生效。', 'ok');
    });

    $('cfgResetTheme').addEventListener('click', () => {
      if (!draft) return;
      if (!confirm('确认恢复默认配色？点「保存配置」后生效。')) return;
      draft.theme = Object.assign({}, SB.DEFAULT_THEME);
      previewDayTheme = true;
      draft.activeThemeName = SB.THEME_PRESETS[0] ? SB.THEME_PRESETS[0].name : '';
      applyEffectiveTheme();
      renderColors();
      renderPresets();
      renderMyThemes();
      touchDraft();
      setMsg('已恢复默认配色，点保存生效。', 'ok');
    });

    /* ---- 加班登记提醒 ---- */
    $('cfgOtNotify').addEventListener('change', (e) => {
      draft.otNotify = e.target.checked;
      $('cfgOtNotifyText').textContent = draft.otNotify ? '已开启' : '已关闭';
      renderOtConfig();
      touchDraft();
    });
    $('cfgOtNextDayAt').addEventListener('change', (e) => {
      draft.otNextDayAt = SB.hmText(e.target.value) || '09:00';
      renderOtConfig();
      touchDraft();
    });
    $('cfgOtHours').addEventListener('change', (e) => {
      draft.otHours = Number(e.target.value) || 1;
      renderOtConfig();
      touchDraft();
    });
    $('cfgOtLookback').addEventListener('change', (e) => {
      const lbv = Number(e.target.value);
      draft.otLookback = [0, 7, 14, 30].indexOf(lbv) >= 0 ? lbv : 30;
      touchDraft();
    });
    ['cfgTplOtTitle', 'cfgTplOtSub', 'cfgTplOtGo'].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('input', (e) => {
        const key = id === 'cfgTplOtTitle' ? 'tplOtTitle' : id === 'cfgTplOtSub' ? 'tplOtSub' : 'tplOtGo';
        draft[key] = e.target.value;
        renderOtConfig();
        touchDraft();
      });
    });
    $('cfgResetTplOt').addEventListener('click', () => {
      const t = SB.DEFAULT_TEMPLATES;
      draft.tplOtTitle = t.otTitle;
      draft.tplOtSub = t.otSub;
      draft.tplOtGo = t.otGo;
      renderOtConfig();
      touchDraft();
      setMsg('加班提醒文案已恢复默认，点「保存配置」生效。', 'ok');
    });
    $('cfgOtTest').addEventListener('click', () => {
      const today = new Date();
      const recs = otDerived();
      const sample = recs.length
        ? { date: recs[0].date, start: recs[0].start, end: recs[0].end }
        : { date: SB.ymdOf(today), start: '17:00', end: '18:00' };
      const vars = {
        dateLabel: SB.dateLabelCn(sample.date),
        startText: SB.otStartText(sample),
        endText: SB.otEndText(sample),
        date: sample.date
      };
      if (isPanel) {
        try {
          window.parent.postMessage({
            type: 'shift-board-pill-preview-ot',
            title: SB.fillTemplateHtml(draft.tplOtTitle, vars, SB.HIGHLIGHT_KEYS.otTitle),
            text: SB.fillTemplateHtml(draft.tplOtSub, vars, SB.HIGHLIGHT_KEYS.otSub),
            knowLabel: draft.tplKnow
            /* 网页版不跳转到业务系统 */
          }, '*');
        } catch (e) {}
        setMsg('已在真实顶栏弹出加班提醒示例（8 秒后收起）。', 'ok');
        return;
      }
      showRemind({
        kind: 'ot',
        day: today.getDate(),
        title: SB.fillTemplateHtml(draft.tplOtTitle, vars, SB.HIGHLIGHT_KEYS.otTitle),
        sub: SB.fillTemplateHtml(draft.tplOtSub, vars, SB.HIGHLIGHT_KEYS.otSub),
        icon: ICON_OT,
        color: '#5b6b2f',
        items: [],
        viewLabel: draft.tplOtGo,
        knowLabel: draft.tplKnow
      });
    });

    /* 加班记录：跳转 / 编辑 / 忽略（记录由排班表自动识别，不手工新增） */
    $('otManage').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn || !draft) return;
      const date = btn.closest('[data-date]').dataset.date;
      const act = btn.dataset.act;
      /* v3.0.6：√ 可再次点击取消登记（按当前状态取反） */
      if (act === 'yes') { setOtRegistered(date, !(state && state.otRegistered && state.otRegistered[date])); return; }
      if (act === 'no') { setOtRegistered(date, false); return; }
      if (act === 'edit') { openOtEditor(date); return; }
      if (act === 'del') { ignoreOt(date); return; }
    });
    bindOverview();
    ['otYear', 'otMonth'].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('change', () => renderOtList());
    });
    $('otEditCancel').addEventListener('click', closeOtEditor);
    $('otEditSave').addEventListener('click', saveOtEditor);
    $('otEditDelete').addEventListener('click', () => {
      const d = otEditDate;
      closeOtEditor();
      ignoreOt(d);
    });
    $('otMask').addEventListener('click', (e) => { if (e.target === $('otMask')) closeOtEditor(); });
    ['otEditStart', 'otEditEnd'].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('change', syncOtHint);
    });

    /* 提醒位置滑块 */
    $('cfgPillAlign').addEventListener('input', (e) => setPillPos(Number(e.target.value), draft ? draft.pillTop : 50));
    $('cfgPillTop').addEventListener('input', (e) => setPillPos(draft ? draft.pillAlign : 50, Number(e.target.value)));
    const pvBtn = $('cfgPillPreview');
    if (pvBtn) pvBtn.addEventListener('click', previewPillOnRealBar);
    $('cfgPillCenter').addEventListener('click', () => setPillPos(50, 50));
    $('cfgPillRight').addEventListener('click', () => setPillPos(78, 50));
    $('cfgPillLeft').addEventListener('click', () => setPillPos(22, 50));

    /* 就餐提醒 */
    $('cfgMealNotify').addEventListener('change', (e) => {
      draft.mealNotify = e.target.checked;
      $('cfgMealNotifyText').textContent = draft.mealNotify ? '已开启' : '已关闭';
      touchDraft();
    });
    $('cfgMealAdvance').addEventListener('change', (e) => {
      draft.mealAdvance = Number(e.target.value) || 10;
      renderMealHint();
      touchDraft();
    });
    $('cfgTestMeal').addEventListener('click', () => remindMeal());

    /* 每日待办提醒 */
    $('cfgDailyTodoOn').addEventListener('change', (e) => {
      draft.dailyTodoOn = e.target.checked;
      renderRemindTpl();
      touchDraft();
    });
    $('cfgDailyTodoMode').addEventListener('change', (e) => {
      draft.dailyTodoMode = e.target.value === 'first' ? 'first' : 'time';
      renderRemindTpl();
      touchDraft();
    });
    $('cfgDailyTodoAt').addEventListener('change', (e) => {
      draft.dailyTodoAt = SB.hmText(e.target.value) || '09:00';
      renderRemindTpl();
      touchDraft();
    });

    /* 提醒文案模板：输入即改草稿 + 刷新示例 */
    const TPL_FIELDS = {
      cfgTplTodoDueTitle: 'tplTodoDueTitle', cfgTplTodoDueSub: 'tplTodoDueSub',
      cfgTplTodoDailyTitle: 'tplTodoDailyTitle', cfgTplTodoDailySub: 'tplTodoDailySub',
      cfgTplTodoGo: 'tplTodoGo', cfgTplKnow: 'tplKnow',
      cfgTplMealTitle: 'tplMealTitle', cfgTplMealSub: 'tplMealSub',
      cfgTplMealGo: 'tplMealGo'
    };
    Object.keys(TPL_FIELDS).forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('input', (e) => {
        draft[TPL_FIELDS[id]] = e.target.value;
        renderRemindTpl();
        touchDraft();
      });
    });
    const cfgTestTodoTpl = $('cfgTestTodoTpl');
    if (cfgTestTodoTpl) {
      cfgTestTodoTpl.addEventListener('click', () => {
        if (!draft) draft = buildDraft(state);
        const today = new Date();
        const todayKey = SB.monthKey(today.getFullYear(), today.getMonth() + 1) + '-' + SB.pad(today.getDate());
        const all = (draft.todos || []).filter((t) => t && !t.done && t.date === todayKey);
        const first = all.slice().sort((a, b) => String(a.time || '99').localeCompare(String(b.time || '99')))[0];
        const vars = {
          count: all.length || 2,
          countCn: SB.cnNum(all.length || 2),
          time: (first && first.time) ? SB.hmText(first.time) : '18:00',
          remain: '还剩 1 小时 20 分钟',
          after: '5分钟后',
          first: (first && first.title) ? first.title : '提交周报',
          date: todayKey
        };
        showRemind({
          kind: 'todo',
          day: today.getDate(),
          title: SB.fillTemplate(draft.tplTodoDueTitle, vars) || '待办提醒',
          sub: SB.fillTemplate(draft.tplTodoDueSub, vars) || '',
          icon: ICON_TODO,
          color: themeColor('todoOverdue'),
          items: all.length ? all.slice(0, 3).map((t) => t.title + (t.time ? '（' + t.time + '）' : '')) : ['提交周报（18:00）'],
          viewLabel: (draft.tplTodoGo || '').trim() || '查看',
          knowLabel: (draft.tplKnow || '').trim() || '知道了'
        });
      });
    }
    $('cfgResetTplTodo').addEventListener('click', () => {
      const t = SB.DEFAULT_TEMPLATES;
      draft.tplTodoDueTitle = t.todoDueTitle;
      draft.tplTodoDueSub = t.todoDueSub;
      draft.tplTodoDailyTitle = t.todoDailyTitle;
      draft.tplTodoDailySub = t.todoDailySub;
      draft.tplTodoGo = t.todoGo;
      draft.tplKnow = t.know;
      renderRemindTpl();
      touchDraft();
      setMsg('待办提醒文案已恢复默认，点「保存配置」生效。', 'ok');
    });
    $('cfgResetTplMeal').addEventListener('click', () => {
      const t = SB.DEFAULT_TEMPLATES;
      draft.tplMealTitle = t.mealTitle;
      draft.tplMealSub = t.mealSub;
      draft.tplMealGo = t.mealGo;
      renderRemindTpl();
      touchDraft();
      setMsg('就餐提醒文案已恢复默认，点「保存配置」生效。', 'ok');
    });

    /* 待办提醒预览（测试通知按钮在「提醒位置」下面） */
    $('cfgTestTodoRemind').addEventListener('click', () => {
      if (!draft) { remindTodo(); return; }
      const mi = curMonth();
      const list = (draft.todos || []).filter((t) => {
        const key = SB.monthKey(mi.year, mi.month) + '-' + SB.pad(new Date().getDate());
        return t.date === key && !t.done && !t.archived && !t.doing;
      });
      if (!list.length) { setMsg('今天还没有待办，先在下面加一条再预览。', 'err'); return; }
      const dow = SB.weekLabel(new Date().getDay());
      showRemind({
        kind: 'todo',
        day: new Date().getDate(),
        title: list.length > 1 ? '您今天有 ' + list.length + ' 条待办' : '您今天有一条待办',
        sub: mi.month + '月' + new Date().getDate() + '日 周' + dow,
        icon: ICON_TODO,
        color: (draft && draft.theme && draft.theme.todoOverdue) || themeColor('todoOverdue'),
        items: list.map((t) => t.title + (t.time ? '（' + t.time + '）' : '')),
        viewLabel: '查看'
      });
    });
    $('cfgNotifyTest').addEventListener('click', testNotify);
    window.addEventListener('resize', fitPosBar);

    /* 当日详情面板 */
    $('sheetClose').addEventListener('click', closeSheet);
    $('sheetMask').addEventListener('click', (e) => { if (e.target === $('sheetMask')) closeSheet(); });
    const sheetAdd = $('sheetAddTodo');
    if (sheetAdd) sheetAdd.addEventListener('click', () => {
      closeSheet();
      if (!draft) draft = buildDraft(state);
      showView('todo');
      openTodoEditor(null, sheetDate);
    });
    $('sheetToConfig').addEventListener('click', () => { closeSheet(); showView('todo'); });

    /* 提醒弹窗：关闭 / 查看 */
    $('remindKnow').addEventListener('click', closeRemind);
    $('remindView').addEventListener('click', () => {
      closeRemind();
      remindOpenUrl = '';
      /* 待办类提醒 → 待办页；其它仍打开当天详情 */
      const kind = ($('remindMask') && $('remindMask').dataset.kind) || '';
      if (kind === 'todo' || kind === 'daily') {
        showView('todo');
        return;
      }
      const day = remindDate || new Date().getDate();
      openSheet(day);
    });

    $('btnBackBoard').addEventListener('click', () => {
      if (draft && draftSignature(draft) !== savedSignature) {
        if (!confirm('有未保存的配置修改，确认放弃并返回看板？')) return;
      }
      showView('board');
    });

    $('btnImportEmpty').addEventListener('click', goEditMonth);



    /* --- 草稿字段：只改本地，不落库 --- */
    $('cfgEnabled').addEventListener('change', (e) => {
      draft.enabled = e.target.checked;
      $('cfgEnabledText').textContent = draft.enabled ? '已开启' : '已关闭';
      touchDraft();
    });

    $('cfgShowCountdown').addEventListener('change', (e) => {
      draft.showCountdown = e.target.checked;
      touchDraft();
    });

    $('cfgShowNextRest').addEventListener('change', (e) => {
      draft.showNextRest = e.target.checked;
      touchDraft();
    });

    $('cfgEntryBadge').addEventListener('change', (e) => {
      draft.entryBadge = e.target.checked;
      $('cfgEntryBadgeText').textContent = draft.entryBadge ? '已开启' : '已关闭';
      touchDraft();
    });
    $('cfgTodoNotify').addEventListener('change', (e) => {
      draft.todoNotify = e.target.checked;
      $('cfgTodoNotifyText').textContent = draft.todoNotify ? '已开启' : '已关闭';
      touchDraft();
    });
    $('cfgTodoAdvance').addEventListener('change', (e) => {
      draft.todoAdvance = Number(e.target.value) || 0;
      renderRemindTpl();
      touchDraft();
    });

    $('cfgPerson').addEventListener('change', (e) => {
      draft.person = e.target.value;
      touchDraft();
    });

    $('cfgShiftBody').addEventListener('input', () => { syncShiftsFromTable(); });
    $('cfgShiftBody').addEventListener('change', () => {
      const bad = syncShiftsFromTable();
      if (bad) setMsg(bad, 'err');
      else setMsg('已修改，点右下角「保存配置」生效。');
    });

    $('cfgShiftBody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-del]');
      if (!btn) return;
      const name = btn.closest('tr').dataset.origin;
      if (!confirm('确认从草稿中移除班次「' + name + '」？保存后生效。')) return;
      const next = JSON.parse(JSON.stringify(draft.shifts));
      delete next[name];
      if (!Object.keys(next).length) { setMsg('至少保留一个班次。', 'err'); return; }
      draft.shifts = next;
      renderShiftTable();
      touchDraft();
      setMsg('已从草稿移除班次「' + name + '」，点「保存配置」生效。');
    });

    $('cfgAddShift').addEventListener('click', () => {
      const name = ($('cfgNewShift').value || '').trim().replace(/h/g, 'H');
      if (!name) { setMsg('请输入班次名称。', 'err'); return; }
      if (draft.shifts[name]) { setMsg('班次「' + name + '」已存在。', 'err'); return; }
      syncShiftsFromTable();
      draft.shifts[name] = { start: '09:00', end: '18:00', ot: false };
      $('cfgNewShift').value = '';
      renderShiftTable();
      touchDraft();
      setMsg('已新增班次「' + name + '」到草稿，请填写时间后保存。');
    });

    $('cfgResetShifts').addEventListener('click', () => {
      if (!confirm('确认把班次时间恢复为默认值？点「保存配置」后生效。')) return;
      draft.shifts = JSON.parse(JSON.stringify(SB.DEFAULT_SHIFTS));
      renderShiftTable();
      touchDraft();
      setMsg('已恢复默认班次到草稿，点「保存配置」生效。');
    });

    $('cfgMeals').addEventListener('input', (e) => {
      const list = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
      draft.mealOptions = list.length ? list : SB.DEFAULT_MEALS.slice();
      touchDraft();
    });

    $('cfgSave').addEventListener('click', saveConfig);

    /* --- 即时操作：清空 / 重置 --- */

    /* 班次配置 */
    initManSelectors();
    renderManGrid();
    const manYear = $('manYear');
    const manMonth = $('manMonth');
    const manName = $('manName');
    if (manYear) manYear.addEventListener('change', manSelectorChanged);
    if (manMonth) manMonth.addEventListener('change', manSelectorChanged);
    if (manName) {
      manName.addEventListener('change', manSelectorChanged);
    }
    const manAddBtn = $('manAddBtn');
    if (manAddBtn) manAddBtn.addEventListener('click', manAddNew);
    const manCancelBtn = $('manCancelBtn');
    if (manCancelBtn) manCancelBtn.addEventListener('click', manCancelEdit);
    const manSave = $('manSave');
    if (manSave) manSave.addEventListener('click', () => { saveManSchedule(); });
    $('noteArea').addEventListener('input', noteCountRefresh);
    $('noteOk').addEventListener('click', confirmNoteEditor);
    $('noteCancelBtn').addEventListener('click', closeNoteEditor);
    $('noteMask').addEventListener('click', (e) => { if (e.target === $('noteMask')) closeNoteEditor(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('noteMask').classList.contains('open')) closeNoteEditor(); });
    const manSavedBtn = $('manSavedBtn');
    if (manSavedBtn) manSavedBtn.addEventListener('click', () => {
      const panel = $('manSavedPanel');
      const logPanel = $('manLogPanel');
      const on = panel && panel.classList.toggle('open');
      setToggleBtn(manSavedBtn, on);
      /* 互斥：打开已保存的排班时关掉操作日志 */
      if (on && logPanel) {
        logPanel.classList.remove('open');
        setToggleBtn($('manLogBtn'), false);
      }
    });
    const manSavedPanel = $('manSavedPanel');
    if (manSavedPanel) manSavedPanel.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-key]') : null;
      if (!b) return;
      const mi = SB.parseMonthKey(b.getAttribute('data-key'));
      if (!mi) return;
      const pname = b.getAttribute('data-name');
      if (b.getAttribute('data-mode') === 'del') manDeleteSchedule(mi.year, mi.month, pname);
      else manLoadMonth(mi.year, mi.month, pname, b.getAttribute('data-mode'));
    });
    const manLogBtn = $('manLogBtn');
    if (manLogBtn) manLogBtn.addEventListener('click', () => {
      const panel = $('manLogPanel');
      const savedPanel = $('manSavedPanel');
      const on = panel && panel.classList.toggle('open');
      setToggleBtn(manLogBtn, on);
      /* 互斥：打开操作日志时关掉已保存的排班 */
      if (on && savedPanel) {
        savedPanel.classList.remove('open');
        setToggleBtn($('manSavedBtn'), false);
      }
    });
    const manPasteShiftBtn = $('manPasteShiftBtn');
    if (manPasteShiftBtn) manPasteShiftBtn.addEventListener('click', () => { manClearRow('shift'); });
    const manPasteMealBtn = $('manPasteMealBtn');
    if (manPasteMealBtn) manPasteMealBtn.addEventListener('click', () => { manClearRow('meal'); });

    $('cfgClearSchedule').addEventListener('click', async () => {
      if (!confirm('确认清空已保存的全部排班数据（含所有月份）？')) return;
      state = await SB.Store.set({ months: {}, month: '', monthStamp: '', person: '', source: null, log: [] });
      draft = buildDraft(state);
      renderConfig();
      setMsg('已清空排班数据。', 'ok');
    });

    $('cfgOpenLog').addEventListener('click', () => {
      setToggleBtn($('cfgOpenLog'), $('cfgLogPanel').classList.toggle('open'));
    });

    $('cfgClearLog').addEventListener('click', async () => {
      if (!confirm('确认清空操作日志？')) return;
      state = await SB.Store.set({ log: [] });
      renderConfig();
      setMsg('日志已清空。', 'ok');
    });


    /* ---------- 备份迁移报告 ---------- */
    const BACKUP_FIELD_LABELS = {
      darkMode: '深色模式',
      darkFrom: '深色开始时间',
      darkTo: '深色结束时间',
      darkThemeKey: '深色皮肤',
      enabled: '插件开关',
      person: '当前使用人',
      month: '固定展示月份',
      monthStamp: '月份锁定标记',
      showCountdown: '下班倒计时显示',
      showNextRest: '距下次休息显示',
      todos: '待办列表',
      todoNotify: '待办到点提醒',
      entryBadge: '看板按钮角标',
      todoAdvance: '待办提前提醒',
      dailyTodoOn: '每日待办汇总',
      dailyTodoMode: '每日汇总方式',
      dailyTodoAt: '每日汇总时点',
      dailyTodoDone: '每日汇总已提醒记录',
      mealNotify: '就餐提醒',
      mealAdvance: '就餐提前分钟',
      otNotify: '加班登记提醒',
      otNextDayAt: '加班提醒时点',
      otHours: '加班时长设定',
      otLookback: '加班未登记回溯天数',
      otRegistered: '已登记加班日',
      otNotifiedDay: '加班通知最近发出日',
      otKeyword: '加班登记关键字',
      otBase: '加班登记后台地址',
      otList: '手工加班记录',
      otOverrides: '加班时间覆盖',
      otIgnored: '已忽略加班日',
      otDone: '加班提醒已发记录',
      tplTodoDueTitle: '待办提醒标题模板',
      tplTodoDueSub: '待办提醒副文案',
      tplTodoDailyTitle: '每日待办标题模板',
      tplTodoDailySub: '每日待办副文案',
      tplMealTitle: '就餐提醒标题模板',
      tplMealSub: '就餐提醒副文案',
      tplOtTitle: '加班提醒标题模板',
      tplOtSub: '加班提醒副文案',
      tplOtGo: '加班「去查看」文案',
      tplTodoGo: '待办「去查看」文案',
      tplMealGo: '就餐按钮文案',
      tplKnow: '「知道了」文案',
      theme: '深色模式',
      customThemes: '自定义主题',
      activeThemeName: '当前主题名',
      pillAlign: '提醒水平位置',
      pillTop: '提醒垂直位置',
      fired: '已提醒记录',
      pillDismissed: '已关闭胶囊记录',
      mealOptions: '就餐时段配置',
      shifts: '班次时间配置',
      months: '排班数据',
      source: '数据来源信息',
      log: '操作日志',
      version: '数据版本号'
    };

    /* 「使用默认值」里的项目，哪些能在设置页调整、去哪个页签 */
    const BACKUP_FIELD_WHERE = {
      darkMode: { tab: 'theme', text: '深色模式' },
      darkFrom: { tab: 'theme', text: '深色模式（定时开启时）' },
      darkTo: { tab: 'theme', text: '深色模式（定时开启时）' },
      darkThemeKey: { tab: 'theme', text: '深色模式 → 深色皮肤' }
    };

    function currentPluginVersion() {
      try {
        if (chrome && chrome.runtime && chrome.runtime.getManifest) {
          return chrome.runtime.getManifest().version || '';
        }
      } catch (e) {}
      return '';
    }

    function summarizeField(key, val) {
      if (key === 'months' && val && typeof val === 'object') {
        const keys = Object.keys(val);
        let people = 0;
        keys.forEach((k) => {
          const p = val[k] && val[k].people;
          if (p) people += Object.keys(p).length;
        });
        return keys.length + ' 个月 · ' + people + ' 人份';
      }
      if (key === 'todos' && Array.isArray(val)) return val.length + ' 条';
      if (key === 'log' && Array.isArray(val)) return val.length + ' 条';
      if (key === 'shifts' && val && typeof val === 'object') return Object.keys(val).length + ' 个班次';
      if (key === 'customThemes' && Array.isArray(val)) return val.length + ' 套';
      if (key === 'mealOptions' && Array.isArray(val)) return val.length + ' 项';
      if (typeof val === 'boolean') return val ? '开' : '关';
      if (val == null || val === '') return '空';
      if (typeof val === 'object') {
        if (Array.isArray(val)) return val.length ? (val.length + ' 项') : '空列表';
        const n = Object.keys(val).length;
        return n ? (n + ' 项') : '空';
      }
      return String(val).slice(0, 40);
    }

    /* 备份只保留这些字段：排班、待办、功能开关（及其参数）、加班登记。其余（配色、深色模式、界面位置、模板、日志等）导出和导入都不处理 */
    /* 导入时保留当前值、不被备份覆盖的界面设置（不属于备份内容） */
    const KEEP_CURRENT_KEYS = ['theme', 'customThemes', 'activeThemeName', 'darkMode', 'darkFrom', 'darkTo', 'darkThemeKey', 'pillAlign', 'pillTop',
      'tplTodoDueTitle', 'tplTodoDueSub', 'tplTodoDailyTitle', 'tplTodoDailySub', 'tplMealTitle', 'tplMealSub', 'tplOtTitle', 'tplOtSub', 'tplOtGo', 'tplTodoGo', 'tplMealGo', 'tplKnow'];
    const BACKUP_KEYS = [
          'person', 'months', 'shifts', 'mealOptions', 'source',
          'todos',
          'enabled', 'showCountdown', 'showNextRest', 'todoNotify', 'entryBadge', 'todoAdvance',
          'dailyTodoOn', 'dailyTodoMode', 'dailyTodoAt',
          'mealNotify', 'mealAdvance',
          'otNotify', 'otNextDayAt', 'otHours', 'otLookback', 'otKeyword', 'otBase',
          'otRegistered', 'otOverrides', 'otIgnored'
        ];

    function pickBackupState(raw) {
      const out = {};
      if (!raw || typeof raw !== 'object') return out;
      BACKUP_KEYS.forEach((k) => { if (Object.prototype.hasOwnProperty.call(raw, k)) out[k] = raw[k]; });
      /* 待办只保留有效记录（有 id 和日期的对象） */
      if (Array.isArray(out.todos)) out.todos = out.todos.filter((t) => t && typeof t === 'object' && t.id && t.date);
      return out;
    }
    function analyzeBackupMigration(rawState, backupMeta) {
      const raw = rawState && typeof rawState === 'object' ? rawState : {};
      const defaults = SB.DEFAULT_STATE || {};
      const curKeys = Object.keys(defaults);
      const rawKeys = Object.keys(raw);
      const imported = [];
      const defaultsUsed = [];
      const skipped = [];

      curKeys.forEach((k) => {
        const label = BACKUP_FIELD_LABELS[k] || k;
        if (Object.prototype.hasOwnProperty.call(raw, k)) {
          imported.push({
            key: k,
            label: label,
            detail: summarizeField(k, raw[k])
          });
        } else {
          defaultsUsed.push({
            key: k,
            label: label,
            detail: '备份里没有这一项，先用默认值',
            why: BACKUP_FIELD_WHERE[k] ? ('可调整：' + BACKUP_FIELD_WHERE[k].text) : '新版本新增的设置，备份时还没有这个功能',
            go: BACKUP_FIELD_WHERE[k] ? BACKUP_FIELD_WHERE[k].tab : ''
          });
        }
      });

      rawKeys.forEach((k) => {
        if (Object.prototype.hasOwnProperty.call(defaults, k)) return;
        skipped.push({
          key: k,
          label: BACKUP_FIELD_LABELS[k] || k,
          detail: summarizeField(k, raw[k]),
          why: '当前版本已不再使用该字段（功能调整或下线）'
        });
      });

      return {
        backupVersion: (backupMeta && backupMeta.pluginVersion) || '',
        currentVersion: currentPluginVersion(),
        exportedAt: (backupMeta && backupMeta.exportedAt) || '',
        imported: imported,
        defaultsUsed: defaultsUsed,
        skipped: skipped
      };
    }

    renderMigReport = function (report, expand) {
      const box = $('cfgMigReport');
      const sum = $('cfgMigSummary');
      if (!report) {
        if (box) { box.innerHTML = ''; box.classList.add('hidden'); }
        if (sum) sum.classList.remove('show');
        return;
      }
      lastMigReport = report;
      if (typeof expand === 'boolean') migExpanded = expand;

      const bv = report.backupVersion ? ('v' + String(report.backupVersion).replace(/^v/i, '')) : '未知';
      const cv = report.currentVersion ? ('v' + String(report.currentVersion).replace(/^v/i, '')) : '当前';
      const sub = report.exportedAt
        ? ('备份 ' + report.exportedAt)
        : '最近一次导入';
      const nOk = (report.imported || []).length;
      const nDef = (report.defaultsUsed || []).length;
      const nSkip = (report.skipped || []).length;

      if (sum) {
        sum.classList.add('show');
        sum.innerHTML =
          '<div class="bk-sum-head"><div><div class="bk-title">最近一次导入</div><div class="bk-meta">' + esc(sub) + '</div></div>' +
          '<span class="bk-status">已完成</span></div>' +
          '<div class="bk-stats">' +
            '<div class="bk-stat"><b>' + nOk + '</b><span>已迁入</span></div>' +
            '<div class="bk-stat"><b>' + nDef + '</b><span>默认值</span></div>' +
            '<div class="bk-stat"><b>' + nSkip + '</b><span>未迁入</span></div>' +
          '</div>' +
          '<div class="bk-ver">版本 <b>' + esc(bv) + '</b> → <b>' + esc(cv) + '</b></div>' +
          '<div class="bk-sum-foot"><button class="bk-btn" type="button" id="cfgMigToggle">' +
          (migExpanded ? '收起' : '查看详情') + '</button></div>';
        const btn = $('cfgMigToggle');
        if (btn) btn.onclick = () => { migExpanded = !migExpanded; renderMigReport(lastMigReport); };
      }

      if (!box) return;
      if (!migExpanded) {
        box.innerHTML = '';
        box.classList.add('hidden');
        return;
      }

      function items(list, cls) {
        if (!list || !list.length) return '<div class="mig-empty">无</div>';
        return '<div class="mig-grid">' + list.map((it) => (
          '<div class="mig-item ' + cls + '"><i></i><span><b>' + esc(it.label) + '</b>' +
          (it.detail ? (' · ' + esc(it.detail)) : '') +
          (it.why ? ('<span class="why">' + esc(it.why) +
            (it.go ? ' <button class="mig-go" type="button" data-go="' + esc(it.go) + '">去设置</button>' : '') + '</span>') : '') +
          '</span></div>'
        )).join('') + '</div>';
      }

      box.innerHTML =
        '<div class="mig-head"><h3>迁移报告</h3><div class="mig-sub">' + esc(sub) + ' · 已按当前版本完成迁移</div></div>' +
        '<div class="mig-meta">' +
          '<div class="cell"><div class="lab">备份版本</div><div class="val">' + esc(bv) + '</div></div>' +
          '<div class="cell"><div class="lab">当前插件版本</div><div class="val">' + esc(cv) + '</div></div>' +
        '</div>' +
        '<div class="mig-section"><div class="st"><span>迁移已完成</span><span class="cnt">' +
          nOk + ' 项</span></div>' + items(report.imported, 'ok') + '</div>' +
        '<div class="mig-section"><div class="st"><span>新功能 / 使用默认值</span><span class="cnt">' +
          nDef + ' 项</span></div>' +
          '<div class="mig-note">这些是新版本才有的设置，你的备份是旧版本导出的、里面没有，所以先用默认值，' +
          '<b>不影响已迁入的数据</b>。标了「去设置」的都可以在设置页里自己调整，不用管也行。</div>' +
          items(report.defaultsUsed, 'def') + '</div>' +
        '<div class="mig-section"><div class="st"><span>未迁入</span><span class="cnt">' +
          nSkip + ' 项</span></div>' + items(report.skipped, 'skip') + '</div>';
      box.classList.remove('hidden');
      box.querySelectorAll('.mig-go').forEach((b) => {
        b.addEventListener('click', () => { switchTab(b.getAttribute('data-go')); });
      });
    }


    function backupMsg(id, text, kind) {
      const node = $(id);
      if (!node) return;
      node.textContent = text || '';
      node.className = 'msg' + (kind ? ' ' + kind : '');
    }

    $('cfgBackupExport').addEventListener('click', () => {
      backupMsg('cfgBackupExportMsg', '正在生成备份…', '');
    });
    $('cfgBackupExport').addEventListener('click', async () => {
      try {
        const cur = await SB.Store.get();
        /* 备份只包含：排班数据、待办数据、功能开关及其参数；不含配色、深色模式、界面位置、模板文字、日志等 */
        const picked = {};
        BACKUP_KEYS.forEach((k) => { if (cur && Object.prototype.hasOwnProperty.call(cur, k)) picked[k] = cur[k]; });
        const payload = {
          format: 'shift-board-backup',
          version: 2,
          scope: 'schedule-todo-switch',
          pluginVersion: (chrome && chrome.runtime && chrome.runtime.getManifest)
            ? (chrome.runtime.getManifest().version || '')
            : '',
          exportedAt: SB.tsLabel(new Date()),
          state: picked
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const stamp = new Date();
        const verRaw = (payload.pluginVersion || '').trim() || 'unknown';
        const verTag = 'v' + String(verRaw).replace(/^v/i, '');
        const name = '班次看板备份_' + verTag + '_' + stamp.getFullYear() +
          String(stamp.getMonth() + 1).padStart(2, '0') +
          String(stamp.getDate()).padStart(2, '0') + '_' +
          String(stamp.getHours()).padStart(2, '0') +
          String(stamp.getMinutes()).padStart(2, '0') + '.json';
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        backupMsg('cfgBackupExportMsg', '已导出：' + name, 'ok');
      } catch (err) {
        backupMsg('cfgBackupExportMsg', '导出失败：' + (err && err.message ? err.message : String(err)), 'err');
      }
    });

    const backupFileInput = $('cfgBackupFile');
    if (backupFileInput) {
      backupFileInput.addEventListener('change', async () => {
        const verEl = $('cfgBackupFileVer');
        const file = backupFileInput.files && backupFileInput.files[0];
        if (!verEl) return;
        if (!file) { verEl.textContent = ''; return; }
        try {
          const data = JSON.parse(await file.text());
          let ver = '';
          if (data && data.pluginVersion) ver = String(data.pluginVersion);
          else if (data && data.state && data.state.version != null) ver = 'data v' + data.state.version;
          verEl.textContent = ver
            ? ('备份版本：v' + ver.replace(/^v/i, ''))
            : '备份版本：未标注';
        } catch (e) {
          verEl.textContent = '无法读取版本信息';
        }
      });
    }

    const syncBackupFile = () => {
      const fileEl = $('cfgBackupFile');
      const f = fileEl && fileEl.files && fileEl.files[0];
      const row = $('cfgBackupFileRow');
      const imp = $('cfgBackupImport');
      const drop = $('cfgBackupDropText');
      const name = $('cfgBackupFileName');
      if (row) row.classList.toggle('on', !!f);
      const dropEl = $('cfgBackupDrop');
      if (dropEl) dropEl.classList.toggle('on', !!f);
      if (imp) imp.disabled = !f;
      if (name) name.textContent = f ? f.name : '';
      if (drop) drop.textContent = f ? '已选择备份文件' : '点击选择备份文件';
    };
    const fileInputEl = $('cfgBackupFile');
    if (fileInputEl) fileInputEl.addEventListener('change', syncBackupFile);
    const fileClearEl = $('cfgBackupFileClear');
    if (fileClearEl) fileClearEl.addEventListener('click', () => {
      if (fileInputEl) fileInputEl.value = '';
      const v = $('cfgBackupFileVer');
      if (v) v.textContent = '';
      syncBackupFile();
    });
    syncBackupFile();

    /* 页面内确认条：代替浏览器弹窗，返回 Promise<boolean> */
    function inlineConfirm(text) {
      const box = $('cfgImportConfirm');
      const msgEl = $('cfgImportConfirmText');
      const okEl = $('cfgImportOk');
      const noEl = $('cfgImportCancel');
      if (!box || !msgEl || !okEl || !noEl) return Promise.resolve(false);
      msgEl.textContent = text;
      box.classList.add('on');
      return new Promise((resolve) => {
        const done = (v) => {
          box.classList.remove('on');
          okEl.onclick = null;
          noEl.onclick = null;
          resolve(v);
        };
        okEl.onclick = () => done(true);
        noEl.onclick = () => done(false);
      });
    }

    /* 读取中弹窗（样式 E：三点跳动） */
    function showReadingDialog(on) {
      const m = $('cfgReadMask');
      if (m) m.classList.toggle('on', !!on);
    }
    /* 去掉「导入备份」按钮：选中文件后直接进入导入流程（仍会页内确认） */
    const runImport = async () => {
      const input = $('cfgBackupFile');
      const file = input && input.files && input.files[0];
      if (!file) return;
      /* v3.0.8：「正在读取」改为居中小弹窗（样式 E），不再占用页面文字位置 */
      showReadingDialog(true);
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        let rawState = null;
        let meta = { pluginVersion: '', exportedAt: '' };
        if (data && data.format === 'shift-board-backup' && data.state) {
          rawState = data.state;
          meta.pluginVersion = data.pluginVersion || '';
          meta.exportedAt = data.exportedAt || '';
        } else if (data && typeof data === 'object' && (data.months || data.shifts || data.theme)) {
          rawState = data;
        } else {
          showReadingDialog(false);
          backupMsg('cfgBackupImportMsg', '文件格式不正确，请选择本插件导出的备份。', 'err');
          return;
        }
        /* 只导入白名单字段：旧版本备份里的垃圾字段（配色、深色模式、日志、已下线字段等）直接丢弃 */
        rawState = pickBackupState(rawState);
        const report = analyzeBackupMigration(rawState, meta);
        /* 备份里没有、但当前已有的设置（如配色、深色模式）会保留当前值，不算「使用默认值」 */
        report.defaultsUsed = report.defaultsUsed.filter((x) => !(state && Object.prototype.hasOwnProperty.call(state, x.key)));
        showReadingDialog(false);
        const tip = '导入将整包覆盖当前排班与配置。\n备份版本：' +
          (report.backupVersion ? ('v' + String(report.backupVersion).replace(/^v/i, '')) : '未知') +
          ' → 当前：' + (report.currentVersion ? ('v' + String(report.currentVersion).replace(/^v/i, '')) : '当前') +
          '\n是否继续？';
        if (!(await inlineConfirm(tip))) return;
        /* 备份不含的配色、深色模式等设置保留当前值 */
        /* 当前的界面设置（配色、深色模式、提醒位置、提醒文字）保留；其余旧字段一律不写回存储 */
        const keepCur = {};
        KEEP_CURRENT_KEYS.concat(BACKUP_KEYS).forEach((k) => { if (state && Object.prototype.hasOwnProperty.call(state, k)) keepCur[k] = state[k]; });
        state = await SB.Store.replaceAll(Object.assign({}, keepCur, rawState));
        draft = buildDraft(state);
        savedSignature = draftSignature(draft);
        applyEffectiveTheme();
        renderConfig();
        try { renderBoard(); } catch (e) {}
        await saveLastMigReport(report);
        renderMigReport(report, true);
        const verEl = $('cfgBackupFileVer');
        if (verEl) {
          verEl.textContent = report.backupVersion
            ? ('备份版本：v' + String(report.backupVersion).replace(/^v/i, ''))
            : '备份版本：未标注';
        }
        backupMsg('cfgBackupImportMsg',
          '导入成功' +
          (report.defaultsUsed.length ? ('（' + report.defaultsUsed.length + ' 项使用默认值）') : '') +
          (report.skipped.length ? ('，' + report.skipped.length + ' 项未迁入') : '') + '。', 'ok');
        setMsg('备份已导入。', 'ok');
        if (input) input.value = '';
      } catch (err) {
        showReadingDialog(false);
        backupMsg('cfgBackupImportMsg', '导入失败：' + (err && err.message ? err.message : String(err)), 'err');
      }
    };
    let backupScanStream = null;
    let backupScanFrame = 0;
    let backupScanBusy = false;
    let backupScanParts = null;
    let backupScanLastValue = '';
    let backupScanLastAt = 0;
    let backupScanLastFrameAt = 0;
    let backupScanDetector = null;
    const backupScanCanvas = document.createElement('canvas');
    const backupScanCanvasContext = backupScanCanvas.getContext('2d', { willReadFrequently: true });
    const stopBackupScan = () => {
      if (backupScanFrame) cancelAnimationFrame(backupScanFrame);
      backupScanFrame = 0;
      if (backupScanStream) backupScanStream.getTracks().forEach((track) => track.stop());
      backupScanStream = null;
      const video = $('cfgBackupScanVideo');
      if (video) video.srcObject = null;
      const panel = $('cfgBackupScanPanel');
      if (panel) panel.classList.add('hidden');
    };
    const decodeBackupQr = async (pages) => {
      const encoding = pages[0].encoding;
      const encoded = pages.map((p) => p.data).join('');
      const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
      const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      let jsonBytes = bytes;
      if (encoding === 'g') {
        if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持解压二维码备份。');
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        jsonBytes = new Uint8Array(await new Response(stream).arrayBuffer());
      } else if (encoding !== 'j') throw new Error('二维码备份编码不受支持。');
      const json = new TextDecoder().decode(jsonBytes);
      const data = JSON.parse(json);
      if (!data || data.format !== 'shift-board-backup' || !data.state) throw new Error('二维码内容不是有效的班次看板备份。');
      const dt = new DataTransfer();
      dt.items.add(new File([json], '班次看板二维码备份.json', { type: 'application/json' }));
      fileInputEl.files = dt.files;
      syncBackupFile();
      stopBackupScan();
      backupMsg('cfgBackupImportMsg', '二维码备份已收齐，正在准备导入…', 'ok');
      await runImport();
    };
    const scanBackupFrame = async () => {
      if (!backupScanStream || backupScanBusy) return;
      backupScanBusy = true;
      try {
        const video = $('cfgBackupScanVideo');
        if (video.readyState >= 2 && Date.now() - backupScanLastFrameAt >= 250) {
          backupScanLastFrameAt = Date.now();
          let value = '';
          if (backupScanDetector) {
            const codes = await backupScanDetector.detect(video);
            value = codes && codes[0] && codes[0].rawValue;
          }
          const nativeValueStalled = value && value === backupScanLastValue && Date.now() - backupScanLastAt > 600;
          if ((!value || nativeValueStalled) && window.jsQR && backupScanCanvasContext && video.videoWidth > 0) {
            const width = Math.min(960, video.videoWidth);
            const height = Math.round(video.videoHeight * width / video.videoWidth);
            backupScanCanvas.width = width;
            backupScanCanvas.height = height;
            backupScanCanvasContext.drawImage(video, 0, 0, width, height);
            const pixels = backupScanCanvasContext.getImageData(0, 0, width, height);
            const result = window.jsQR(pixels.data, width, height, { inversionAttempts: 'dontInvert' });
            value = result && result.data;
          }
          if (value && (value !== backupScanLastValue || Date.now() - backupScanLastAt > 900)) {
            backupScanLastValue = value;
            backupScanLastAt = Date.now();
            const match = /^SBQR1\|([^|]+)\|(\d+)\|(\d+)\|([gj])\|([A-Za-z0-9_-]+)$/.exec(value);
            if (match) {
              const part = { transferId: match[1], index: Number(match[2]), total: Number(match[3]), encoding: match[4], data: match[5] };
              if (!part.total || part.total > 300 || part.index < 1 || part.index > part.total) throw new Error('二维码分片编号无效。');
              if (!backupScanParts || backupScanParts.transferId !== part.transferId) {
                backupScanParts = { transferId: part.transferId, total: part.total, encoding: part.encoding, parts: new Map() };
              }
              if (backupScanParts.total !== part.total || backupScanParts.encoding !== part.encoding) throw new Error('二维码分片信息不一致，请重新扫描。');
              backupScanParts.parts.set(part.index, part);
              const count = backupScanParts.parts.size;
              $('cfgBackupScanStatus').textContent = part.total > 1
                ? '已识别第 ' + part.index + ' / ' + part.total + ' 张（已收取 ' + count + ' / ' + part.total + '），请继续对准二维码。'
                : '二维码已读取，正在校验备份…';
              if (count === part.total) {
                const pages = [];
                for (let i = 1; i <= part.total; i++) {
                  if (!backupScanParts.parts.has(i)) return;
                  pages.push(backupScanParts.parts.get(i));
                }
                await decodeBackupQr(pages);
                return;
              }
            }
          }
        }
      } catch (err) {
        const status = $('cfgBackupScanStatus');
        if (status) status.textContent = err && err.message ? err.message : String(err);
      } finally {
        backupScanBusy = false;
      }
      if (backupScanStream) backupScanFrame = requestAnimationFrame(scanBackupFrame);
    };
    $('cfgBackupScanStart').addEventListener('click', async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('当前浏览器无法访问摄像头，请使用 HTTPS 网页并允许摄像头权限。');
        backupScanDetector = ('BarcodeDetector' in window)
          ? new BarcodeDetector({ formats: ['qr_code'] })
          : null;
        if (!backupScanDetector && (!window.jsQR || !backupScanCanvasContext)) throw new Error('当前浏览器不支持网页扫码。');
        backupScanParts = null;
        backupScanLastValue = '';
        backupScanLastAt = 0;
        backupScanLastFrameAt = 0;
        $('cfgBackupScanPanel').classList.remove('hidden');
        $('cfgBackupScanStatus').textContent = '正在请求摄像头权限…';
        backupScanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        const video = $('cfgBackupScanVideo');
        video.srcObject = backupScanStream;
        await video.play();
        $('cfgBackupScanStatus').textContent = '将电脑插件上的二维码放入取景框；多张二维码会自动累计。';
        scanBackupFrame();
      } catch (err) {
        stopBackupScan();
        backupMsg('cfgBackupImportMsg', err && err.message ? err.message : String(err), 'err');
      }
    });
    $('cfgBackupScanStop').addEventListener('click', stopBackupScan);
    if (fileInputEl) fileInputEl.addEventListener('change', () => { syncBackupFile(); runImport(); });

    const resetBtnEl = $('cfgResetAll');
    const resetConfirmEl = $('cfgResetConfirm');
    if (resetBtnEl && resetConfirmEl) {
      resetBtnEl.addEventListener('click', () => {
        resetConfirmEl.classList.add('on');
        resetBtnEl.classList.add('hide');
      });
      $('cfgResetCancel').addEventListener('click', () => {
        resetConfirmEl.classList.remove('on');
        resetBtnEl.classList.remove('hide');
      });
    }
    $('cfgResetOk').addEventListener('click', async () => {
      if (resetConfirmEl) resetConfirmEl.classList.remove('on');
      if (resetBtnEl) resetBtnEl.classList.remove('hide');
      state = await SB.Store.reset();
      draft = buildDraft(state);
      savedSignature = draftSignature(draft);
      applyEffectiveTheme();
      renderConfig();
      try { renderBoard(); } catch (e) {}
      backupMsg('cfgBackupResetMsg', '已恢复出厂设置。', 'ok');
      setMsg('已恢复出厂设置。', 'ok');
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if ($('otMask') && $('otMask').classList.contains('open')) { closeOtEditor(); return; }
      if ($('todoMask') && $('todoMask').classList.contains('open')) { closeTodoEditor(); return; }
    });
  }

  /* ---------------- 一句话创建待办（v2.0.23） ----------------
     点「确认」才识别；识别结果有 撤销 / 修改 / 创建 三个按钮，撤销或创建后直接收起。
     识别全部在本地完成，不联网、不调用 AI。 */
  const QT_WK = ['日', '一', '二', '三', '四', '五', '六'];
  const QT_NUM = '[0-9]{1,2}|[零〇一二两三四五六七八九十]{1,3}';
  const QT_CN = { '零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

  function qtNum(str) {
    if (/^\d+$/.test(str)) return Number(str);
    if (str === '十') return 10;
    const i = str.indexOf('十');
    if (i >= 0) {
      const a = str.slice(0, i);
      const b = str.slice(i + 1);
      return (a ? QT_CN[a] : 1) * 10 + (b ? QT_CN[b] : 0);
    }
    let n = 0;
    for (let k = 0; k < str.length; k++) n = n * 10 + (QT_CN[str[k]] || 0);
    return n;
  }
  function qtWd(c) {
    if (c === '日' || c === '天' || c === '7') return 0;
    return QT_CN[c] !== undefined ? QT_CN[c] : Number(c);
  }
  function qtAddDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }

  /* 某天的排班：{ start, end }（下班时间含临时加班延长）；休息 / 没排班 → null */
  function qtShiftOn(d) {
    if (!state) return null;
    const mk = SB.monthKey(d.getFullYear(), d.getMonth() + 1);
    if (!(state.months && state.months[mk])) return null;
    const day = SB.currentDays(state, mk).filter((x) => x && Number(x.date) === d.getDate())[0];
    if (!day || SB.isRest(state, day.shift)) return null;
    const meta = SB.shiftMeta(state, day.shift);
    if (!meta || !meta.start || !meta.end) return null;
    let end = SB.hmText(meta.end);
    const endSec = SB.dayEndSec(state, day);
    if (endSec != null) end = SB.pad(Math.floor(endSec / 3600) % 24) + ':' + SB.pad(Math.floor((endSec % 3600) / 60));
    return { start: SB.hmText(meta.start), end: end };
  }

  function qtDateText(d) {
    const t0 = new Date();
    const t = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate());
    const diff = Math.round((d - t) / 864e5);
    const pre = diff === 0 ? '今天 ' : diff === 1 ? '明天 ' : diff === 2 ? '后天 ' : '';
    return pre + (d.getMonth() + 1) + '月' + d.getDate() + '日 周' + QT_WK[d.getDay()];
  }
  function qtRepText(t) {
    const d = SB.parseYmd(t.date);
    return t.repeatType === 'daily' ? '每天'
      : t.repeatType === 'weekly' ? '每周' + QT_WK[t.repeatWeekday]
      : t.repeatType === 'monthly' ? '每月' + t.repeatMonthday + '号' : '不重复';
  }

  function parseQuickTodo(text) {
    const pad = SB.pad;
    let s = ' ' + String(text || '').trim() + ' ';
    const nowD = new Date();
    const today = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate());
    const r = { title: '', date: null, time: '', rep: 'none', wd: 1, md: 1, err: '', hints: [], hasDate: false, rel: false, shiftAuto: false };
    let m;
    const PAST_ERR = '不能给过去的日期新建待办，请说今天或以后的时间。';
    if (/昨天|昨日|前天|上周|上个月/.test(s)) { r.err = PAST_ERR; return r; }

    /* 相对时间：10分钟后 / 半小时后 / 1小时30分钟后 / 2个半小时后 */
    m = s.match(new RegExp('(半|(?:[0-9]+|[零〇一二两三四五六七八九十]{1,3})(?:个半)?)\\s*个?\\s*(小时|钟头|分钟)\\s*(?:([0-9]+|[零〇一二三四五六七八九十]{1,3})\\s*分钟?)?\\s*(?:之后|以后|后)'));
    if (m) {
      const q = m[1] === '半' ? 0.5 : /个半$/.test(m[1]) ? qtNum(m[1].replace('个半', '')) + 0.5 : qtNum(m[1]);
      let mins = m[2] === '分钟' ? q : q * 60;
      if (m[3]) mins += qtNum(m[3]);
      mins = Math.round(mins);
      const tg = new Date(Date.now() + mins * 60000);
      r.rel = true; r.hasDate = true;
      r.date = new Date(tg.getFullYear(), tg.getMonth(), tg.getDate());
      r.time = pad(tg.getHours()) + ':' + pad(tg.getMinutes());
      r.hints.push('按现在时间往后推 ' + (mins >= 60 ? Math.floor(mins / 60) + '小时' + (mins % 60 ? (mins % 60) + '分钟' : '') : mins + '分钟') + ' 计算');
      s = s.replace(m[0], ' ');
    }

    /* 重复：每天 / 每周X / 每月X号 */
    if (!r.rel) {
      if ((m = s.match(/每(?:天|日)/))) { r.rep = 'daily'; s = s.replace(m[0], ' '); }
      else if ((m = s.match(/每(?:周|星期|礼拜)([一二三四五六日天1-7])/))) {
        r.rep = 'weekly'; r.wd = qtWd(m[1]);
        r.date = qtAddDays(today, (r.wd - today.getDay() + 7) % 7); r.hasDate = true;
        s = s.replace(m[0], ' ');
      } else if ((m = s.match(new RegExp('每月(' + QT_NUM + ')[号日]')))) {
        r.rep = 'monthly'; r.md = qtNum(m[1]);
        let x = new Date(today.getFullYear(), today.getMonth(), r.md);
        if (x < today) x = new Date(today.getFullYear(), today.getMonth() + 1, r.md);
        r.date = x; r.hasDate = true;
        s = s.replace(m[0], ' ');
      }
    }

    /* 日期 */
    if (!r.hasDate) {
      if ((m = s.match(/大后天|后天|明天|明日|今天|今日/))) {
        const o = { '大后天': 3, '后天': 2, '明天': 1, '明日': 1, '今天': 0, '今日': 0 }[m[0]];
        r.date = qtAddDays(today, o); r.hasDate = true; s = s.replace(m[0], ' ');
      } else if ((m = s.match(/(下下周|下周|下星期|下礼拜|这周|本周|这星期|周|星期|礼拜)([一二三四五六日天1-7])/))) {
        const w = qtWd(m[2]);
        const p = m[1];
        if (p === '周' || p === '星期' || p === '礼拜') r.date = qtAddDays(today, (w - today.getDay() + 7) % 7);
        else {
          const mon = qtAddDays(today, -((today.getDay() + 6) % 7));
          r.date = qtAddDays(mon, (/下下/.test(p) ? 14 : /下/.test(p) ? 7 : 0) + ((w + 6) % 7));
        }
        if (r.date < today) { r.err = '这个日期已经过去了，请说今天或以后的时间。'; return r; }
        r.hasDate = true; s = s.replace(m[0], ' ');
      } else if ((m = s.match(new RegExp('(?:(' + QT_NUM + ')月)?(' + QT_NUM + ')[号日]')))) {
        const mo = m[1] ? qtNum(m[1]) - 1 : today.getMonth();
        const dy = qtNum(m[2]);
        let x = new Date(today.getFullYear(), mo, dy);
        if (x < today) {
          if (m[1]) { r.err = '这个日期已经过去了，请说今天或以后的时间。'; return r; }
          x = new Date(today.getFullYear(), mo + 1, dy);
          r.hints.push('本月' + dy + '号已过，按下个月处理');
        }
        r.date = x; r.hasDate = true; s = s.replace(m[0], ' ');
      }
    }

    /* 具体时间 */
    const hmNow = pad(nowD.getHours()) + ':' + pad(nowD.getMinutes());
    if (!r.rel) {
      const tre = new RegExp('(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里)?\\s*(' + QT_NUM + ')\\s*(?:点钟|点|时|[:：])\\s*(整(?![理合改顿体个套])|半|[0-9]{1,2}分?|[零〇一二三四五六七八九十]{1,3}分)?');
      if ((m = s.match(tre))) {
        let h = qtNum(m[2]);
        let mi = 0;
        const pr = m[1] || '';
        if (m[3]) mi = m[3] === '半' ? 30 : m[3] === '整' ? 0 : qtNum(m[3].replace('分', ''));
        if (/下午|傍晚|晚上/.test(pr) && h < 12) h += 12;
        else if (pr === '中午' && h < 11) h += 12;
        if (h <= 23 && mi <= 59) { r.time = pad(h) + ':' + pad(mi); s = s.replace(m[0], ' '); }
      }
    }

    /* 班次时间：下班前 / 上班前 → 当天排班的下班 / 上班时间 */
    const sk = s.match(/(下班之前|下班前|下班时|下班后|下班|上班之前|上班前|上班时|上班)/);
    if (sk && !r.rel) {
      const kind = sk[1].charAt(0) === '下' ? 'end' : 'start';
      const kindText = kind === 'end' ? '下班' : '上班';
      s = s.replace(sk[1], ' ');
      if (!r.time) {
        if (r.hasDate) {
          const sh = qtShiftOn(r.date);
          if (sh) {
            r.time = sh[kind];
            r.hints.push('按当天班次 ' + sh.start + '-' + sh.end + ' 的' + kindText + '时间 ' + r.time + ' 计算');
          } else {
            r.hints.push((r.date.getMonth() + 1) + '月' + r.date.getDate() + '日休息或没有排班，按全天处理');
          }
        } else {
          let found = null;
          for (let i = 0; i < 8 && !found; i++) {
            const d = qtAddDays(today, i);
            const sh = qtShiftOn(d);
            if (!sh) continue;
            if (i === 0 && sh[kind] <= hmNow) continue;
            found = { d: d, hm: sh[kind], sh: sh, i: i };
          }
          r.shiftAuto = true;
          if (found) {
            r.date = found.d; r.time = found.hm;
            if (found.i === 0) r.hints.push('按今天班次 ' + found.sh.start + '-' + found.sh.end + ' 的' + kindText + '时间 ' + r.time + ' 计算');
            else r.hints.push('今天的' + kindText + '时间已过或休息，已顺延到 ' + (found.d.getMonth() + 1) + '月' + found.d.getDate() + '日（班次 ' + found.sh.start + '-' + found.sh.end + '）');
          } else {
            r.date = today;
            r.hints.push('近 7 天没有找到排班，按全天处理');
          }
        }
      }
    } else if (!r.time && !r.rel && (m = s.match(/中午|下午|傍晚|晚上|上午|早上/))) {
      r.hints.push('只说了「' + m[0] + '」没有具体几点，按全天处理');
    }

    if (!r.date) r.date = today;
    /* 没写日期、今天的具体时间已经过了 → 顺延到明天 */
    if (r.time && !r.shiftAuto && !r.rel && !r.hasDate && r.rep === 'none' && r.time < hmNow) {
      r.date = qtAddDays(today, 1);
      r.hints.push('今天这个时间已过，已顺延到明天');
    }
    if (!r.time && !r.hints.some((h) => h.indexOf('全天') >= 0)) r.hints.push('没识别到具体时间，将按「全天」创建');

    /* 标题 */
    let t = s.replace(/[，,。.、；;！!？?]/g, ' ').replace(/\s+/g, ' ').trim();
    let prev;
    do {
      prev = t;
      t = t.replace(/^(请|麻烦)?(提醒我|帮我|记得|记一下|别忘了|要|需要|得|去|把)\s*/, '')
        .replace(/^(前|之前|以前|截止|的时候|整(?![理合改顿体个套])|左右|之前要)\s*/, '');
    } while (t !== prev);
    t = t.replace(/(之前|以前|前)$/, '').trim();
    r.title = t;
    if (!t) r.err = '没有识别到任务内容，请把要做的事也写上。';
    return r;
  }

  let qtPending = null;

  function qtToast(msg) {
    const el = $('qtToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(qtToast.t);
    qtToast.t = setTimeout(() => el.classList.remove('on'), 2000);
  }
  function qtPlace() {
    const btn = $('qtOpen');
    const pop = $('qtPop');
    if (!btn || !pop) return;
    const r = btn.getBoundingClientRect();
    pop.style.top = Math.round(r.bottom + 8) + 'px';
    pop.style.right = Math.max(12, Math.round(window.innerWidth - r.right)) + 'px';
    pop.style.left = 'auto';
  }
  function qtOpen() {
    $('qtPop').classList.add('open');
    qtPlace();
    setTimeout(() => { const i = $('qtInput'); if (i) i.focus(); }, 30);
  }
  function qtClose() {
    qtPending = null;
    const input = $('qtInput');
    if (input) input.value = '';
    const res = $('qtRes');
    if (res) { res.className = 'qt-res board-qt-res'; res.innerHTML = ''; }
    const pop = $('qtPop');
    if (pop) pop.classList.remove('open');
  }
  function qtShowErr(msg) {
    const res = $('qtRes');
    res.className = 'qt-res board-qt-res on err';
    res.innerHTML = esc(msg);
  }
  function qtShowResult() {
    const t = qtPending;
    const res = $('qtRes');
    res.className = 'qt-res board-qt-res on';
    res.innerHTML =
      '<div class="hint" style="margin:0 0 6px">已识别，请确认</div>' +
      '<div class="r"><span class="k">任务</span><span class="v">' + esc(t.title) + '</span></div>' +
      '<div class="r"><span class="k">日期</span><span class="v">' + esc(qtDateText(SB.parseYmd(t.date))) + '</span></div>' +
      '<div class="r"><span class="k">时间</span><span class="v">' + (t.time || '全天') + '</span></div>' +
      (t.repeatType !== 'none' ? '<div class="r"><span class="k">重复</span><span class="v">' + esc(qtRepText(t)) + '</span></div>' : '') +
      (t.hints.length ? '<div class="hint">' + t.hints.map(esc).join('；') + '</div>' : '') +
      '<div class="acts"><button class="qt-b" data-qt="undo" type="button">撤销</button>' +
      '<button class="qt-b" data-qt="edit" type="button">修改</button>' +
      '<button class="qt-b pri" data-qt="create" type="button">创建</button></div>';
  }
  function qtShowEdit() {
    const t = qtPending;
    const tn = new Date();
    const today = tn.getFullYear() + '-' + SB.pad(tn.getMonth() + 1) + '-' + SB.pad(tn.getDate());
    const res = $('qtRes');
    res.className = 'qt-res board-qt-res on';
    res.innerHTML =
      '<div class="qt-edit">' +
      '<div class="r"><span class="k">任务</span><input type="text" id="qtET" value="' + esc(t.title) + '"></div>' +
      '<div class="r"><span class="k">日期</span><input type="date" id="qtED" value="' + esc(t.date) + '" min="' + today + '"></div>' +
      '<div class="r"><span class="k">时间</span><input type="time" id="qtEM" value="' + esc(t.time) + '"></div></div>' +
      '<div class="acts"><button class="qt-b" data-qt="undo" type="button">撤销</button>' +
      '<button class="qt-b pri" data-qt="ok" type="button">确认</button></div>';
  }
  async function qtCreate() {
    const t = qtPending;
    if (!t) return;
    const todos = JSON.parse(JSON.stringify((state && state.todos) || []));
    todos.push({
      id: SB.todoId(), title: t.title, note: '', date: t.date, time: t.time,
      repeatType: t.repeatType, repeatWeekday: t.repeatWeekday, repeatMonthday: t.repeatMonthday,
      done: false, doneAt: 0, doing: false, archived: false,
      createdAt: Date.now(), notifiedAt: 0, images: []
    });
    const patch = { todos: todos };
    /* 日历跳到待办所在月份（该月有排班才跳） */
    const dt = SB.parseYmd(t.date);
    if (dt) {
      const mk = SB.monthKey(dt.getFullYear(), dt.getMonth() + 1);
      const nw = new Date();
      if (mk !== curMonthKey() && SB.availableMonths(state).indexOf(mk) >= 0) {
        boardMonthKey = mk;
      }
    }
    state = await SB.Store.set(patch);
    qtClose();
    if (view === 'board') renderBoard();
    qtToast('已创建：' + t.title + ' · ' + (t.time || '全天'));
  }
  function qtGo() {
    const v = ($('qtInput').value || '').trim();
    if (!v) { $('qtInput').focus(); return; }
    const r = parseQuickTodo(v);
    if (r.err) { qtShowErr(r.err); return; }
    qtPending = {
      title: r.title, date: SB.ymdOf(r.date), time: r.time,
      repeatType: r.rep, repeatWeekday: r.rep === 'weekly' ? r.wd : 1, repeatMonthday: r.rep === 'monthly' ? r.md : 1,
      hints: r.hints
    };
    qtShowResult();
  }
  /* ---------- 导出看板（手机优先 HTML，样式对齐「导出Demo」） ----------
     导出的是一个独立 HTML：带上当前使用人【所有已保存月份】的排班。
     手机每天打开时，脚本按手机当天日期自动对齐「今天 / 次日班次 / 距下次休息」（跨月也能接上）；
     排班本身是导出时的快照，调整过排班后重新导出一份即可。 */
  /* 收集导出数据：当前使用人所有已保存月份的排班；没有数据时提示并返回 null（HTML / TXT 共用） */
  function collectExportMonths() {
    const person = curPerson();
    const keys = SB.availableMonths(state).slice().sort();
    if (!keys.length) {
      alert('还没有排班数据，请先在「班次配置」里保存。');
      return null;
    }
    const week = SB.WEEK_LABEL || ['日', '一', '二', '三', '四', '五', '六'];
    const now = new Date();
    const pluginVer = (chrome && chrome.runtime && chrome.runtime.getManifest)
      ? String(chrome.runtime.getManifest().version || '').replace(/^v/i, '')
      : '';
    const exportAt = SB.tsLabel(now);

    const months = [];
    keys.forEach((k) => {
      const mo = state.months && state.months[k];
      const mi = SB.parseMonthKey(k);
      if (!mo || !mo.people || !mi) return;
      const list = mo.people[person] || mo.people[SB.activePerson(state, k)] || null;
      if (!list || !list.length) return;
      const rows = list.map((d) => {
        const rest = !!SB.isRest(state, d.shift);
        const ot = d.overtime != null ? !!d.overtime : !!SB.shiftOvertime(state, d.shift);
        return {
          date: d.date,
          wd: week[new Date(mi.year, mi.month - 1, d.date).getDay()],
          shift: rest ? '休' : (d.shift || '未排'),
          time: rest ? '' : (SB.dayShiftText(state, d) || ''),
          meal: (!rest && d.meal && d.meal !== '无') ? String(d.meal) : '',
          rest: rest,
          ot: !!ot && !rest
        };
      });
      months.push({ key: k, year: mi.year, month: mi.month, days: rows });
    });
    if (!months.length) {
      alert('当前使用人还没有已保存的排班，请先在「班次配置」里保存。');
      return null;
    }

    return { person, months, exportAt, pluginVer };
  }

  function exportMonthBoardHtml() {
    const data = collectExportMonths();
    if (!data) return;
    const { person, months, exportAt, pluginVer } = data;
    const now = new Date();
    const payload = { person: person || '', exportAt: exportAt, ver: pluginVer, months: months };
    const dataJson = JSON.stringify(payload).replace(/</g, '\\u003c');
    const first = months[0];
    const title = '班次看板' + (person ? ' · ' + person : '');

    const css = [
':root{--page-bg:#e8eef5;--card-bg:#fff;--text:#1b2431;--text-sub:#667389;--accent:#24344d;--today-border:#3f5b86;--today-bg:#eef5fb;--rest-bg:#fdf6f6;--rest-text:#b24a4a;--ot:#a1652a;--chip-work:#e8f0fa;--chip-work-text:#2a4060;--chip-ot:#faf0e4;--chip-ot-text:#8a5520;--chip-rest:#f8eaea;--border:rgba(36,52,77,.08);--shadow:0 2px 12px rgba(36,52,77,.06);--radius:14px;--safe-b:env(safe-area-inset-bottom,0px)}',
'[data-theme="dark"]{--page-bg:#12161c;--card-bg:#1c222b;--text:#e8ecf2;--text-sub:#8b96a8;--accent:#8babd4;--today-border:#6b8fc4;--today-bg:#1a2535;--rest-bg:#2a1f1f;--rest-text:#e08a8a;--ot:#d4a06a;--chip-work:#243044;--chip-work-text:#b8cce8;--chip-ot:#3a2e1f;--chip-ot-text:#e0b87a;--chip-rest:#3a2828;--border:rgba(255,255,255,.06);--shadow:0 2px 16px rgba(0,0,0,.35)}',
'*{box-sizing:border-box;margin:0;padding:0}html{-webkit-text-size-adjust:100%}',
'body{font-family:\"Times New Roman\",Times,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;background:var(--page-bg);color:var(--text);line-height:1.45;min-height:100dvh;padding-bottom:calc(24px + var(--safe-b))}',
'.wrap{max-width:420px;margin:0 auto;padding:12px 14px 0}',
'.header{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:14px;padding-top:4px}',
'.header h1{font-size:1.15rem;font-weight:700;letter-spacing:-.02em}.header .meta{font-size:.72rem;color:var(--text-sub);margin-top:3px}',
'.icon-btn{width:36px;height:36px;border:1px solid var(--border);background:var(--card-bg);border-radius:10px;color:var(--text);font-size:1rem;cursor:pointer;display:grid;place-items:center;box-shadow:var(--shadow);flex-shrink:0}',
'.icon-btn:active{transform:scale(.94)}',
'.today-card{background:var(--card-bg);border-radius:var(--radius);border:2px solid var(--today-border);box-shadow:var(--shadow);padding:16px 16px 14px;margin-bottom:12px;position:relative;overflow:hidden}',
'.today-card::before{content:"";position:absolute;top:0;left:0;right:0;height:3px;background:var(--today-border)}',
'.today-label{font-size:.7rem;font-weight:600;color:var(--today-border);letter-spacing:.06em;margin-bottom:6px}',
'.today-shift{font-size:1.55rem;font-weight:700;letter-spacing:-.02em;margin-bottom:4px}',
'.today-time{font-size:.95rem;color:var(--text-sub);margin-bottom:4px}',
'.today-meal{font-size:.82rem;color:var(--text-sub);margin-bottom:10px;min-height:1.1em}',
'.today-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px}',
'.stat{background:var(--today-bg);border-radius:10px;padding:10px 12px;min-width:0}',
'.stat .k{font-size:.68rem;color:var(--text-sub);margin-bottom:2px}.stat .v{font-size:.95rem;font-weight:600;word-break:break-all}',
'.stat .s{font-size:.72rem;color:var(--text-sub);margin-top:2px}',
'.stat.next .v{color:var(--accent)}.stat.next.is-ot .v{color:var(--ot)}.stat.next.is-rest .v{color:var(--rest-text)}',
'.stat.rest .v{color:var(--rest-text)}',
'.notice{display:none;margin-bottom:12px;padding:9px 12px;border-radius:10px;background:var(--chip-ot);color:var(--chip-ot-text);font-size:.74rem;line-height:1.5}',
'.notice.on{display:block}',
'.toolbar{display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;align-items:center}',
'.seg{display:flex;background:var(--card-bg);border-radius:10px;border:1px solid var(--border);overflow:hidden;box-shadow:var(--shadow)}',
'.seg button{border:none;background:transparent;color:var(--text-sub);font-size:.78rem;padding:8px 12px;cursor:pointer;font-weight:500}',
'.seg button.on{background:var(--accent);color:#fff}[data-theme="dark"] .seg button.on{color:#12161c}',
'.jump-today{margin-left:auto;border:1px solid var(--border);background:var(--card-bg);color:var(--accent);font-size:.78rem;font-weight:600;padding:8px 12px;border-radius:10px;cursor:pointer;box-shadow:var(--shadow)}',
'.month-title{font-size:.8rem;font-weight:600;color:var(--text-sub);margin:4px 0 8px 2px;display:flex;justify-content:space-between;align-items:center;gap:8px}',
'.month-title span.sum{font-weight:500;font-size:.72rem}',
'.mnav{display:flex;align-items:center;gap:6px}',
'.mnav button{width:28px;height:28px;border:1px solid var(--border);background:var(--card-bg);color:var(--text);border-radius:8px;font-size:.9rem;cursor:pointer}',
'.mnav button:disabled{opacity:.35}.mnav b{font-size:.84rem;color:var(--text);min-width:5.4em;text-align:center}',
'.day-list{display:flex;flex-direction:column;gap:8px}',
'.day{background:var(--card-bg);border-radius:12px;border:1px solid var(--border);box-shadow:var(--shadow);padding:12px 14px;cursor:pointer;user-select:none}',
'.day.is-today{border-color:var(--today-border);background:var(--today-bg)}.day.is-rest{background:var(--rest-bg)}.day.hide{display:none}',
'.day-row{display:flex;align-items:center;gap:12px}.day-date{width:44px;flex-shrink:0;text-align:center}',
'.day-date .num{font-size:1.2rem;font-weight:700;line-height:1.1}.day-date .wk{font-size:.68rem;color:var(--text-sub);margin-top:1px}',
'.day.is-today .day-date .wk{color:var(--today-border);font-weight:600}',
'.day-body{flex:1;min-width:0}.day-shift-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
'.chip{display:inline-flex;align-items:center;font-size:.8rem;font-weight:600;padding:3px 9px;border-radius:6px}',
'.chip.work{background:var(--chip-work);color:var(--chip-work-text)}.chip.ot{background:var(--chip-ot);color:var(--chip-ot-text)}.chip.rest{background:var(--chip-rest);color:var(--rest-text)}',
'.day-time{font-size:.82rem;color:var(--text-sub)}.day-meal{font-size:.75rem;color:var(--text-sub);margin-top:4px}',
'.chev{color:var(--text-sub);font-size:.85rem;opacity:.5;transition:transform .2s}.day.open .chev{transform:rotate(90deg);opacity:.9}',
'.day-detail{display:none;margin-top:10px;padding-top:10px;border-top:1px dashed var(--border);font-size:.82rem}',
'.day.open .day-detail{display:block}.day-detail dl{display:grid;grid-template-columns:64px 1fr;gap:4px 8px}',
'.day-detail dt{color:var(--text-sub)}.day-detail dd{color:var(--text);font-weight:500}',
'.footer{margin-top:20px;text-align:center;font-size:.68rem;color:var(--text-sub);line-height:1.6;padding:0 8px 8px}.footer strong{color:var(--text);font-weight:600}'
    ].join('');

    const body =
'<div class="wrap">' +
'<header class="header"><div><h1>' + escHtmlLocal(title) + '</h1>' +
'<div class="meta">导出时间 ' + escHtmlLocal(exportAt) + (pluginVer ? ' · 插件 v' + escHtmlLocal(pluginVer) : '') + '</div></div>' +
'<button class="icon-btn" id="btnTheme" type="button" aria-label="切换深浅色">🌙</button></header>' +
'<section class="today-card">' +
'<div class="today-label" id="todayLabel">—</div>' +
'<div class="today-shift" id="todayShift">—</div>' +
'<div class="today-time" id="todayTime"></div>' +
'<div class="today-meal" id="todayMeal"></div>' +
'<div class="today-stats">' +
'<div class="stat next" id="nextBox"><div class="k" id="nextK">次日班次</div><div class="v" id="nextV">—</div><div class="s" id="nextS"></div></div>' +
'<div class="stat rest"><div class="k">距下次休息</div><div class="v" id="nextRest">—</div></div>' +
'</div></section>' +
'<div class="notice" id="notice"></div>' +
'<div class="toolbar"><div class="seg" id="filterSeg">' +
'<button type="button" class="on" data-f="all">全部</button><button type="button" data-f="work">上班</button><button type="button" data-f="rest">休息</button></div>' +
'<button class="jump-today" type="button" id="btnJump">定位今天</button></div>' +
'<div class="month-title"><div class="mnav"><button type="button" id="mPrev" aria-label="上个月">‹</button><b id="mLabel">—</b><button type="button" id="mNext" aria-label="下个月">›</button></div>' +
'<span class="sum" id="summaryText"></span></div>' +
'<div class="day-list" id="dayList"></div>' +
'<footer class="footer">本文件由 <strong>班次看板</strong> 插件导出<br>' +
'打开时按手机当天日期自动对齐 <strong>今天 / 次日班次 / 距下次休息</strong><br>' +
'排班有调整后，回插件重新导出一份即可</footer></div>';

    /* 页面脚本：不用反引号 / 箭头函数，老手机浏览器也能跑 */
    const script = [
'(function(){',
'var D=JSON.parse(document.getElementById("sbdata").textContent);',
'var WEEK=["日","一","二","三","四","五","六"];',
'function pad(n){return n<10?"0"+n:""+n;}',
'function key(y,m){return y+"-"+pad(m);}',
'var by={},order=[];D.months.forEach(function(m){by[m.key]=m;order.push(m.key);});',
'function rec(y,m,d){var mm=by[key(y,m)];if(!mm)return null;for(var i=0;i<mm.days.length;i++){if(mm.days[i].date===d)return mm.days[i];}return null;}',
'function shiftDate(y,m,d,n){var t=new Date(y,m-1,d+n);return {y:t.getFullYear(),m:t.getMonth()+1,d:t.getDate(),w:t.getDay()};}',
'function $(id){return document.getElementById(id);}',
'var filter="all",viewKey=null,openDay=null;',
'/* 深浅色：记住手动选择，没选过就跟系统 */',
'var theme="light";try{theme=localStorage.getItem("sb_export_theme")||"";}catch(e){}',
'if(!theme){theme=(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches)?"dark":"light";}',
'function applyTheme(t){theme=t;document.documentElement.setAttribute("data-theme",t);$("btnTheme").textContent=t==="dark"?"☀️":"🌙";try{localStorage.setItem("sb_export_theme",t);}catch(e){}}',
'$("btnTheme").onclick=function(){applyTheme(theme==="dark"?"light":"dark");};',
'function timeOf(r){return r&&r.time?r.time:"";}',
'function renderList(){',
' var mm=by[viewKey];if(!mm)return;var now=new Date(),ty=now.getFullYear(),tm=now.getMonth()+1,td=now.getDate();',
' var list=$("dayList");list.innerHTML="";var work=0,rest=0,ot=0;',
' mm.days.forEach(function(r){',
'  if(r.rest)rest++;else work++;if(r.ot)ot++;',
'  var isToday=(mm.year===ty&&mm.month===tm&&r.date===td);',
'  var el=document.createElement("article");',
'  el.className="day"+(isToday?" is-today":"")+(r.rest?" is-rest":"")+((filter==="work"&&r.rest)||(filter==="rest"&&!r.rest)?" hide":"")+(openDay===r.date?" open":"");',
'  el.setAttribute("data-date",r.date);if(isToday)el.id="day-today";',
'  var chip=r.rest?"rest":(r.ot?"ot":"work");',
'  el.innerHTML="<div class=\\"day-row\\"><div class=\\"day-date\\"><div class=\\"num\\">"+r.date+"</div><div class=\\"wk\\">周"+r.wd+"</div></div>"+',
'   "<div class=\\"day-body\\"><div class=\\"day-shift-line\\"><span class=\\"chip "+chip+"\\">"+r.shift+(r.ot?" · 加班":"")+"</span>"+(r.time?"<span class=\\"day-time\\">"+r.time+"</span>":"")+"</div>"+',
'   (r.meal?"<div class=\\"day-meal\\">就餐 "+r.meal+"</div>":"")+"</div><span class=\\"chev\\">›</span></div>"+',
'   "<div class=\\"day-detail\\"><dl><dt>日期</dt><dd>"+mm.year+"-"+pad(mm.month)+"-"+pad(r.date)+" 周"+r.wd+(isToday?"（今天）":"")+"</dd>"+',
'   "<dt>班次</dt><dd>"+r.shift+(r.ot?" · 含加班":"")+(r.rest?" · 休息":"")+"</dd><dt>时间</dt><dd>"+(r.time||"—")+"</dd><dt>就餐</dt><dd>"+(r.meal||"未设置")+"</dd></dl></div>";',
'  el.onclick=function(){var was=el.classList.contains("open");var olds=list.querySelectorAll(".day.open");for(var i=0;i<olds.length;i++)olds[i].classList.remove("open");if(!was){el.classList.add("open");openDay=r.date;}else{openDay=null;}};',
'  list.appendChild(el);',
' });',
' $("mLabel").textContent=mm.year+"年"+mm.month+"月";',
' $("summaryText").textContent="上班 "+work+" 天 · 休息 "+rest+" 天"+(ot?" · 加班 "+ot+" 天":"");',
' var idx=order.indexOf(viewKey);$("mPrev").disabled=idx<=0;$("mNext").disabled=idx>=order.length-1;',
'}',
'function sync(){',
' var now=new Date(),y=now.getFullYear(),m=now.getMonth()+1,d=now.getDate();',
' var t=rec(y,m,d);',
' $("todayLabel").textContent="今天 · "+m+"月"+d+"日 周"+WEEK[now.getDay()];',
' if(!t){$("todayShift").textContent="暂无排班";$("todayTime").textContent="导出的数据里没有今天";$("todayMeal").textContent="";}',
' else if(t.rest){$("todayShift").textContent="休息";$("todayTime").textContent="全天休息";$("todayMeal").textContent="";}',
' else{$("todayShift").textContent=t.shift+(t.ot?" · 加班":"");$("todayTime").textContent=timeOf(t);$("todayMeal").textContent=t.meal?("就餐 "+t.meal):"";}',
' /* 次日班次：跨月也能接上 */',
' var n=shiftDate(y,m,d,1),nr=rec(n.y,n.m,n.d),box=$("nextBox");',
' box.className="stat next"+(nr&&nr.rest?" is-rest":(nr&&nr.ot?" is-ot":""));',
' $("nextK").textContent="次日班次 · "+n.m+"/"+n.d+" 周"+WEEK[n.w];',
' if(!nr){$("nextV").textContent="暂无排班";$("nextS").textContent="导出的数据里没有这一天";}',
' else if(nr.rest){$("nextV").textContent="休息";$("nextS").textContent="明天不用上班";}',
' else{$("nextV").textContent=nr.shift+(nr.ot?" · 加班":"");$("nextS").innerHTML=(timeOf(nr)?timeOf(nr):"")+(nr.meal?(timeOf(nr)?"<br>":"")+"就餐 "+nr.meal:"");}',
' /* 距下次休息：往后最多找 90 天，跨月 */',
' var found=null,gap=0;for(var i=0;i<=90;i++){var s=shiftDate(y,m,d,i),r=rec(s.y,s.m,s.d);if(r&&r.rest){found=s;gap=i;break;}}',
' var nrEl=$("nextRest");',
' if(found){nrEl.textContent=gap===0?"今天":(gap===1?"明天（"+found.m+"/"+found.d+"）":found.m+"/"+found.d+"（"+gap+"天后）");}else{nrEl.textContent="已导出的排班里没有";}',
' /* 排班数据用完了 → 提醒重新导出 */',
' var last=by[order[order.length-1]],lastDay=last.days[last.days.length-1].date;',
' var endDate=new Date(last.year,last.month-1,lastDay);var tn=$("notice");',
' if(new Date(y,m-1,d)>endDate){tn.textContent="导出的排班只到 "+last.year+"年"+last.month+"月"+lastDay+"日，之后的日子请回插件重新导出。";tn.className="notice on";}',
' else if(!t&&order.indexOf(key(y,m))<0){tn.textContent="导出的排班里没有 "+m+"月，请回插件补全排班后重新导出。";tn.className="notice on";}',
' else{tn.className="notice";}',
' /* 默认看今天所在月；没有就看最近的一个月 */',
' if(!viewKey||!by[viewKey]){viewKey=by[key(y,m)]?key(y,m):order[order.length-1];for(var j=0;j<order.length;j++){if(order[j]>=key(y,m)){viewKey=order[j];break;}}}',
' renderList();',
'}',
'$("filterSeg").onclick=function(e){var b=e.target.closest?e.target.closest("button[data-f]"):null;if(!b)return;filter=b.getAttribute("data-f");var bs=$("filterSeg").querySelectorAll("button");for(var i=0;i<bs.length;i++)bs[i].classList.toggle("on",bs[i]===b);renderList();};',
'$("mPrev").onclick=function(){var i=order.indexOf(viewKey);if(i>0){viewKey=order[i-1];openDay=null;renderList();}};',
'$("mNext").onclick=function(){var i=order.indexOf(viewKey);if(i<order.length-1){viewKey=order[i+1];openDay=null;renderList();}};',
'$("btnJump").onclick=function(){var now=new Date();var k=key(now.getFullYear(),now.getMonth()+1);if(!by[k]){return;}',
' filter="all";var bs=$("filterSeg").querySelectorAll("button");for(var i=0;i<bs.length;i++)bs[i].classList.toggle("on",bs[i].getAttribute("data-f")==="all");',
' viewKey=k;openDay=now.getDate();renderList();var el=$("day-today");if(el){try{el.scrollIntoView({behavior:"smooth",block:"center"});}catch(e){el.scrollIntoView();}}};',
'applyTheme(theme);sync();',
'document.addEventListener("visibilitychange",function(){if(!document.hidden)sync();});',
'})();'
    ].join('\n');

    const html =
'<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="UTF-8">' +
'<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">' +
'<title>' + escHtmlLocal(title) + '</title><style>' + css + '</style></head><body>' + body +
'<script type="application/json" id="sbdata">' + dataJson + '</scr' + 'ipt>' +
'<script>' + script + '</scr' + 'ipt></body></html>';

    const name = '班次看板_' + first.year + SB.pad(first.month) + '起_' + SB.pad(now.getMonth() + 1) + SB.pad(now.getDate()) + '-' +
      SB.pad(now.getHours()) + SB.pad(now.getMinutes()) + '.html';
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  /* 纯文本内容：每个月一块（标题 + 「日期 班次」表头 + 每天一行），块与块之间空一行。
     班次文字用排班里的原名（如 早8:30、晚1），加班在后面接 +1H。纯函数，便于单独测试。 */
  function buildExportTxt(months) {
    return months.map((m) => {
      /* 第一段：日期 + 班次；空一行后第二段：日期 + 就餐时间 */
      const shiftLines = [m.month + '月排班表', '日期\t班次'];
      m.days.forEach((r) => {
        /* 班次名里已经带 +1H 的（如「晚1+1H」）不再重复加；只有名字里没有时才补 */
        const ot = r.ot && r.shift.indexOf('+1H') < 0 ? '+1H' : '';
        shiftLines.push(m.month + '/' + r.date + '\t' + r.shift + ot);
      });
      const mealLines = ['日期\t就餐时间'];
      m.days.forEach((r) => {
        mealLines.push(m.month + '/' + r.date + '\t' + (r.meal && r.meal !== '无' ? r.meal : '无'));
      });
      return shiftLines.concat([''], mealLines).join('\r\n');
    }).join('\r\n\r\n');
  }

  /* 纯文本导出的内容：按「全部 / 指定日期」筛选后生成，导出与一键复制共用 */
  function txtPayload() {
    const data = collectExportMonths();
    if (!data) return null;
    let months = data.months;
    if (expScope === 'thisMonth') {
      const now = new Date();
      const k = now.getFullYear() * 100 + (now.getMonth() + 1);
      months = months.filter((m) => m.year * 100 + m.month === k);
      if (!months.length) { alert('本月没有排班'); return null; }
    } else if (expScope === 'range') {
      const from = monthOf(expInputVal('expFrom'));
      const to = monthOf(expInputVal('expTo'));
      if (!from || !to) { alert('请选择开始和结束月份'); return null; }
      if (from > to) { alert('开始月份不能晚于结束月份'); return null; }
      months = months.filter((m) => {
        const k = m.year * 100 + m.month;
        return k >= from && k <= to;
      });
      if (!months.length) { alert('所选月份范围内没有排班'); return null; }
    }
    const first = months[0];
    const now = new Date();
    const name = '班次看板_' + first.year + SB.pad(first.month) + '起_' + SB.pad(now.getMonth() + 1) + SB.pad(now.getDate()) + '-' +
      SB.pad(now.getHours()) + SB.pad(now.getMinutes()) + '.txt';
    return { text: buildExportTxt(months), name: name };
  }

  function exportMonthBoardTxt() {
    const r = txtPayload();
    if (!r) return;
    const blob = new Blob(['\uFEFF' + r.text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = r.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function copyExportTxt() {
    const r = txtPayload();
    if (!r) return;
    const btn = $('expConfirm');
    const done = () => {
      if (!btn) return;
      btn.textContent = '已复制 ✓';
      /* 复制成功后短暂显示「已复制 ✓」，随即关闭面板 */
      setTimeout(closeExportPicker, 600);
    };
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = r.text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); }
      catch (e) { alert('复制失败，请手动选择文字复制'); }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(r.text).then(done, fallback);
    } else {
      fallback();
    }
  }

  function escHtmlLocal(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------- 导出选择弹窗：HTML / 纯文本 ---------- */
  let expFmt = 'html';
  let expScope = 'all';   /* 纯文本范围：all 全部 / range 指定日期 */

  /* 月份选择框的值 YYYY-MM 转成 YYYYMM 数字，便于比较 */
  function monthOf(str) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(str || ''));
    return m ? Number(m[1]) * 100 + Number(m[2]) : 0;
  }
  function expInputVal(id) {
    const el = $(id);
    return el ? el.value : '';
  }
  function setExpFmt(fmt) {
    expFmt = fmt;
    document.querySelectorAll('#expMask .exp-opt').forEach((o) => {
      const on = o.dataset.fmt === fmt;
      o.classList.toggle('on', on);
      const input = o.querySelector('input');
      if (input) input.checked = on;
    });
    const isTxt = fmt === 'txt';
    $('expRange').style.display = isTxt ? '' : 'none';
    $('expConfirm').textContent = isTxt ? '复制' : '导出';
    updateExpDates();
  }
  function setExpScope(scope) {
    expScope = scope;
    document.querySelectorAll('#expRange .exp-seg-btn').forEach((b) => {
      b.classList.toggle('on', b.dataset.scope === scope);
    });
    const tm = $('expThisMonth');
    if (tm) tm.classList.toggle('on', scope === 'thisMonth');
    updateExpDates();
  }
  function updateExpDates() {
    const show = expFmt === 'txt' && expScope === 'range';
    $('expDates').style.display = show ? '' : 'none';
  }
  /* 月份框的可选范围 = 已保存排班的首尾月份（只按月选择） */
  function fillExpDateBounds() {
    const data = collectExportMonths();
    if (!data || !data.months.length) return;
    const keys = data.months.map((m) => m.year + '-' + SB.pad(m.month)).sort();
    ['expFrom', 'expTo'].forEach((id) => {
      const el = $(id);
      el.min = keys[0];
      el.max = keys[keys.length - 1];
    });
    $('expFrom').value = keys[0];
    $('expTo').value = keys[keys.length - 1];
  }
  /* 「本月」：范围设为当前月份 */
  function setThisMonth() {
    setExpScope('thisMonth');
  }

  function openExportPicker() {
    if (!collectExportMonths()) return;   /* 没有数据时直接提示，不弹窗 */
    setExpFmt('html');
    setExpScope('all');
    fillExpDateBounds();
    $('expMask').classList.add('open');
  }
  function closeExportPicker() {
    const mask = $('expMask');
    if (mask) mask.classList.remove('open');
  }
  function confirmExport() {
    const fmt = expFmt;
    if (fmt === 'txt') { copyExportTxt(); return; }   /* 纯文本：主按钮即复制，复制成功后关闭 */
    closeExportPicker();
    try {
      if (fmt === 'txt') exportMonthBoardTxt();
      else exportMonthBoardHtml();
    } catch (err) {
      alert('导出失败：' + (err && err.message ? err.message : String(err)));
    }
  }

  function bindExportMonth() {
    const btn = $('btnExportMonth');
    if (!btn) return;
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      try { openExportPicker(); }
      catch (err) { alert('导出失败：' + (err && err.message ? err.message : String(err))); }
    });
    const mask = $('expMask');
    if (!mask) return;
    mask.querySelectorAll('.exp-opt').forEach((o) => {
      o.addEventListener('click', () => setExpFmt(o.dataset.fmt));
    });
    mask.querySelectorAll('#expRange .exp-seg-btn').forEach((b) => {
      b.addEventListener('click', () => setExpScope(b.dataset.scope));
    });
    $('expThisMonth').addEventListener('click', setThisMonth);
    $('expCancel').addEventListener('click', closeExportPicker);
    $('expConfirm').addEventListener('click', confirmExport);
    mask.addEventListener('click', (e) => { if (e.target === mask) closeExportPicker(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && mask.classList.contains('open')) closeExportPicker();
    });
  }

  function bindQuickTodo() {
    const tiltCard = document.querySelector('#viewBoard .main-card');
    if (tiltCard) {
      tiltCard.addEventListener('pointermove', (e) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        const r = tiltCard.getBoundingClientRect();
        tiltCard.style.setProperty('--tilt-x', ((.5 - (e.clientY - r.top) / r.height) * 5).toFixed(2) + 'deg');
        tiltCard.style.setProperty('--tilt-y', (((e.clientX - r.left) / r.width - .5) * 6).toFixed(2) + 'deg');
        tiltCard.style.boxShadow = '0 16px 34px rgba(15,23,42,.18)';
      });
      tiltCard.addEventListener('pointerleave', () => {
        tiltCard.style.setProperty('--tilt-x', '0deg'); tiltCard.style.setProperty('--tilt-y', '0deg'); tiltCard.style.boxShadow = '';
      });
    }
    const spot = document.querySelector('#viewBoard .cal-panel');
    if (spot) {
      spot.addEventListener('pointermove', (e) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        const r = spot.getBoundingClientRect();
        spot.style.setProperty('--spot-x', (e.clientX - r.left) + 'px');
        spot.style.setProperty('--spot-y', (e.clientY - r.top) + 'px');
        spot.style.setProperty('--spot-opacity', '.9');
      });
      spot.addEventListener('pointerleave', () => spot.style.setProperty('--spot-opacity', '0'));
    }
    const btn = $('qtOpen');
    const pop = $('qtPop');
    if (btn && pop) btn.addEventListener('click', () => { if (pop.classList.contains('open')) qtClose(); else qtOpen(); });
    const close = $('qtClose');
    if (close) close.addEventListener('click', qtClose);
    const go = $('qtGo');
    if (go) go.addEventListener('click', qtGo);
    const input = $('qtInput');
    if (input) {
      const prompt = input.getAttribute('placeholder') || '一句话创建待办，例如：明天下班前提交周报 18:00';
      let count = 0, cursor = true, typing = true;
      const paint = () => { input.placeholder = input.value || document.activeElement === input ? '' : prompt.slice(0, count) + (cursor ? '▏' : ''); };
      const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      count = prompt.length; typing = false;   /* 直接显示完整提示，只保留闪烁光标 */
      paint();
      window.setInterval(() => { if (typing && !input.value && document.activeElement !== input) { count = Math.min(prompt.length, count + 1); if (count >= prompt.length) typing = false; } else if (input.value || document.activeElement === input) input.placeholder = ''; paint(); }, 75);
      window.setInterval(() => { cursor = !cursor; paint(); }, 480);
      input.addEventListener('blur', () => { if (!input.value) { count = prompt.length; typing = false; paint(); } });
    }
    if (input) input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); qtGo(); }
      if (e.key === 'Escape') qtClose();
    });
    const res = $('qtRes');
    if (res) res.addEventListener('click', (e) => {
      const b = e.target.closest('[data-qt]');
      if (!b || !qtPending) return;
      const act = b.getAttribute('data-qt');
      if (act === 'undo') { qtClose(); return; }
      if (act === 'edit') { qtShowEdit(); return; }
      if (act === 'create') { qtCreate(); return; }
      if (act === 'ok') {
        const title = ($('qtET').value || '').trim();
        const date = $('qtED').value;
        const time = SB.hmText($('qtEM').value) || '';
        const tn = new Date();
        const today = tn.getFullYear() + '-' + SB.pad(tn.getMonth() + 1) + '-' + SB.pad(tn.getDate());
        if (!title) { $('qtET').focus(); return; }
        if (!date || date < today) { qtToast('不能给过去的日期新建待办'); return; }
        qtPending.title = title; qtPending.date = date; qtPending.time = time; qtPending.hints = [];
        qtCreate();
      }
    });
    window.addEventListener('resize', () => { if (pop && pop.classList.contains('open')) qtPlace(); });
  }

  /* ---------------- 启动 ---------------- */
  (async function init() {
    if (isPanel) document.body.classList.add('panel-mode');
    if (isPreview) {
      document.body.classList.add('sb-preview');
      window.addEventListener('message', (e) => {
        if (e.source !== window.parent || e.origin !== location.origin) return;
        if (!e.data || e.data.type !== 'sb-preview' || !state) return;
        state = Object.assign({}, state, {
          darkMode: e.data.darkMode, darkFrom: e.data.darkFrom,
          darkTo: e.data.darkTo, darkThemeKey: e.data.darkThemeKey
        });
        applyEffectiveTheme();
      });
    }
    /* 主状态与备份报告互不依赖，并行读取，减少首次进入前的等待。 */
    const startup = await Promise.all([loadLastMigReport(), SB.Store.get()]);
    state = startup[1];
    applyEffectiveTheme();
    if (isPreview) window.parent.postMessage({ type: 'sb-ready' }, location.origin);      /* 整板配色先上（含深色规则），避免首屏闪白 */
    bind();
    bindQuickTodo();
    bindExportMonth();
    bindHTips();
    setupPreview();
    initCfgSide();
    const hash = location.hash || '';
    const wantConfig = !isPanel && /(^|[#&])config\b/.test(hash);
    const wantTodoPage = /(^|[#&])todo\b/.test(hash);
    const wantOt = /(^|[#&])ot\b/.test(hash);
    if (wantOt) openOtSection();
    else if (wantConfig) showView('config');
    else if (wantTodoPage) showView('todo');
    else showView('board');
    /* 先让首屏数据完成绘制，再淡出加载层，避免出现空白画面。 */
    requestAnimationFrame(() => {
      const loading = $('appLoading');
      if (loading) {
        loading.classList.add('ready');
        setTimeout(() => { try { loading.remove(); } catch (e) {} }, 220);
      }
    });
    /* 已有最近导入报告：预渲染摘要，切到备份页即可看到 */
    if (lastMigReport) {
      try { renderMigReport(lastMigReport, false); } catch (e) {}
    }

    /* 弹窗关闭时暂停秒级刷新，重新打开时恢复 */
    window.addEventListener('message', (e) => {
      const d = e && e.data;
      if (!d) return;
      if (d.type === 'shift-board-open-day') {
        /* 顶栏提醒点「查看」：切回看板并直接打开当天详情 */
        if (view !== 'board') { draft = null; showView('board'); }
        const day = Number(d.day) || new Date().getDate();
        setTimeout(() => { try { openSheet(day); } catch (e) {} }, 30);
        return;
      }
      if (d.type === 'shift-board-open-ot') {
        /* 顶栏加班提醒点「查看」：打开配置页并定位到加班明细 */
        openOtSection();
        return;
      }
      if (d.type === 'shift-board-open-todo') {
        if (view !== 'todo') { draft = null; showView('todo'); }
        return;
      }
      if (d.type === 'shift-board-pause') {
        if (timer) { clearInterval(timer); timer = null; }
      } else if (d.type === 'shift-board-resume') {
        /* 待办提醒的「查看」或面板点「待办」：直接回到待办页 */
        if (isPanel && d.view === 'todo') {
          if (view !== 'todo') { draft = null; showView('todo'); }
          tickClock();
          startTimer();
          return;
        }
        /* 若当前已在待办页，不要强行踢回看板 */
        if (isPanel && view === 'todo') {
          tickClock();
          startTimer();
          return;
        }
        /* 每次重新打开弹窗都回到看板页：上次若停在配置页，草稿一并丢弃 */
        if (isPanel && view !== 'board') {
          draft = null;      /* 丢弃配置页未保存草稿 */
          showView('board');
        } else if (isPanel && view === 'board') {
          animateProgressOnNextUpdate = true;
          updateTodayCard();
        }
        tickClock();
        startTimer();
        if (isPanel && view === 'board') {
          pushTitle();
        }
      }
    });

    startTimer();

    SB.Store.onChange((next) => {
      state = next;
      applyEffectiveTheme();
      if (view === 'config') {
        /* 外部变更时重建草稿，避免草稿与真实状态错位 */
        draft = buildDraft(state);
        savedSignature = draftSignature(draft);
        renderConfig();
      } else if (view === 'todo') {
        /* 待办页自己写库会触发回灌，这里只同步不重排，避免打断操作 */
        if (draft) draft.todos = JSON.parse(JSON.stringify(state.todos || []));
        renderTodoPage();
      } else {
        if (draft) draft.todos = JSON.parse(JSON.stringify(state.todos || []));
        renderBoard();
      }
    });
  })();
})();
