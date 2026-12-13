/* 班次看板 · 公共数据层（看板页 / 弹窗 / 配置页共用） */
(function (global) {
  'use strict';

  /* ---------- 班次默认配置 ---------- */
  const DEFAULT_SHIFTS = {
    '休':        { start: '',      end: '',      ot: false, rest: true },
    '日':        { start: '09:00', end: '18:00', ot: false },
    '日+1H':     { start: '09:00', end: '19:00', ot: true  },
    '早':        { start: '08:00', end: '17:00', ot: false },
    '早+1H':     { start: '08:00', end: '18:00', ot: true  },
    '早8:30':    { start: '08:30', end: '17:30', ot: false },
    '早8:30+1H': { start: '08:30', end: '18:30', ot: true  },
    '晚':        { start: '10:00', end: '19:00', ot: false },
    '晚+1H':     { start: '10:00', end: '20:00', ot: true  },
    '晚1':       { start: '11:00', end: '20:00', ot: false },
    '晚1+1H':    { start: '11:00', end: '21:00', ot: true  }
  };

  /* 班次名自动纠正：h / H 不分大小写；日1 = 日+1H、早1 = 早+1H */
  const SHIFT_ALIAS = { '日1': '日+1H', '早1': '早+1H' };
  function normShift(v) {
    let s = String(v == null ? '' : v).trim();
    if (!s) return s;
    s = s.replace(/＋/g, '+').replace(/h/g, 'H');
    return SHIFT_ALIAS[s] || s;
  }

  /* ---------- 整板配色 ----------
     键名 → CSS 变量（见 dashboard.html 的 :root）
     可自定义整个看板：页面、卡片、文字、今日高亮、休息日、加班、待办 */
  const DEFAULT_THEME = {
    themeAccent: '#24344d',  /* 主色调：主按钮、强调描边 */
    pageBg: '#d9e4f0',       /* 页面底色 */
    cardBg: '#ffffff',       /* 卡片底色 */
    textMain: '#1b2431',     /* 主文字 */
    textSub: '#667389',      /* 次文字 */
    todayBorder: '#3f5b86',  /* 今日高亮边框 */
    todayBg: '#f4f9fd',      /* 今日高亮底纹 */
    restBg: '#fdf6f6',       /* 休息日底色 */
    restText: '#b24a4a',     /* 休息日文字 */
    otColor: '#a1652a',      /* 加班标记 */
    todoDot: '#a1652a',      /* 待办圆点 */
    todoTodayBorder: '#b24a4a', /* 当天有待办边框 */
    todoTodayBg: '#fdf5f5',  /* 当天有待办底纹 */
    todoOverdue: '#b24a4a',  /* 已逾期待办 */
    todoUpcoming: '#3f5b86', /* 未到期待办 */
    todoDone: '#667389'      /* 已完成待办 */
  };

  /* 预设主题：偏浅、好搭配，点选即可；仍可在下方逐项微调 */
  const THEME_PRESETS = [
    /* —— 浅色系 —— */
    { key: 'mist', name: '冷灰蓝', colors: {} },
    { key: 'sky', name: '天空蓝', colors: {
      themeAccent:'#3a6ea5', pageBg:'#e4eef8', cardBg:'#ffffff', textMain:'#1a2a3c', textSub:'#6a7f96',
      todayBorder:'#4a82bc', todayBg:'#f2f7fc', restBg:'#fdf4f4', restText:'#b85a5a', otColor:'#b07a30',
      todoDot:'#4a82bc', todoTodayBorder:'#b85a5a', todoTodayBg:'#fdf6f6',
      todoOverdue:'#b85a5a', todoUpcoming:'#3a6ea5', todoDone:'#6a7f96'
    } },
    { key: 'sea', name: '青瓷', colors: {
      themeAccent:'#2f7a7a', pageBg:'#e2f0ef', cardBg:'#ffffff', textMain:'#1a3030', textSub:'#5e7d7c',
      todayBorder:'#3d9494', todayBg:'#f0f8f7', restBg:'#fdf5f2', restText:'#b56a52', otColor:'#a87830',
      todoDot:'#3d9494', todoTodayBorder:'#b56a52', todoTodayBg:'#fdf7f4',
      todoOverdue:'#b56a52', todoUpcoming:'#2f7a7a', todoDone:'#5e7d7c'
    } },
    { key: 'sage', name: '鼠尾草', colors: {
      themeAccent:'#4a7a5c', pageBg:'#e6efe8', cardBg:'#ffffff', textMain:'#1e3226', textSub:'#62806c',
      todayBorder:'#5a9270', todayBg:'#f2f8f4', restBg:'#fdf5f2', restText:'#b56a52', otColor:'#a87830',
      todoDot:'#5a9270', todoTodayBorder:'#b56a52', todoTodayBg:'#fdf7f4',
      todoOverdue:'#b56a52', todoUpcoming:'#4a7a5c', todoDone:'#62806c'
    } },
    { key: 'forest', name: '松绿', colors: {
      themeAccent:'#2d5a4a', pageBg:'#e2ebe6', cardBg:'#ffffff', textMain:'#1a2e26', textSub:'#5f7a72',
      todayBorder:'#3d7a64', todayBg:'#f0f7f4', restBg:'#fdf3f0', restText:'#a9573f', otColor:'#96702a',
      todoDot:'#3d7a64', todoTodayBorder:'#a9573f', todoTodayBg:'#fdf5f2',
      todoOverdue:'#a9573f', todoUpcoming:'#2d5a4a', todoDone:'#5f7a72'
    } },
    { key: 'lilac', name: '浅紫', colors: {
      themeAccent:'#6b5b8a', pageBg:'#ebe6f2', cardBg:'#ffffff', textMain:'#2a2436', textSub:'#7a7190',
      todayBorder:'#7e6ea0', todayBg:'#f6f3fa', restBg:'#fdf4f4', restText:'#b85a5a', otColor:'#a87830',
      todoDot:'#7e6ea0', todoTodayBorder:'#b85a5a', todoTodayBg:'#fdf6f6',
      todoOverdue:'#b85a5a', todoUpcoming:'#6b5b8a', todoDone:'#7a7190'
    } },
    { key: 'rose', name: '雾粉', colors: {
      themeAccent:'#a05c6e', pageBg:'#f3e8ec', cardBg:'#ffffff', textMain:'#322028', textSub:'#8a6a74',
      todayBorder:'#b06e80', todayBg:'#faf3f5', restBg:'#fdf2f0', restText:'#b05050', otColor:'#a87830',
      todoDot:'#b06e80', todoTodayBorder:'#b05050', todoTodayBg:'#fdf5f3',
      todoOverdue:'#b05050', todoUpcoming:'#a05c6e', todoDone:'#8a6a74'
    } },
    { key: 'peach', name: '蜜桃', colors: {
      themeAccent:'#b06a4a', pageBg:'#f5ebe3', cardBg:'#fffdfb', textMain:'#32241c', textSub:'#8a7060',
      todayBorder:'#c07e5c', todayBg:'#faf5f0', restBg:'#fdf3f0', restText:'#b05050', otColor:'#a07030',
      todoDot:'#c07e5c', todoTodayBorder:'#b05050', todoTodayBg:'#fdf6f3',
      todoOverdue:'#b05050', todoUpcoming:'#b06a4a', todoDone:'#8a7060'
    } },
    { key: 'sand', name: '暖沙', colors: {
      themeAccent:'#8a6a40', pageBg:'#f0e9dc', cardBg:'#fffdf8', textMain:'#2e2618', textSub:'#7d6e58',
      todayBorder:'#a08050', todayBg:'#faf6ee', restBg:'#fbeeea', restText:'#a94f38', otColor:'#9a7030',
      todoDot:'#a08050', todoTodayBorder:'#a94f38', todoTodayBg:'#fdf4f0',
      todoOverdue:'#a94f38', todoUpcoming:'#8a6a40', todoDone:'#7d6e58'
    } },
    { key: 'warm', name: '暖褐', colors: {
      themeAccent:'#6b4e38', pageBg:'#ebe2d6', cardBg:'#fffdfa', textMain:'#2b1f16', textSub:'#7d6a58',
      todayBorder:'#8a6a4e', todayBg:'#faf5ef', restBg:'#fbeeea', restText:'#a94f38', otColor:'#a1652a',
      todoDot:'#8a6a4e', todoTodayBorder:'#a94f38', todoTodayBg:'#fdf4f0',
      todoOverdue:'#a94f38', todoUpcoming:'#6b4e38', todoDone:'#7d6a58'
    } },
    { key: 'slate', name: '石灰', colors: {
      themeAccent:'#5a6570', pageBg:'#e6e9ed', cardBg:'#ffffff', textMain:'#1e242a', textSub:'#6b7480',
      todayBorder:'#6e7a86', todayBg:'#f2f4f6', restBg:'#fbf2f2', restText:'#a63f3f', otColor:'#8a6320',
      todoDot:'#6e7a86', todoTodayBorder:'#a63f3f', todoTodayBg:'#fdf4f4',
      todoOverdue:'#a63f3f', todoUpcoming:'#5a6570', todoDone:'#6b7480'
    } },
    { key: 'ink', name: '墨灰', colors: {
      themeAccent:'#3a424c', pageBg:'#e0e4e8', cardBg:'#ffffff', textMain:'#16191d', textSub:'#6b7480',
      todayBorder:'#525c68', todayBg:'#f1f4f8', restBg:'#fbf2f2', restText:'#a63f3f', otColor:'#8a6320',
      todoDot:'#525c68', todoTodayBorder:'#a63f3f', todoTodayBg:'#fdf4f4',
      todoOverdue:'#a63f3f', todoUpcoming:'#3a424c', todoDone:'#6b7480'
    } },
    /* —— 深色系（少量，不刺眼） —— */
    { key: 'dusk', name: '暮蓝', colors: {
      themeAccent:'#6a8ab8', pageBg:'#1e2630', cardBg:'#2a3340', textMain:'#e6edf5', textSub:'#9aa8ba',
      todayBorder:'#7e9ec8', todayBg:'#323c4a', restBg:'#342e30', restText:'#d4a0a0', otColor:'#d0a86a',
      todoDot:'#d0a86a', todoTodayBorder:'#d4a0a0', todoTodayBg:'#342e30',
      todoOverdue:'#d4a0a0', todoUpcoming:'#8aa8d0', todoDone:'#9aa8ba'
    } },
    { key: 'night', name: '深夜', colors: {
      themeAccent:'#9DBCE3', pageBg:'#121418', cardBg:'#1B1E24', textMain:'#E6E8EC', textSub:'#A3AAB6',
      todayBorder:'#8FB2DE', todayBg:'#252931', restBg:'#2A2225', restText:'#EBA5A5', otColor:'#E6BC85',
      todoDot:'#E6BC85', todoTodayBorder:'#EBA5A5', todoTodayBg:'#2A2225',
      todoOverdue:'#EBA5A5', todoUpcoming:'#9DBCE3', todoDone:'#A3AAB6'
    } },
    { key: 'moss', name: '夜松', colors: {
      themeAccent:'#5a8a70', pageBg:'#1a2420', cardBg:'#24302a', textMain:'#e4efe8', textSub:'#94a89c',
      todayBorder:'#6e9e84', todayBg:'#2c3a32', restBg:'#322a28', restText:'#d4a090', otColor:'#c8a060',
      todoDot:'#c8a060', todoTodayBorder:'#d4a090', todoTodayBg:'#322a28',
      todoOverdue:'#d4a090', todoUpcoming:'#7eb098', todoDone:'#94a89c'
    } }
  ];

  /* 配色项元信息（配置页展示用） */
  const THEME_META = {
    base: {
      title: '基础',
      items: {
        themeAccent: { label:'主色调', hint:'主按钮、强调描边' },
        pageBg: { label:'页面底色', hint:'看板整体背景' },
        cardBg: { label:'卡片底色', hint:'今日卡片、日期块' },
        textMain: { label:'主文字', hint:'标题与主要数值' },
        textSub: { label:'次文字', hint:'说明、标签、备注' }
      }
    },
    state: {
      title: '状态色',
      items: {
        todayBorder: { label:'今日高亮 · 边框', hint:'今天日期块描边' },
        todayBg: { label:'今日高亮 · 底纹', hint:'今天日期块底色' },
        restBg: { label:'休息日 · 底色', hint:'休息日日期块' },
        restText: { label:'休息日 · 文字', hint:'「休」字颜色' },
        otColor: { label:'加班标记', hint:'加班角标、就餐提醒标记' }
      }
    },
    todo: {
      title: '待办',
      items: {
        todoDot: { label:'待办圆点', hint:'日期块右上角圆点' },
        todoTodayBorder: { label:'当天有待办 · 边框', hint:'今天有未完成待办时' },
        todoTodayBg: { label:'当天有待办 · 底纹', hint:'日期块淡底色' },
        todoOverdue: { label:'已逾期待办', hint:'超过时间未完成' },
        todoUpcoming: { label:'未到期待办', hint:'还没到时间' },
        todoDone: { label:'已完成待办', hint:'已勾选完成' }
      }
    }
  };

  const DEFAULT_MEALS = [
    '无', '11:00-12:00', '12:00-13:00', '13:00-14:00',
    '14:00-15:00', '15:00-16:00', '16:00-17:00'
  ];

  /* ---------- 提醒文案模板（v1.7.0） ----------
     可用变量：
       待办：{count} 待办数 / {first} 首条待办 / {time} 截止时间 / {remain} 剩余 / {date} 日期
       就餐：{mealTime} 开餐时间 / {advance} 提前分钟 / {mealRange} 就餐时段 / {date} 日期
     没有匹配到变量的 {xxx} 会被自动清掉 */
  const DEFAULT_TEMPLATES = {
    todoDueTitle: '待办提醒 · {after}',
    todoDueSub: '{title} · {time} 截止',
    todoDailyTitle: '待办提醒 · 今天有{countCn}个待办',
    todoDailySub: '',
    mealTitle: '就餐提醒 · 距离今天 {mealTime} 就餐还有 {advance} 分钟',
    mealSub: '',
    otTitle: '加班登记提醒',
    otSub: '{dateLabel} {startText} - {endText}',
    otGo: '去查看',
    todoGo: '查看',
    mealGo: '',
    know: '知道了'
  };

  /* 醒目字段：这些占位符的值会加粗并染色 */
  const HIGHLIGHT_KEYS = {
    todoDueTitle: ['after', 'time', 'count'],
    todoDueSub: ['time', 'title'],
    todoDailyTitle: ['countCn'],
    todoDailySub: ['time'],
    mealTitle: ['mealTime', 'advance'],
    mealSub: ['mealRange'],
    otTitle: [],
    otSub: ['dateLabel', 'startText', 'endText']
  };

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  /* 收尾清理：去掉空占位留下的多余分隔符 */
  function tidyTpl(s) {
    return String(s)
      .replace(/\{[a-zA-Z][a-zA-Z0-9]*\}/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/^[\s·‧・|｜,，、\-–—]+/, '')
      .replace(/[\s·‧・|｜,，、\-–—]+$/, '')
      .replace(/([·‧・|｜])(\s*[·‧・|｜])+/g, '$1')
      .replace(/([·‧・])\s*$/, '')
      .replace(/^\s*([·‧・])\s*/, '')
      .trim();
  }

  /* 模板填充（纯文本）：替换 {key}，清掉剩余未知占位符 */
  function fillTemplate(tpl, vars) {
    let s = String(tpl == null ? '' : tpl);
    const map = vars || {};
    Object.keys(map).forEach((k) => {
      s = s.split('{' + k + '}').join(String(map[k] == null ? '' : map[k]));
    });
    return tidyTpl(s);
  }

  /* 模板填充（含醒目）：命中 hiKeys 的值包一层 <b class="hi">，其余原样转义 */
  function fillTemplateHtml(tpl, vars, hiKeys) {
    let s = escHtml(tpl);
    const map = vars || {};
    const hi = hiKeys || [];
    Object.keys(map).forEach((k) => {
      const val = map[k] == null ? '' : String(map[k]);
      const rep = hi.indexOf(k) >= 0
        ? '<b class="hi">' + escHtml(val) + '</b>'
        : escHtml(val);
      s = s.split('{' + k + '}').join(rep);
    });
    return tidyTpl(s);
  }

  /* 取模板：state 里有自定义值就用，否则用默认 */
  function tplOf(state, key) {
    const v = state && state[key];
    return (typeof v === 'string' && v.trim()) ? v : (DEFAULT_TEMPLATES[key] || '');
  }

  /* 距到期的口语化说法：x分钟后 / 已到时间 */
  function fmtAfter(ms, nowMs) {
    const diff = Number(ms) - (nowMs || Date.now());
    if (!isFinite(diff)) return '';
    if (diff <= 0) return '已到时间';
    const min = Math.ceil(diff / 60000);
    if (min < 60) return min + '分钟后';
    const h = Math.floor(min / 60), r = min % 60;
    return h + '小时后' + (r ? ' ' + r + ' 分' : '');
  }

  /* 1 → 一、2 → 两 …… 用于「今天有一个待办」这类中文文案 */
  const CN_NUM = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];
  function cnNum(n) {
    const v = Number(n);
    if (!isFinite(v) || v < 0) return '';
    if (v <= 10) return CN_NUM[v];
    return String(v);
  }

  /* 是否合法 HH:MM（0-23 / 0-59） */
  function isHM(v) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(v == null ? '' : v).trim());
    return !!m && Number(m[1]) <= 23 && Number(m[2]) <= 59;
  }

  /* 'H:MM' → 'HH:MM'；非法/空值 → '' */
  function hmText(v) {
    return isHM(v) ? (function () {
      const m = /^(\d{1,2}):(\d{2})$/.exec(String(v).trim());
      return pad(Number(m[1])) + ':' + m[2];
    })() : '';
  }

  const DEFAULT_STATE = {
    version: 2,
    enabled: true,
    person: '',
    month: '',          /* 用户手动固定的月份，形如 2026-11；空 = 跟随本月 */
    monthStamp: '',     /* 固定月份时所在的本月，跨月后自动失效 */
    showCountdown: true,   /* 今日区是否显示下班倒计时 */
    showNextRest: true,    /* 今日区是否显示距下次休息 */
    /* todos = [ { id, title, note, dueAt(ms, 0=无期限), done(bool), doneAt, createdAt, notifiedAt } ] */
    todos: [],
    todoNotify: true,      /* 到点是否弹系统通知 */
    entryBadge: true,      /* 工作台「班次看板」按钮右上角是否显示待办数角标 */
    todoAdvance: 10,       /* 待办提前多少分钟提醒（0 = 到点才提醒） */
    /* v1.7.0：每日待办汇总提醒（每天固定时点 / 首次打开系统时提醒今天的待办数） */
    dailyTodoOn: true,     /* 是否开启每日待办提醒 */
    dailyTodoMode: 'time', /* time = 每天固定时点；first = 当天首次打开系统时 */
    dailyTodoAt: '09:00',  /* 固定时点（HH:MM） */
    dailyTodoDone: {},     /* 已提醒日期记录 { 'YYYY-MM-DD': ts }，避免同一天重复 */
    mealNotify: true,      /* 就餐前是否提醒 */
    mealAdvance: 10,       /* 就餐提醒提前分钟数 */
    /* v2.0.0：加班登记提醒（加班次日固定时点提醒去后台登记） */
    otNotify: true,          /* 是否开启加班登记提醒 */
    otNextDayAt: '09:00',    /* 次日提醒时点 */
    otHours: 1,              /* 加班时长（小时，用于算时间范围） */
    otLookback: 30,          /* 未登记最多回溯几天（0 = 不限）v2.0.23 */
    otKeyword: 'IQR48731491',/* 登记页 inMessageText / 工号 */
    otBase: 'https://im-m.tuhu.cn/admin_gray//#/historyMessage/historyMessageList',
    otOverrides: {},         /* 自动识别的加班：人工改过的时间 { 'YYYY-MM-DD': {start,end,note} } */
    otIgnored: {},           /* 自动识别的加班：人工忽略 { 'YYYY-MM-DD': ts } */
    otDone: {},              /* 已提醒的加班日 { 'YYYY-MM-DD': ts }（旧版遗留） */
    otRegistered: {},        /* v2.0.23：已登记的加班日 { 'YYYY-MM-DD': ts }，已登记不再提醒 */
    otNotifiedDay: '',       /* v2.0.23：后台系统通知最近一次发出的日期，每天最多一次 */
    /* v1.7.0：提醒文案模板（可在配置里改，支持占位符） */
    tplTodoDueTitle: DEFAULT_TEMPLATES.todoDueTitle,
    tplTodoDueSub: DEFAULT_TEMPLATES.todoDueSub,
    tplTodoDailyTitle: DEFAULT_TEMPLATES.todoDailyTitle,
    tplTodoDailySub: DEFAULT_TEMPLATES.todoDailySub,
    tplMealTitle: DEFAULT_TEMPLATES.mealTitle,
    tplMealSub: DEFAULT_TEMPLATES.mealSub,
    tplOtTitle: DEFAULT_TEMPLATES.otTitle,
    tplOtSub: DEFAULT_TEMPLATES.otSub,
    tplOtGo: DEFAULT_TEMPLATES.otGo,
    tplTodoGo: DEFAULT_TEMPLATES.todoGo,
    tplMealGo: DEFAULT_TEMPLATES.mealGo,
    tplKnow: DEFAULT_TEMPLATES.know,
    /* theme = 整板配色（日间），键名与 CSS 变量对应 */
    theme: null,
    /* customThemes = 用户自建主题 [ { id, name, colors: {16 项} } ]（v1.8.2） */
    customThemes: [],
    activeThemeName: '',
    /* v2.0.30：深色模式（与日间 theme 独立；看板按规则自动切） */
    darkMode: 'off',       /* off | always | schedule */
    darkFrom: '18:00',     /* 定时开始 HH:MM */
    darkTo: '07:00',       /* 定时结束 HH:MM（可跨午夜） */
    darkThemeKey: 'night', /* 深色预设：dusk | night | moss */
    /* 提醒胶囊在工作台顶栏里的位置（百分比，50 = 正中）v1.8.3 */
    pillAlign: 50,
    pillTop: 50,
    /* fired = 已提醒记录（键 → 时间戳），避免重复弹 */
    fired: {},
    /* pillDismissed = 顶栏提醒胶囊被手动关闭的记录（键含日期），避免重复弹 */
    pillDismissed: {},
    mealOptions: DEFAULT_MEALS.slice(),
    shifts: JSON.parse(JSON.stringify(DEFAULT_SHIFTS)),
    /* months = { '2026-11': { people: { 姓名: [ {date, shift, meal} ] }, original: 同上 } } */
    months: {},
    source: null,       /* { fileName, importedAt } */
    log: []
  };

  /* ---------- 存储（chrome.storage.local，本地预览降级 localStorage） ---------- */
  const LS_KEY = 'shift_board_state_v1';
  const hasChrome = !!(global.chrome && chrome.storage && chrome.storage.local);

  function readLocal() {
    try {
      const raw = global.localStorage.getItem(LS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function writeLocal(v) {
    try { global.localStorage.setItem(LS_KEY, JSON.stringify(v)); } catch (e) {}
  }

  const Store = {
    async get() {
      if (hasChrome) {
        const res = await chrome.storage.local.get(LS_KEY);
        return normalize(res && res[LS_KEY]);
      }
      return normalize(readLocal());
    },
    async set(patch) {
      const cur = await Store.get();
      const next = Object.assign({}, cur, patch);
      if (hasChrome) await chrome.storage.local.set({ [LS_KEY]: next });
      else writeLocal(next);
      return next;
    },
    async reset() {
      if (hasChrome) await chrome.storage.local.remove(LS_KEY);
      else writeLocal(null);
      return normalize(null);
    },
    /* 整包替换（导入备份用） */
    async replaceAll(raw) {
      const next = normalize(raw);
      if (hasChrome) await chrome.storage.local.set({ [LS_KEY]: next });
      else writeLocal(next);
      return next;
    },
    onChange(cb) {
      if (hasChrome && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'local' && changes[LS_KEY]) cb(normalize(changes[LS_KEY].newValue));
        });
      }
    }
  };

  /* 一套配色校验：缺项用默认补，非法值丢弃 */
  function validateTheme(raw) {
    const out = {};
    Object.keys(DEFAULT_THEME).forEach((k) => {
      const v = raw && raw[k];
      out[k] = (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) ? v : DEFAULT_THEME[k];
    });
    return out;
  }

  /* 自定义主题 id */
  function themeId() {
    return 'th_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  /* ---------- 状态规整 + 旧版本迁移 ---------- */
  function normalize(raw) {
    const base = JSON.parse(JSON.stringify(DEFAULT_STATE));
    if (!raw || typeof raw !== 'object') return base;

    const out = Object.assign(base, raw);
    /* 只保留当前版本认识的字段，旧版本遗留的垃圾字段不再写入存储 */
    Object.keys(out).forEach((k) => { if (!Object.prototype.hasOwnProperty.call(base, k)) delete out[k]; });
    delete out.otList;
    if (!out.shifts || typeof out.shifts !== 'object' || !Object.keys(out.shifts).length) {
      out.shifts = JSON.parse(JSON.stringify(DEFAULT_SHIFTS));
    }
    if (!Array.isArray(out.mealOptions) || !out.mealOptions.length) {
      out.mealOptions = DEFAULT_MEALS.slice();
    }
    if (!Array.isArray(out.log)) out.log = [];
    /* 整板配色：缺项用默认补齐，非法值丢弃 */
    out.theme = validateTheme(out.theme);

    /* 深色模式 */
    const dm = String(out.darkMode || 'off');
    out.darkMode = (dm === 'always' || dm === 'schedule') ? dm : 'off';
    out.darkFrom = isHM(out.darkFrom) ? hmText(out.darkFrom) : '18:00';
    out.darkTo = isHM(out.darkTo) ? hmText(out.darkTo) : '07:00';
    const dtk = String(out.darkThemeKey || 'night');
    out.darkThemeKey = (dtk === 'dusk' || dtk === 'moss' || dtk === 'night') ? dtk : 'night';

    /* 自定义主题：逐项校验，最多 30 套，名字去重 */
    if (!Array.isArray(out.customThemes)) out.customThemes = [];
    const seen = {};
    out.customThemes = out.customThemes
      .filter((t) => t && typeof t === 'object')
      .map((t) => ({
        id: String(t.id || ''),
        name: String(t.name || '').trim().slice(0, 30),
        colors: validateTheme(t.colors)
      }))
      .filter((t) => {
        if (!t.name) return false;
        if (seen[t.name]) return false;
        seen[t.name] = 1;
        return true;
      })
      .slice(0, 30);

    /* 就餐提醒 */
    out.mealNotify = out.mealNotify !== false;
    const adv = Number(out.mealAdvance);
    out.mealAdvance = (adv > 0 && adv <= 180) ? adv : 10;
    const tadv = Number(out.todoAdvance);
    out.todoAdvance = (tadv >= 0 && tadv <= 180) ? tadv : 10;

    /* 提醒位置：0-100 的百分比 */
    const pa = Number(out.pillAlign);
    out.pillAlign = (isFinite(pa) && pa >= 0 && pa <= 100) ? Math.round(pa) : 50;
    const pt = Number(out.pillTop);
    out.pillTop = (isFinite(pt) && pt >= 0 && pt <= 100) ? Math.round(pt) : 50;

    /* 加班登记提醒 */
    out.otNotify = out.otNotify !== false;
    out.otNextDayAt = isHM(out.otNextDayAt) ? hmText(out.otNextDayAt) : '09:00';
    const oh = Number(out.otHours);
    out.otHours = (oh > 0 && oh <= 12) ? Math.round(oh * 10) / 10 : 1;
    /* v2.0.23：回溯天数 0（不限）/ 7 / 14 / 30；旧版 1–6 天一律升为 7 天 */
    const ol = Number(out.otLookback);
    out.otLookback = (ol === 0) ? 0 : (ol === 14) ? 14 : (ol >= 1 && ol <= 13) ? 7 : 30;
    out.otKeyword = String(out.otKeyword == null ? '' : out.otKeyword).trim().slice(0, 64) || 'IQR48731491';
    out.otBase = String(out.otBase == null ? '' : out.otBase).trim() ||
      'https://im-m.tuhu.cn/admin_gray//#/historyMessage/historyMessageList';
    /* 已下线的 otList（v2.0.x 手工加班记录）不再保留 */
    delete out.otList;
    if (!out.otOverrides || typeof out.otOverrides !== 'object') out.otOverrides = {};
    (function () {
      const src = out.otOverrides;
      const next = {};
      Object.keys(src).forEach((k) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
        const v = src[k] || {};
        if (!isHM(v.start) && !isHM(v.end) && !v.note) return;
        next[k] = {
          start: isHM(v.start) ? hmText(v.start) : '',
          end: isHM(v.end) ? hmText(v.end) : '',
          note: String(v.note || '').slice(0, 200)
        };
      });
      out.otOverrides = next;
    })();
    if (!out.otIgnored || typeof out.otIgnored !== 'object') out.otIgnored = {};
    (function () {
      const keep = Date.now() - 90 * 86400000;
      Object.keys(out.otIgnored).forEach((k) => {
        if (Number(out.otIgnored[k]) < keep) delete out.otIgnored[k];
      });
    })();
    if (!out.otRegistered || typeof out.otRegistered !== 'object' || Array.isArray(out.otRegistered)) out.otRegistered = {};
    (function () {
      const keep = Date.now() - 400 * 86400000;
      Object.keys(out.otRegistered).forEach((k) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !(Number(out.otRegistered[k]) > keep)) delete out.otRegistered[k];
      });
    })();
    out.otNotifiedDay = /^\d{4}-\d{2}-\d{2}$/.test(String(out.otNotifiedDay || '')) ? String(out.otNotifiedDay) : '';
    if (!out.otDone || typeof out.otDone !== 'object') out.otDone = {};
    (function () {
      const keep = Date.now() - 30 * 86400000;
      Object.keys(out.otDone).forEach((k) => {
        if (Number(out.otDone[k]) < keep) delete out.otDone[k];
      });
    })();

    /* 每日待办提醒 */
    out.dailyTodoOn = out.dailyTodoOn !== false;
    out.dailyTodoMode = out.dailyTodoMode === 'first' ? 'first' : 'time';
    out.dailyTodoAt = isHM(out.dailyTodoAt) ? hmText(out.dailyTodoAt) : '09:00';
    if (!out.dailyTodoDone || typeof out.dailyTodoDone !== 'object') out.dailyTodoDone = {};
    /* 只保留最近 7 天 */
    (function () {
      const keep = Date.now() - 7 * 86400000;
      Object.keys(out.dailyTodoDone).forEach((k) => {
        if (Number(out.dailyTodoDone[k]) < keep) delete out.dailyTodoDone[k];
      });
    })();

    /* 提醒文案模板：空值回落到默认 */
    Object.keys(DEFAULT_TEMPLATES).forEach((k) => {
      const key = 'tpl' + k.charAt(0).toUpperCase() + k.slice(1);
      const v = out[key];
      out[key] = (typeof v === 'string' && v.trim()) ? v : DEFAULT_TEMPLATES[k];
    });

    if (!out.fired || typeof out.fired !== 'object') out.fired = {};
    if (!out.pillDismissed || typeof out.pillDismissed !== 'object') out.pillDismissed = {};
    if (!Array.isArray(out.todos)) out.todos = [];
    out.todos = out.todos
      .filter((t) => t && typeof t === 'object')
      .map((t) => {
        /* 新结构：date(YYYY-MM-DD) + time(HH:MM)；兼容器旧数据 dueAt */
        let date = typeof t.date === 'string' ? t.date.trim() : '';
        let time = typeof t.time === 'string' ? t.time.trim() : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) && Number(t.dueAt) > 0) {
          const d = new Date(Number(t.dueAt));
          date = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
          time = pad(d.getHours()) + ':' + pad(d.getMinutes());
        }
        if (time && !/^\d{1,2}:\d{2}$/.test(time)) time = '';
        if (time) {
          const tm = /^(\d{1,2}):(\d{2})$/.exec(time);
          time = pad(Number(tm[1])) + ':' + tm[2];
        }
        /* v2.0.0：重复规则 */
        const rt = ['daily', 'weekly', 'monthly'].indexOf(t.repeatType) >= 0 ? t.repeatType : 'none';
        const wd = Number(t.repeatWeekday);
        const md = Number(t.repeatMonthday);
        return {
          id: String(t.id || ''),
          title: String(t.title || '').slice(0, 200),
          note: String(t.note || '').slice(0, 1000),
          date: date,
          repeatType: rt,
          repeatWeekday: (wd >= 0 && wd <= 6) ? wd : 1,
          repeatMonthday: (md >= 1 && md <= 31) ? md : 1,
          time: time,
          done: !!t.done,
          doneAt: Number(t.doneAt) || 0,
          doing: !!t.doing,           /* AI 在做（手工标记，不提醒） */
          archived: !!t.archived,     /* 已作废：不提醒、不计入待处理 */
          createdAt: Number(t.createdAt) || 0,
          notifiedAt: Number(t.notifiedAt) || 0,
          /* 图片：压缩后的 dataURL，最多 4 张 */
          images: (Array.isArray(t.images) ? t.images : [])
            .filter((x) => typeof x === 'string' && /^data:image\/(jpeg|png|webp|gif);base64,/.test(x) && x.length < 1500000)
            .slice(0, 4)
        };
      })
      .filter((t) => t.id && t.title);
    if (!out.months || typeof out.months !== 'object') out.months = {};

    /* v1（单月 schedule）→ v2（多月 months） */
    if (raw.schedule && raw.schedule.month) {
      const key = raw.schedule.month;
      if (!out.months[key]) {
        out.months[key] = {
          people: raw.schedule.people || {},
          original: raw.schedule.original || raw.schedule.people || {}
        };
      }
      if (raw.schedule.source) out.source = raw.schedule.source;
      if (!out.month) out.month = key;
    }
    delete out.schedule;

    /* 清理空月份 */
    Object.keys(out.months).forEach((k) => {
      const m = out.months[k];
      if (!m || !m.people || !Object.keys(m.people).length) delete out.months[k];
      else if (!m.original) m.original = JSON.parse(JSON.stringify(m.people));
    });
    /* 班次名统一纠正（日1→日+1H、早1→早+1H、h→H），已保存的数据也一并带过来 */
    Object.keys(out.months).forEach((k) => {
      ['people', 'original'].forEach((f) => {
        const grp = out.months[k] && out.months[k][f];
        if (!grp || typeof grp !== 'object') return;
        Object.keys(grp).forEach((n) => {
          if (!Array.isArray(grp[n])) return;
          grp[n].forEach((d) => { if (d && typeof d.shift === 'string') d.shift = normShift(d.shift); });
        });
      });
    });
    /* 班次配置里旧的「日1 / 早1」：已有对应的「+1H」班次就去掉，避免重复 */
    if (out.shifts) {
      Object.keys(SHIFT_ALIAS).forEach((k) => {
        if (out.shifts[k] && out.shifts[SHIFT_ALIAS[k]]) delete out.shifts[k];
      });
    }

    if (out.month && !out.months[out.month]) { out.month = ''; out.monthStamp = ''; }
    if (!out.month) out.monthStamp = '';
    return out;
  }

  /* ---------- 文本 / 日期工具 ---------- */
  const WEEK_LABEL = ['日', '一', '二', '三', '四', '五', '六'];
  function pad(n) { return String(n).padStart(2, '0'); }
  function weekLabel(d) { return WEEK_LABEL[d]; }
  function monthKey(year, month /*1-12*/) { return year + '-' + pad(month); }
  function parseMonthKey(key) {
    const m = /^(\d{4})-(\d{1,2})$/.exec(String(key || ''));
    if (!m) return null;
    return { year: Number(m[1]), month: Number(m[2]) };
  }
  function monthLabel(key) {
    const p = parseMonthKey(key);
    return p ? p.year + '年' + p.month + '月' : String(key || '');
  }
  function daysInMonth(year, month) { return new Date(year, month, 0).getDate(); }
  function parseHM(str) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || '').trim());
    if (!m) return null;
    return Number(m[1]) * 3600 + Number(m[2]) * 60;
  }
  function tsLabel(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  /* 去掉所有空白（含全角空格、制表符） */
  function stripSpace(s) {
    return String(s == null ? '' : s).replace(/[\s\u3000]+/g, '');
  }
  function normText(s) {
    return String(s == null ? '' : s)
      .replace(/[\u3000]/g, ' ')
      .replace(/[：]/g, ':')
      .replace(/[～~—–]/g, '-')
      .trim();
  }

  /* 把任意来源的日期统一成「本地 0 点」的 Date，避免时区导致 getDate() 差一天。
   * 兼容：Excel 日期单元格、Excel 序列号、'2026-11-01' / '2026/11/1' / '2026年11月1日' */
  function serialToDate(v) {
    const localYMD = (y, m, d) => {
      if (!y || !m || !d) return null;
      const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
      return isNaN(dt.getTime()) ? null : dt;
    };
    if (v instanceof Date && !isNaN(v.getTime())) {
      /* SheetJS / Excel：用时区偏移拉回「表格里写的那一天」 */
      const shifted = new Date(v.getTime() + v.getTimezoneOffset() * 60000);
      return localYMD(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
    }
    if (typeof v === 'number' && isFinite(v) && v > 20000 && v < 80000) {
      const utc = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
      return localYMD(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
    }
    if (typeof v === 'string') {
      const t = v.trim();
      if (!t) return null;
      if (/^\d{5}$/.test(t)) {
        const n = Number(t);
        if (n > 20000 && n < 80000) {
          const utc = new Date(Date.UTC(1899, 11, 30) + n * 86400000);
          return localYMD(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
        }
      }
      const m = /^(\d{4})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})/.exec(t);
      if (m) return localYMD(Number(m[1]), Number(m[2]), Number(m[3]));
    }
    return null;
  }

  /* ---------- 排班表解析 ---------- */
  const HEADER_WORDS = /^(姓名|名字|人员|员工|日期|班次|备注|序号)$/;

  /**
   * 解析排班工作簿，支持：
   *  - 一个文件多个 sheet（多个月份），如「10月」「11月」
   *  - 两行表头（「日期」行 + 「姓名」行）或单行表头（「姓名」+ 序列号日期）
   *  - 排班块 + 就餐块（块标记含「就餐」）
   *  - 人员之间的空行、表头里的星期行
   * @returns { months: { '2026-11': { people: { 姓名: [{date,shift,meal}] } } }, monthKeys:[], warned:[] }
   */
  function parseWorkbook(arrayBuffer, XLSX, shiftKeys) {
    const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: true });
    const months = {};
    const warned = [];
    let anyData = false;

    function bucket(key) {
      if (!months[key]) months[key] = { people: {} };
      return months[key];
    }
    function push(key, name, day, field, value) {
      const b = bucket(key);
      if (!b.people[name]) b.people[name] = {};
      const rec = b.people[name][day] || (b.people[name][day] = { date: day });
      rec[field] = value;
    }

    wb.SheetNames.forEach((sheetName) => {
      const ws = wb.Sheets[sheetName];
      if (!ws) return;
      const rows = XLSX.utils.sheet_to_json(ws, {
        header: 1, raw: true, defval: null, blankrows: true
      });
      if (!rows || !rows.length) return;

      /* 1) 找出日期列：取「含日期单元格最多」的那一行 */
      let colDate = null;
      let bestCount = 0;
      rows.forEach((row) => {
        if (!row || !row.length) return;
        const map = {};
        let cnt = 0;
        for (let ci = 1; ci < row.length; ci++) {
          const d = serialToDate(row[ci]);
          if (d) { map[ci] = d; cnt++; }
        }
        if (cnt > bestCount) { bestCount = cnt; colDate = map; }
      });

      /* sheet 名里的「10月」用作无日期时的兜底 */
      const nameMonth = (function () {
        const m = /(\d{1,2})\s*月/.exec(String(sheetName || ''));
        if (!m) return null;
        const now = new Date();
        const mon = Number(m[1]);
        if (mon < 1 || mon > 12) return null;
        /* 没有年份就取当前年；若该月已过去很久，则视为下一年 */
        let year = now.getFullYear();
        if (mon < now.getMonth() + 1 - 6) year += 1;
        return monthKey(year, mon);
      })();

      if (!colDate || bestCount < 2) {
        /* 极端：整表没有可识别日期，但有 sheet 名月份 + 人员行？不做猜测，跳过并提示 */
        if (/\d{1,2}\s*月/.test(String(sheetName || ''))) {
          warned.push('工作表「' + sheetName + '」没找到日期表头，已跳过。');
        }
        return;
      }

      /* 2) 逐行读取人员数据，按块区分「班次」「就餐」 */
      let blockType = 'shift';
      const minFilled = Math.max(1, Math.floor(bestCount * 0.3));

      rows.forEach((row) => {
        if (!row || !row.length) return;
        const firstRaw = row[0];
        const firstText = typeof firstRaw === 'string' ? normText(firstRaw) : '';

        if (firstText && firstText.indexOf('就餐') >= 0) { blockType = 'meal'; return; }
        if (firstText && HEADER_WORDS.test(stripSpace(firstText))) return;
        if (firstText && /^(日期|星期|周[一二三四五六日天])$/.test(stripSpace(firstText))) return;
        if (!firstText) return;

        /* 收集这一行在日期列上的值 */
        const cells = [];
        Object.keys(colDate).forEach((ciS) => {
          const ci = Number(ciS);
          const v = row[ci];
          if (v == null) return;
          const txt = normText(v);
          if (!txt) return;
          cells.push([colDate[ci], txt]);
        });
        if (cells.length < minFilled) return; /* 标题行 / 说明行，不当人员 */

        const name = stripSpace(firstText) || firstText;
        anyData = true;

        cells.forEach(([dt, txt]) => {
          const key = monthKey(dt.getFullYear(), dt.getMonth() + 1) || nameMonth;
          if (!key) return;
          const day = dt.getDate();
          if (blockType === 'shift') {
            push(key, name, day, 'shift', canonShift(txt, shiftKeys));
          } else {
            push(key, name, day, 'meal', canonMeal(txt));
          }
        });
      });
    });

    if (!anyData) {
      throw new Error('没有在表格里找到可识别的排班数据（需要「姓名 + 日期」列结构）。');
    }

    /* 3) 整理：排序 + 补齐 meal 字段 */
    const monthKeys = Object.keys(months).sort();
    monthKeys.forEach((key) => {
      const b = months[key];
      Object.keys(b.people).forEach((name) => {
        const map = b.people[name];
        b.people[name] = Object.keys(map)
          .map((k) => map[k])
          .filter((rec) => rec.shift || rec.meal)
          .sort((a, b2) => a.date - b2.date)
          .map((rec) => {
            const shift = rec.shift || '';
            const rest = shift === '休';
            let meal = rec.meal || '无';
            if (rest || !meal || /^休$/.test(meal)) meal = '无';
            return { date: rec.date, shift: shift, meal: meal };
          });
      });
      if (!Object.keys(b.people).length) delete months[key];
    });

    const keys = Object.keys(months).sort();
    if (!keys.length) throw new Error('识别到表格结构，但没有任何有效的人员班次。');
    return { months, monthKeys: keys, warned };
  }

  /* 班次名归一：去空格 / 忽略大小写 / 全角转半角 */
  function canonShift(raw, shiftKeys) {
    const text = normText(raw);
    if (!text) return '';
    const keys = (shiftKeys && shiftKeys.length ? shiftKeys : Object.keys(DEFAULT_SHIFTS));
    if (keys.indexOf(text) >= 0) return text;

    const squash = stripSpace(text).toLowerCase();
    for (let i = 0; i < keys.length; i++) {
      if (stripSpace(keys[i]).toLowerCase() === squash) return keys[i];
    }
    /* 「休」的各种写法 */
    if (/^(休|休息|休班|休息日|休$)/.test(squash)) return keys.indexOf('休') >= 0 ? '休' : text;
    return text; /* 未知班次原样保留，日历上照常显示 */
  }

  function canonMeal(raw) {
    const t = normText(raw);
    if (!t) return '无';
    const squash = stripSpace(t);
    if (/^(休|休息|-|\/|—)$/.test(squash)) return '无';
    const m = /^(\d{1,2}):(\d{2})\s*[-–—～~]\s*(\d{1,2}):(\d{2})$/.exec(squash);
    if (m) return pad(Number(m[1])) + ':' + m[2] + '-' + pad(Number(m[3])) + ':' + m[4];
    return t;
  }

  /* ---------- 派生计算 ---------- */
  function shiftMeta(state, shift) {
    return (state.shifts && state.shifts[shift]) || null;
  }
  function isRest(state, shift) {
    const m = shiftMeta(state, shift);
    if (m && m.rest) return true;
    return stripSpace(shift) === '休';
  }
  function shiftText(state, shift) {
    const m = shiftMeta(state, shift);
    if (!m || !m.start || !m.end) return isRest(state, shift) ? '全天休息' : '';
    return m.start + '-' + m.end;
  }
  /* 仅「临时调班」把普通班次改成加班时，才按 otHours 延长结束时间；
   * 班次配置本身已带 ot 的（如 晚1+1H），结束时间已含加班，不再叠加。 */
  function shouldExtendOt(state, day) {
    if (!day || day.overtime == null) return false;
    if (!day.overtime) return false;
    return !shiftOvertime(state, day.shift);
  }
  /* 当天有效班次时间文案 */
  function dayShiftText(state, day) {
    if (!day) return '';
    if (isRest(state, day.shift)) return '全天休息';
    const m = shiftMeta(state, day.shift);
    if (!m || !m.start || !m.end) return '';
    if (!shouldExtendOt(state, day)) return m.start + '-' + m.end;
    const endSec = parseHM(m.end);
    if (endSec == null) return m.start + '-' + m.end;
    const hours = Number(state && state.otHours) > 0 ? Number(state.otHours) : 1;
    const ext = endSec + Math.round(hours * 3600);
    const eh = Math.floor(ext / 3600) % 24;
    const em = Math.floor((ext % 3600) / 60);
    return m.start + '-' + pad(eh) + ':' + pad(em);
  }
  /* 当天有效下班秒数（含临时加班延长） */
  function dayEndSec(state, day) {
    if (!day || isRest(state, day.shift)) return null;
    const m = shiftMeta(state, day.shift);
    if (!m || !m.end) return null;
    let endSec = parseHM(m.end);
    if (endSec == null) return null;
    if (shouldExtendOt(state, day)) {
      const hours = Number(state && state.otHours) > 0 ? Number(state.otHours) : 1;
      endSec += Math.round(hours * 3600);
    }
    return endSec;
  }
  function shiftOvertime(state, shift) {
    const m = shiftMeta(state, shift);
    if (isRest(state, shift)) return false;
    return !!(m && m.ot);
  }

  /* 已导入的月份（升序） */
  function availableMonths(state) {
    return Object.keys(state.months || {}).sort();
  }

  /* 当前生效月份：默认本月；用户手动切换过则记住，但跨月后自动回到本月 */
  function resolveMonthKey(state) {
    const list = availableMonths(state);
    if (!list.length) return '';

    const now = new Date();
    const cur = monthKey(now.getFullYear(), now.getMonth() + 1);

    /* 只跟随本月，不提供手动切换 */
    if (list.indexOf(cur) >= 0) return cur; /* 默认本月 */

    /* 没有本月数据：取离本月最近的月份 */
    const curIdx = now.getFullYear() * 12 + now.getMonth();
    let best = list[0];
    let bestGap = Infinity;
    list.forEach((k) => {
      const p = parseMonthKey(k);
      if (!p) return;
      const gap = Math.abs((p.year * 12 + p.month - 1) - curIdx);
      if (gap < bestGap) { bestGap = gap; best = k; }
    });
    return best;
  }

  function resolveMonth(state) {
    const key = resolveMonthKey(state);
    const p = parseMonthKey(key);
    if (p) return p;
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }

  /* 「今天」应该在哪个已导入月份里：优先本月，其次最近月份。
     用于按钮徽标 / 迷你弹窗，避免用户手动切到别的月份后看不到今天的班次 */
  function monthForToday(state) {
    const list = availableMonths(state);
    if (!list.length) return '';
    const now = new Date();
    const cur = monthKey(now.getFullYear(), now.getMonth() + 1);
    if (list.indexOf(cur) >= 0) return cur;
    const curIdx = now.getFullYear() * 12 + now.getMonth();
    let best = list[0];
    let bestGap = Infinity;
    list.forEach((k) => {
      const p = parseMonthKey(k);
      if (!p) return;
      const gap = Math.abs((p.year * 12 + p.month - 1) - curIdx);
      if (gap < bestGap) { bestGap = gap; best = k; }
    });
    return best;
  }

  /* 某月份下的人员列表 */
  function personList(state, monthKeyStr) {
    const key = monthKeyStr || resolveMonthKey(state);
    const m = state.months && state.months[key];
    return m && m.people ? Object.keys(m.people) : [];
  }

  /* 当前使用人 */
  function activePerson(state, monthKeyStr) {
    const list = personList(state, monthKeyStr);
    if (!list.length) return '';
    if (state.person && list.indexOf(state.person) >= 0) return state.person;
    return list[0];
  }

  /* 当前使用人在当前月份的排班 */
  function currentDays(state, monthKeyStr) {
    const key = monthKeyStr || resolveMonthKey(state);
    const m = state.months && state.months[key];
    if (!m) return [];
    const name = activePerson(state, key);
    return (m.people && m.people[name]) || [];
  }

  function originOf(state, monthKeyStr, person, date) {
    const key = monthKeyStr || resolveMonthKey(state);
    const m = state.months && state.months[key];
    if (!m || !m.original) return null;
    const list = m.original[person || activePerson(state, key)];
    if (!list) return null;
    return list.find((x) => x.date === date) || null;
  }

  function computeStats(state, days) {
    const byShift = {};
    let ot = 0;
    let rest = 0;
    let work = 0;
    days.forEach((d) => {
      const s = d.shift || '未排';
      byShift[s] = (byShift[s] || 0) + 1;
      if (isRest(state, s)) rest++;
      else work++;
      const isOt = d.overtime != null ? d.overtime : shiftOvertime(state, s);
      if (!isRest(state, s) && isOt) ot++;
    });
    return { byShift, ot, rest, work, total: days.length };
  }

  /* ---------- 待办 ---------- */
  function todoId() {
    return 'td_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  /* ---------- 待办重复规则（v2.0.0） ----------
     repeatType: none / daily / weekly / monthly
     weekly 用 repeatWeekday(0=周日)，monthly 用 repeatMonthday(1-31)
     起点 = date（含）；设置的 time 是每次的发生时间，没设 = 当天 23:59 */
  const REPEAT_LABELS = { none: '不重复', daily: '每天', weekly: '每周', monthly: '每月' };
  const WEEK_FULL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function parseYmd(str) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ''));
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  function ymdOf(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  /* 重复规则的人类可读说明：每天 / 每周一 / 每月 15 日 / 不重复 */
  function repeatLabel(t) {
    if (!t) return REPEAT_LABELS.none;
    if (t.repeatType === 'daily') return '每天';
    if (t.repeatType === 'weekly') return '每' + WEEK_FULL[Number(t.repeatWeekday) || 0];
    if (t.repeatType === 'monthly') return '每月 ' + (Number(t.repeatMonthday) || 1) + ' 日';
    return REPEAT_LABELS.none;
  }

  /* 这条待办在某天是否发生（repeatType=none 时就是 date 当天） */
  function occursOn(t, dateStr) {
    if (!t) return false;
    const start = t.date || '';
    if (!start) return false;
    if (String(dateStr) < String(start)) return false;   /* 早于起点不发生 */
    if (t.repeatType === 'daily') return true;
    if (t.repeatType === 'weekly') {
      const d = parseYmd(dateStr);
      return !!d && d.getDay() === (Number(t.repeatWeekday) || 0);
    }
    if (t.repeatType === 'monthly') {
      const d = parseYmd(dateStr);
      return !!d && d.getDate() === (Number(t.repeatMonthday) || 1);
    }
    return String(dateStr) === String(start);
  }

  /* 某天的发生时间（毫秒）：有 time 用 time，否则当天 23:59 */
  function occurMsOn(t, dateStr) {
    const d = parseYmd(dateStr);
    if (!d) return 0;
    let hh = 23, mm = 59;
    if (t && t.time) {
      const tm = /^(\d{1,2}):(\d{2})$/.exec(String(t.time));
      if (tm) { hh = Number(tm[1]); mm = Number(tm[2]); }
    }
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm, 0, 0).getTime();
  }

  /* 从某天开始向后找第一个发生日（含当天），限 400 天内 */
  function nextOccurDate(t, fromDateStr) {
    if (!t) return '';
    const from = parseYmd(fromDateStr);
    if (!from) return '';
    if (t.repeatType === 'none') {
      return (String(t.date) >= String(fromDateStr)) ? t.date : '';
    }
    for (let i = 0; i < 400; i++) {
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
      const key = ymdOf(d);
      if (String(key) < String(t.date || '0000-00-00')) continue;
      if (occursOn(t, key)) return key;
    }
    return '';
  }

  /* ---------- 加班记录（v2.0.0） ----------
     每条 { id, date:'YYYY-MM-DD', start:'HH:MM', end:'HH:MM', note, registeredAt }
     加班登记提醒：加班日次日 otNextDayAt 提醒去后台登记 */

  function otId() {
    return 'ot_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  /* 加班的起止文本：2026-10-25 20:00:00 */
  function otStartText(o) {
    if (!o) return '';
    return o.date + ' ' + (hmText(o.start) || '20:00') + ':00';
  }
  function otEndText(o) {
    if (!o) return '';
    return o.date + ' ' + (hmText(o.end) || '21:00') + ':00';
  }

  /* 「2026-10-25」→「10月25日」，跨年时带年份 */
  function dateLabelCn(dateStr) {
    const d = parseYmd(dateStr);
    if (!d) return String(dateStr || '');
    const now = new Date();
    const y = d.getFullYear() === now.getFullYear() ? '' : (d.getFullYear() + '年');
    return y + (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  /* ---------- 自动识别加班（v2.0.1） ----------
     数据来源：排班表里带「加班」标识的日期（班次配置 ot:true 或单日 overtime:true）
     加班时间范围 = 该班次结束时间往前推 otHours 小时 → 班次结束时间
       例：早1 08:00-18:00、otHours=1 → 2026-10-06 17:00:00 ~ 2026-10-06 18:00:00
     人工可用 otOverrides 覆盖时间、用 otIgnored 忽略某天 */

  /* 单日是否加班（与看板一致） */
  function dayOvertime(state, day) {
    if (!day) return false;
    if (isRest(state, day.shift)) return false;
    if (day.overtime != null) return !!day.overtime;
    return shiftOvertime(state, day.shift);
  }

  /* 某天加班的默认时间范围 → { start, end } 或 null */
  function otRangeOf(state, day) {
    const meta = shiftMeta(state, day && day.shift);
    const endHM = hmText(meta && meta.end);
    if (!endHM) return null;
    const tm = /^(\d{1,2}):(\d{2})$/.exec(endHM);
    if (!tm) return null;
    const endMin = Number(tm[1]) * 60 + Number(tm[2]);
    const hours = Number(state && state.otHours) > 0 ? Number(state.otHours) : 1;
    let startMin = endMin - Math.round(hours * 60);
    if (startMin < 0) startMin = 0;
    const fmt = (m) => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
    return { start: fmt(startMin), end: fmt(endMin) };
  }

  /* 自动识别的加班记录（按日期倒序，只含「今天及以前」）
     → [ { date, start, end, note, auto:true, edited:bool } ] */
  function deriveOtRecords(state, nowDate) {
    const st = state || {};
    const now = nowDate || new Date();
    const todayKey = ymdOf(now);
    const overrides = st.otOverrides || {};
    const ignored = st.otIgnored || {};
    const registered = st.otRegistered || {};
    const out = [];
    const months = st.months || {};
    const person = activePerson(st, resolveMonthKey(st));

    Object.keys(months).forEach((mk) => {
      const m = months[mk];
      if (!m || !m.people) return;
      const names = Object.keys(m.people);
      const who = (st.person && m.people[st.person]) ? st.person : (names.indexOf(person) >= 0 ? person : names[0]);
      const days = m.people[who] || [];
      days.forEach((day) => {
        if (!day || !day.date) return;
        const key = mk + '-' + pad(day.date);
        /* 含未来加班日，方便提前在明细里查看与调整 */
        if (!dayOvertime(st, day)) return;
        if (ignored[key]) return;
        const base = otRangeOf(st, day);
        if (!base) return;
        const ov = overrides[key] || {};
        out.push({
          date: key,
          start: hmText(ov.start) || base.start,
          end: hmText(ov.end) || base.end,
          note: ov.note || '',
          auto: true,
          edited: !!(ov.start || ov.end),
          shift: day.shift || '',
          registered: !!registered[key]
        });
      });
    });

    /* 兼容：把 v2.0.0 里手工记的加班也并进来（同一天以自动识别为准） */
    const seen = {};
    out.forEach((o) => { seen[o.date] = 1; });
    (st.otList || []).forEach((o) => {
      if (!o || !o.date || seen[o.date]) return;
      if (ignored[o.date]) return;
      seen[o.date] = 1;
      out.push({ date: o.date, start: hmText(o.start) || '20:00', end: hmText(o.end) || '21:00', note: o.note || '', auto: false, edited: true, shift: '', registered: !!registered[o.date] });
    });

    out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return out;
  }

  /* 某天自动识别的加班记录 */
  function otRecordOn(state, dateStr) {
    const list = deriveOtRecords(state);
    for (let i = 0; i < list.length; i++) if (list[i].date === dateStr) return list[i];
    return null;
  }

  /* 下一次登记提醒时间（毫秒）：加班日次日 otNextDayAt */
  function otRemindMs(state, o) {
    if (!o || !o.date) return 0;
    const d = parseYmd(o.date);
    if (!d) return 0;
    const at = hmText((state && state.otNextDayAt) || '09:00') || '09:00';
    const tm = /^(\d{1,2}):(\d{2})$/.exec(at);
    const hh = tm ? Number(tm[1]) : 9;
    const mm = tm ? Number(tm[2]) : 0;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, hh, mm, 0, 0).getTime();
  }

  /* v2.0.23：未登记的加班（已到提醒时间、没登记、没忽略、在回溯天数内）
     → { all:[...], yesterday: 记录|null（加班日的次日就是今天）, older:[...] }
     与 content.js / background.js 里的同名实现保持一致 */
  function otPending(state, nowDate) {
    const st = state || {};
    const now = nowDate || new Date();
    const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const lb = Number(st.otLookback);
    const all = [];
    deriveOtRecords(st, now).forEach((o) => {
      if (o.registered) return;
      const d = parseYmd(o.date);
      if (!d) return;
      const ago = Math.round((t0 - d.getTime()) / 86400000);
      if (ago < 1) return;                       /* 当天加班次日才提醒 */
      if (lb > 0 && ago > lb) return;
      all.push(Object.assign({ ago: ago }, o));
    });
    const yesterday = all.filter((o) => o.ago === 1)[0] || null;
    const older = all.filter((o) => o.ago !== 1);
    return { all: all, yesterday: yesterday, older: older };
  }

  /* 加班登记要带到后台查询页的信息：关键字 + 起止时间（毫秒 + 文本）。
     跳转时一并交给后台页的填表脚本（fill.js）自动填进查询条件 */
  function otFill(state, o) {
    const st = state || {};
    const d = parseYmd(o && o.date);
    const tmOf = (v, dh, dm) => {
      const tm = /^(\d{1,2}):(\d{2})$/.exec(String(v || ''));
      return tm ? [Number(tm[1]), Number(tm[2])] : [dh, dm];
    };
    let startMs = 0;
    let endMs = 0;
    if (d) {
      const sT = tmOf(o && o.start, 20, 0);
      startMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), sT[0], sT[1], 0, 0).getTime();
      const hasEnd = /^(\d{1,2}):(\d{2})$/.test(String((o && o.end) || ''));
      if (hasEnd) {
        const eT = tmOf(o.end, 21, 0);
        endMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), eT[0], eT[1], 0, 0).getTime();
      } else {
        endMs = startMs + Math.round((Number(st.otHours) > 0 ? Number(st.otHours) : 1) * 3600000);
      }
    }
    const fmt = (ms) => {
      if (!ms) return '';
      const x = new Date(ms);
      return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()) + ' ' +
        pad(x.getHours()) + ':' + pad(x.getMinutes()) + ':' + pad(x.getSeconds());
    };
    return {
      keyword: String(st.otKeyword || 'IQR48731491'),
      /* 填进后台「客服名称」的就是配置里当前使用人 */
      name: activePerson(st, String((o && o.date) || '').slice(0, 7)) || String(st.person || ''),
      startMs: startMs,
      endMs: endMs,
      startText: fmt(startMs),
      endText: fmt(endMs),
      date: String((o && o.date) || '')
    };
  }

  /* 登记页 URL：把时间范围与客服姓名带进查询条件（哈希路由，参数要放在 # 之后） */
  function otRegisterUrl(state, o) {
    const st = state || {};
    const base = String(st.otBase || 'https://im-m.tuhu.cn/admin_gray//#/historyMessage/historyMessageList');
    const f = otFill(st, o);
    /* 只带时间范围；客服名称由 fill 脚本按当前使用人自动填，不再用工号关键字 */
    const params = [
      'startStamp=' + f.startMs,
      'endStamp=' + f.endMs,
      'from=im'
    ];
    const hashAt = base.indexOf('#');
    if (hashAt >= 0) {
      const head = base.slice(0, hashAt + 1);
      let tail = base.slice(hashAt + 1);
      if (tail.indexOf('?') < 0) tail = tail.replace(/\/?$/, '/') + '?';
      else tail += '&';
      return head + tail + params.join('&');
    }
    return base + (base.indexOf('?') < 0 ? '?' : '&') + params.join('&');
  }

  /* 打开加班登记后台并自动填入查询信息（交给后台脚本开新标签 + 记下要填的内容） */
  function openOtBackend(url, fill) {
    let sent = false;
    try {
      if (global.chrome && chrome.runtime && chrome.runtime.sendMessage && chrome.runtime.id) {
        chrome.runtime.sendMessage({ type: 'shift-board-open-ot', url: url, fill: fill || null }, (res) => {
          void chrome.runtime.lastError;
          if (!res || !res.ok) { try { global.open(url, '_blank'); } catch (e) {} }
        });
        sent = true;
      }
    } catch (e) {}
    if (!sent) {
      try { global.open(url, '_blank'); } catch (e) { try { global.location.href = url; } catch (e2) {} }
    }
  }

  /* 待办状态：pending(待处理) / doing(AI 在做) / done(已完成) / archived(已作废)
     v1.8.0 起同一条待办有 group 字段：pending / ai / done / archived */
  function todoGroup(t, nowMs) {
    if (!t) return 'pending';
    if (t.archived) return 'archived';
    if (t.done) return 'done';
    if (t.doing) return 'ai';
    return 'pending';
  }

  /* 需要提醒的待办（不含已完成 / 已作废） */
  function activeTodos(state) {
    return (state.todos || []).filter((t) => t && !t.done && !t.archived);
  }

  /* 已到期未提醒的待办（用于补发通知 / 后台扫描） */
  function dueTodos(state, now) {
    const t = now || Date.now();
    return (state.todos || []).filter((x) => !x.done && x.dueAt > 0 && x.dueAt <= t && !x.notifiedAt);
  }

  /* 最近的几条未完成待办（按到期时间升序，无期限的排后面） */
  function pendingTodos(state, limit) {
    return (state.todos || [])
      .filter((x) => !x.done)
      .sort((a, b) => {
        if (a.dueAt && b.dueAt) return a.dueAt - b.dueAt;
        if (a.dueAt) return -1;
        if (b.dueAt) return 1;
        return (b.createdAt || 0) - (a.createdAt || 0);
      })
      .slice(0, limit || 20);
  }

  /* 到期时间格式化：今天 18:00 / 明天 09:00 / 10月29日 14:30 */
  function fmtDue(ms) {
    if (!ms) return '无期限';
    const d = new Date(ms);
    const now = new Date();
    const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    const hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (sameDay(d, now)) return '今天 ' + hm;
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    if (sameDay(d, tomorrow)) return '明天 ' + hm;
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
  }

  /* 距到期的友好描述 */
  function fmtRemain(ms, nowMs) {
    if (!ms) return '';
    const now = nowMs || Date.now();
    let diff = ms - now;
    const overdue = diff < 0;
    diff = Math.abs(diff);
    const m = Math.floor(diff / 60000);
    const h = Math.floor(m / 60);
    const d = Math.floor(h / 24);
    let text;
    if (d > 0) text = d + ' 天';
    else if (h > 0) text = h + ' 小时';
    else if (m > 0) text = m + ' 分钟';
    else text = '不到 1 分钟';
    return overdue ? '已逾期 ' + text : '还剩 ' + text;
  }

  /* ---------- 深色模式 ---------- */
  const DARK_THEME_KEYS = ['night'];
  function darkThemeColors(key) {
    const k = DARK_THEME_KEYS.indexOf(key) >= 0 ? key : 'night';
    const p = THEME_PRESETS.find((x) => x.key === k);
    return validateTheme(p && p.colors ? p.colors : {});
  }
  /* 当前是否应使用深色（支持跨午夜，如 18:00–07:00）；parseHM 返回秒 */
  /* 深色模式已移除，始终返回 false */
  function isDarkActive() { return false; }
  function resolveTheme(state) {
    if (isDarkActive(state)) return darkThemeColors(state.darkThemeKey);
    return validateTheme(state && state.theme);
  }

  /* 某天的就餐提醒时间点：就餐开始 - 提前分钟；无就餐返回 null */
  function mealRemindAt(state, dayObj, year, month) {
    if (!dayObj || !dayObj.meal || dayObj.meal === '无') return null;
    const m = /^(\d{1,2}):(\d{2})\s*[-–—～~]\s*(\d{1,2}):(\d{2})$/.exec(String(dayObj.meal).trim());
    if (!m) return null;
    const start = new Date(year, month - 1, dayObj.date, Number(m[1]), Number(m[2]), 0, 0);
    const adv = Number(state.mealAdvance) > 0 ? Number(state.mealAdvance) : 10;
    return new Date(start.getTime() - adv * 60000);
  }

  global.ShiftBoard = {
    DEFAULT_SHIFTS, DEFAULT_MEALS, DEFAULT_STATE, Store,
    DEFAULT_THEME, THEME_PRESETS, THEME_META, DEFAULT_TEMPLATES,
    validateTheme, themeId, darkThemeColors, isDarkActive, resolveTheme, DARK_THEME_KEYS,
    fillTemplate, fillTemplateHtml, escHtml, tidyTpl, HIGHLIGHT_KEYS, tplOf, hmText, isHM, cnNum, fmtAfter,
    WEEK_LABEL, pad, weekLabel, monthKey, parseMonthKey, monthLabel, daysInMonth, parseHM, tsLabel,
    stripSpace, normText, serialToDate, parseWorkbook, canonShift, canonMeal,
    shiftMeta, isRest, shiftText, dayShiftText, dayEndSec, shiftOvertime,
    availableMonths, resolveMonthKey, resolveMonth, monthForToday, personList, activePerson,
    currentDays, originOf, computeStats,
    todoId, todoGroup, activeTodos, dueTodos, pendingTodos, fmtDue, fmtRemain, mealRemindAt,
    REPEAT_LABELS, WEEK_FULL, parseYmd, ymdOf, repeatLabel, occursOn, occurMsOn, nextOccurDate,
    normShift, otId, otStartText, otEndText, dateLabelCn, otRemindMs, otRegisterUrl, otFill, openOtBackend,
    dayOvertime, otRangeOf, deriveOtRecords, otRecordOn, otPending
  };
})(typeof window !== 'undefined' ? window : self);
