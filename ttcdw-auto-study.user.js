// ==UserScript==
// @name         江西智慧教育平台·教师研修自动打卡连播
// @namespace    local.ttcdw.jx.auto
// @version      2.5.0
// @description  教师研修自动学习助手（楷体面板）：课程列表页先选课，进入视频学习页自动开始运行；自动处理随机打卡（完成打卡→继续学习）、自动播下一节、学完自动切换下一门课程与分类，跨标签页防重复选课；完整扫描人工智能课/其他通识课/专业课三类全部课程进度，全部100%后自动暂停并提示“所有课程学习完成，已自动暂停脚本”；检测到平台“每日最多6小时”提示后自动暂停并提示“今日学习已满6小时，已自动暂停脚本”；面板当前时间蓝色显示，配合桌面版自动关闭多余标签页、自动缩小到后台并打开悬浮窗、学习完成后15分钟按账号关闭浏览器或程序。
// @author       GXXYY
// @match        https://*.ttcdw.cn/*
// @match        https://ttcdw.cn/*
// @updateURL    https://raw.githubusercontent.com/GXXYY/JXZHJYJSYX202612/main/ttcdw-auto-study.user.js
// @downloadURL  https://raw.githubusercontent.com/GXXYY/JXZHJYJSYX202612/main/ttcdw-auto-study.user.js
// @homepageURL  https://github.com/GXXYY/JXZHJYJSYX202612
// @run-at       document-idle
// @grant        none
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';

  const SCRIPT_VERSION = '2.5.0';

  /* ============================ 可调参数 ============================ */
  const CFG = {
    AUTO_PLAY: true,          // 视频暂停时自动恢复播放
    AUTO_MUTE: true,          // 浏览器拦截自动播放时，自动静音后重试
    AUTO_NEXT_LESSON: true,   // 本节 100% 后自动切下一节
    AUTO_NEXT_COURSE: true,   // 整门课程 100% 后回选课页，自动进入下一门未完成课程
    POPUP_FIRST_DELAY: 700,   // 弹窗出现后稍等再点（毫秒）
    CLICK_GAP: 2000,          // 同一弹窗重复点击的最小间隔（毫秒）
    POPUP_MAX_TRIES: 6,       // 同一按钮连点次数上限，超过后 10 秒再来一轮
    END_WAIT_MS: 15000,       // 视频播完后等待平台把进度更新到 100% 的时间
    REPLAY_MAX: 3,            // 播完但进度不到 100% 时的补播次数
    RELOAD_MAX: 2,            // 补播无效时刷新页面重新核对进度的次数
    DAILY_LIMIT_SEC: 6 * 3600,// 平台每日学习上限（仅用于面板提示）
  };

  const STORE = {
    running: 'jxauto_v2_running',
    pausedHref: 'jxauto_v2_paused_href',
    autoNav: 'jxauto_v2_auto_nav',
    classroomUrl: 'jxauto_v2_classroom_url',
    courseName: 'jxauto_v2_course_name',
    doneCourse: 'jxauto_v2_done_course',
    bad: 'jxauto_v2_bad_courses',
    panelSize: 'jxauto_v2_panel_size',
    panelCollapsed: 'jxauto_v2_panel_collapsed',
    studyPrefix: 'jxauto_v2_study_',
    dailyLimitDate: 'jxauto_v2_daily_limit_date',
    allDoneDate: 'jxauto_v2_all_done_date',
    videoActive: 'jxauto_v2_video_active',
    classroomLeader: 'jxauto_v2_classroom_leader',
  };
  const CATS = ['人工智能课', '其他通识课', '专业课'];
  const IS_TOP = window.top === window.self;
  const TAB_ID = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);

  /* ============================ 基础工具 ============================ */
  const txt = (el) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
  const norm = (s) => String(s || '').replace(/\s+/g, '');
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const pad2 = (n) => String(n).padStart(2, '0');

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function ssGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
  function ssDel(k) { try { sessionStorage.removeItem(k); } catch (e) {} }

  function isVisible(el) {
    if (!el) return false;
    try {
      if (el.getClientRects().length === 0) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    } catch (e) { return false; }
  }

  // 模拟真人点击：补齐 pointer / mouse 事件后再 click，兼容不同前端框架的事件绑定
  function humanClick(el) {
    if (!el) return false;
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {}
    let x = 0, y = 0;
    try { const r = el.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top + r.height / 2; } catch (e) {}
    const opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 };
    try { el.focus && el.focus({ preventScroll: true }); } catch (e) {}
    try { el.dispatchEvent(new PointerEvent('pointerdown', opts)); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent('mousedown', opts)); } catch (e) {}
    try { el.dispatchEvent(new PointerEvent('pointerup', opts)); } catch (e) {}
    try { el.dispatchEvent(new MouseEvent('mouseup', opts)); } catch (e) {}
    try { el.click(); } catch (e) {}
    return true;
  }

  function hashStr(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return String(h);
  }

  function todayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  /* ============================ 跨标签页协调 ============================ */
  // 视频页持续写入“正在播放”心跳；课程列表页看到心跳后不再重复点「学习」
  let lastLeaseWriteAt = 0;
  function writeVideoLease() {
    if (!IS_TOP || !isVideoPage()) return;
    const now = Date.now();
    if (now - lastLeaseWriteAt < 700) return;
    lastLeaseWriteAt = now;
    lsSet(STORE.videoActive, JSON.stringify({
      href: location.href, at: now, running: running, tab: TAB_ID,
    }));
  }
  function readVideoLease() {
    try {
      const o = JSON.parse(lsGet(STORE.videoActive) || 'null');
      if (!o || !o.at) return null;
      if (Date.now() - o.at > 6500) return null;
      return o;
    } catch (e) { return null; }
  }
  function clearVideoLease() { lsSet(STORE.videoActive, ''); }

  // 同一时间只允许一个可见的课程列表页执行选课，避免多个课程页重复点课
  function isClassroomLeader() {
    const now = Date.now();
    let o = null;
    try { o = JSON.parse(lsGet(STORE.classroomLeader) || 'null'); } catch (e) {}
    if (!o || !o.id || o.id === TAB_ID || now - (o.at || 0) > 4500) {
      lsSet(STORE.classroomLeader, JSON.stringify({ id: TAB_ID, at: now }));
      return true;
    }
    return false;
  }

  /* ============================ 运行状态 ============================ */
  // running：是否正在自动运行（用户点击面板按钮控制）
  // 规则：课程列表页保持暂停并提示先选课；进入视频学习页自动开始运行（当前页手动暂停后不会重复自动启动）
  // 脚本自己发起的页面跳转/刷新会在短时间内写入 autoNav 标记；手动打开课程列表页时脚本保持暂停
  let running = lsGet(STORE.running) === '1';
  let leaving = false;
  let retryTimer = 0;
  let lastHref = location.href;
  let lastPathType = '';

  function pageType(pathname) {
    const p = pathname || location.pathname;
    if (/^\/p\/uc\/myClassroom\//.test(p)) return 'classroom';
    if (/^\/p\/course\//.test(p)) return 'video';
    return 'other';
  }
  function isClassroomPage() { return pageType() === 'classroom'; }
  function isVideoPage() { return pageType() === 'video'; }

  function markAutoNav() { lsSet(STORE.autoNav, String(Date.now())); }

  function consumeAutoNav() {
    const raw = lsGet(STORE.autoNav) || '';
    if (raw) lsSet(STORE.autoNav, '');
    const t = parseInt(raw, 10) || 0;
    return !!t && Date.now() - t < 120000;
  }

  const initPageType = pageType();
  const pausedHere = lsGet(STORE.pausedHref) === location.href;
  const limitToday = lsGet(STORE.dailyLimitDate) === todayKey();
  const allDoneToday = lsGet(STORE.allDoneDate) === todayKey();
  if (initPageType === 'video' && !pausedHere && !limitToday && !allDoneToday) {
    // 进入视频学习页：自动开始运行
    running = true;
    lsSet(STORE.running, '1');
    lsSet(STORE.pausedHref, '');
    lsSet(STORE.autoNav, '');
  } else if (initPageType === 'video' && (limitToday || allDoneToday)) {
    // 今日已达到 6 小时上限或全部课程已完成：刷新/跳转后保持暂停
    running = false;
    lsSet(STORE.running, '0');
    lsSet(STORE.pausedHref, location.href);
    lsSet(STORE.autoNav, '');
  } else if (initPageType !== 'video') {
    lsSet(STORE.pausedHref, '');
    if (running) {
      if (!consumeAutoNav()) {
        running = false;
        lsSet(STORE.running, '0');
      }
    } else {
      lsSet(STORE.autoNav, '');
    }
  } else {
    // 视频页但当前地址被用户手动暂停：保持暂停
    running = false;
    lsSet(STORE.running, '0');
    lsSet(STORE.autoNav, '');
  }
  lastPathType = initPageType;

  /* ============================ 今日已学时长统计 ============================ */
  let studyDate = todayKey();
  let studySeconds = parseFloat(lsGet(STORE.studyPrefix + studyDate) || '0') || 0;
  let studyDirty = false;
  let studyFlushAt = 0;

  function flushStudy() {
    if (!studyDirty) return;
    lsSet(STORE.studyPrefix + studyDate, studySeconds.toFixed(1));
    studyDirty = false;
    studyFlushAt = Date.now();
  }

  function addStudySeconds(dt) {
    const k = todayKey();
    if (k !== studyDate) {
      flushStudy();
      studyDate = k;
      studySeconds = parseFloat(lsGet(STORE.studyPrefix + k) || '0') || 0;
    }
    studySeconds += dt;
    studyDirty = true;
    if (Date.now() - studyFlushAt > 2000) flushStudy();
  }

  window.addEventListener('pagehide', flushStudy);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushStudy(); });

  function formatStudy(sec) {
    const t = Math.max(0, Math.floor(sec));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    return h + '小时' + m + '分' + s + '秒';
  }

  /* ============================ 面板 & 日志 ============================ */
  const LOG_LIMIT = 120;
  const logs = [];
  let panel = null;

  function log(msg) {
    const d = new Date();
    const ts = pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
    logs.push({ ts: ts, msg: String(msg) });
    if (logs.length > LOG_LIMIT) logs.shift();
    try { console.log('[研修助手]', msg); } catch (e) {}
    if (panel) renderLogs();
  }

  function renderLogs() {
    if (!panel) return;
    const el = panel.logEl;
    el.innerHTML = '';
    logs.forEach((item) => {
      const div = document.createElement('div');
      div.className = 'line';
      const span = document.createElement('span');
      span.className = 'time';
      span.textContent = '[' + item.ts + '] ';
      div.appendChild(span);
      div.appendChild(document.createTextNode(item.msg));
      el.appendChild(div);
    });
    el.scrollTop = el.scrollHeight;
  }

  function renderPanelState() {
    if (!panel) return;
    panel.titleEl.classList.toggle('on', running);
    panel.titleEl.classList.toggle('off', !running);
    panel.runBtn.classList.toggle('running', running);
    panel.runBtn.classList.toggle('paused', !running);
    panel.runBtn.textContent = running ? '正在运行脚本' : '脚本已暂停';
    updateStudyUI();
  }

  function updateStudyUI() {
    if (!panel) return;
    const text = '今日已学：' + formatStudy(studySeconds);
    if (panel.lastStudyText !== text) {
      panel.lastStudyText = text;
      panel.studyEl.textContent = text;
      panel.studyEl.classList.toggle('warn', studySeconds >= CFG.DAILY_LIMIT_SEC);
      panel.studyEl.title = studySeconds >= CFG.DAILY_LIMIT_SEC
        ? '今日学习时长已达 6 小时（平台每日上限）'
        : '脚本按视频实际播放时长统计；平台每日学习上限为 6 小时';
    }
  }

  function updateClockUI() {
    if (!panel) return;
    const d = new Date();
    const s = d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (s !== panel.lastClock) {
      panel.lastClock = s;
      panel.clockEl.textContent = s;
    }
  }

  let lastCourseShown = '';
  let lastLessonShown = '';
  function setCourseUI(course, lesson) {
    if (!panel) return;
    if (course !== lastCourseShown) {
      lastCourseShown = course;
      panel.courseEl.textContent = course;
      panel.courseEl.title = course;
    }
    if (lesson !== lastLessonShown) {
      lastLessonShown = lesson;
      panel.lessonEl.textContent = lesson;
      panel.lessonEl.title = lesson;
    }
  }

  function applyPanelSize(box, w, h) {
    box.style.width = w + 'px';
    box.style.height = h + 'px';
  }

  function initPanelResize(box, grip) {
    try {
      const s = JSON.parse(lsGet(STORE.panelSize) || 'null');
      if (s && s.w >= 330 && s.h >= 400) {
        const maxW = Math.max(330, window.innerWidth - 32);
        const maxH = Math.max(400, window.innerHeight - 32);
        applyPanelSize(box, Math.min(Math.max(330, s.w), maxW), Math.min(Math.max(400, s.h), maxH));
      }
    } catch (e) {}

    let drag = null;

    const onMove = (e) => {
      if (!drag) return;
      const maxW = Math.max(350, window.innerWidth - 32);
      const maxH = Math.max(420, window.innerHeight - 32);
      const w = Math.min(maxW, Math.max(330, drag.w - (e.clientX - drag.sx)));
      const h = Math.min(maxH, Math.max(400, drag.h - (e.clientY - drag.sy)));
      applyPanelSize(box, Math.round(w), Math.round(h));
    };
    const onEnd = (e) => {
      if (!drag) return;
      drag = null;
      try { grip.releasePointerCapture(e.pointerId); } catch (_) {}
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
      try {
        const r = box.getBoundingClientRect();
        lsSet(STORE.panelSize, JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height) }));
      } catch (_) {}
    };

    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const r = box.getBoundingClientRect();
      drag = { sx: e.clientX, sy: e.clientY, w: r.width, h: r.height };
      try { grip.setPointerCapture(e.pointerId); } catch (_) {}
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onEnd, true);
      window.addEventListener('pointercancel', onEnd, true);
    });
  }

  function createPanel() {
    if (!IS_TOP || document.getElementById('jxauto-panel-host')) return;
    const host = document.createElement('div');
    host.id = 'jxauto-panel-host';
    host.style.cssText = 'position:fixed !important;right:18px !important;bottom:18px !important;z-index:2147483647 !important;display:block !important;visibility:visible !important;';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .box{position:relative;display:flex;flex-direction:column;width:390px;height:470px;max-width:calc(100vw - 32px);max-height:calc(100vh - 32px);background:rgba(15,23,42,.94);color:#e2e8f0;border:1px solid rgba(148,163,184,.28);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.42);overflow:hidden;font:14px/1.55 "KaiTi","楷体","STKaiti","Microsoft YaHei","PingFang SC",system-ui,sans-serif;box-sizing:border-box}
        .box *{box-sizing:border-box}
        .head{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:9px 10px 9px 21px;background:linear-gradient(180deg,rgba(30,41,59,.96),rgba(15,23,42,.88));border-bottom:1px solid rgba(148,163,184,.15);user-select:none}
        .title{flex:0 0 auto;font-weight:700;font-size:16px;letter-spacing:.4px;white-space:nowrap;transition:color .2s}
        .title.on{color:#4ade80}
        .title.off{color:#f87171}
        .clock{flex:1 1 auto;min-width:0;text-align:center;font-size:13px;color:#60a5fa;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
        .fold{flex:0 0 auto;background:#2563eb;color:#fff;border:1px solid #60a5fa;border-radius:7px;padding:2px 11px;font-size:13px;font-weight:700;cursor:pointer;line-height:1.65;white-space:nowrap;box-shadow:0 2px 8px rgba(37,99,235,.45)}
        .fold:hover{background:#1d4ed8}
        .fold:active{transform:translateY(1px)}
        .courseBox{flex:0 0 auto;display:flex;flex-direction:column;gap:4px;margin:8px 10px 0;padding:8px 9px;background:rgba(30,41,59,.62);border:1px solid rgba(148,163,184,.16);border-radius:8px}
        .courseRow{display:flex;align-items:center;gap:6px;min-width:0;white-space:nowrap;overflow:hidden}
        .tag{flex:0 0 auto;font-size:13px;line-height:19px;padding:0 5px;border-radius:4px;color:#7dd3fc;background:rgba(56,189,248,.12);border:1px solid rgba(56,189,248,.3)}
        .lessonRow .tag{color:#c4b5fd;background:rgba(167,139,250,.12);border-color:rgba(167,139,250,.3)}
        .val{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e2e8f0;font-size:14px}
        .lessonRow .val{color:#dbeafe}
        .logs{flex:1 1 auto;min-height:80px;overflow-y:auto;margin:8px 10px 0;padding:7px 9px;background:rgba(2,6,23,.62);border:1px solid rgba(148,163,184,.14);border-radius:8px;font-size:14px;line-height:1.6;color:#cbd5e1;scrollbar-width:thin;scrollbar-color:rgba(100,116,139,.6) transparent}
        .logs::-webkit-scrollbar{width:6px}
        .logs::-webkit-scrollbar-thumb{background:rgba(100,116,139,.6);border-radius:3px}
        .line{white-space:pre-wrap;word-break:break-all}
        .time{color:#64748b}
        .foot{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;padding:8px 10px;background:rgba(2,6,23,.45);border-top:1px solid rgba(148,163,184,.15)}
        .study{flex:1 1 auto;min-width:0;font-size:14px;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
        .study.warn{color:#fbbf24}
        .runBtn{flex:0 0 auto;border-radius:8px;padding:5px 11px;font-size:14px;font-weight:700;white-space:nowrap;line-height:1.5;cursor:pointer;border:1px solid transparent;transition:filter .15s}
        .runBtn:hover{filter:brightness(1.15)}
        .runBtn.running{color:#4ade80;background:rgba(34,197,94,.14);border-color:rgba(34,197,94,.5)}
        .runBtn.paused{color:#f87171;background:rgba(239,68,68,.14);border-color:rgba(239,68,68,.5)}
        .resize{position:absolute;left:0;top:0;width:18px;height:18px;cursor:nwse-resize;z-index:5;opacity:.8;background:linear-gradient(135deg,transparent 0 42%,rgba(148,163,184,.65) 42% 52%,transparent 52% 64%,rgba(148,163,184,.65) 64% 74%,transparent 74%)}
        .resize:hover{opacity:1}
        .box.collapsed{width:auto !important;height:auto !important;min-width:270px}
        .box.collapsed .courseBox,.box.collapsed .logs,.box.collapsed .foot,.box.collapsed .resize{display:none}
        .box.collapsed .head{border-bottom:0}
      </style>
      <div class="box" id="box">
        <div class="resize" id="resize" title="按住左上角拖动，可调整面板大小"></div>
        <div class="head">
          <span class="title off" id="title">研修助手</span>
          <span class="clock" id="clock"></span>
          <button class="fold" id="fold">收起 ▴</button>
        </div>
        <div class="courseBox">
          <div class="courseRow"><span class="tag">当前课程</span><span class="val" id="courseVal">—</span></div>
          <div class="courseRow lessonRow"><span class="tag">当前课时</span><span class="val" id="lessonVal">—</span></div>
        </div>
        <div class="logs" id="logs"></div>
        <div class="foot">
          <div class="study" id="study">今日已学：0小时0分0秒</div>
          <button class="runBtn paused" id="runBtn">脚本已暂停</button>
        </div>
      </div>`;

    const box = shadow.getElementById('box');
    const foldBtn = shadow.getElementById('fold');

    panel = {
      box: box,
      titleEl: shadow.getElementById('title'),
      clockEl: shadow.getElementById('clock'),
      courseEl: shadow.getElementById('courseVal'),
      lessonEl: shadow.getElementById('lessonVal'),
      logEl: shadow.getElementById('logs'),
      studyEl: shadow.getElementById('study'),
      runBtn: shadow.getElementById('runBtn'),
      lastClock: '',
      lastStudyText: '',
    };

    let collapsed = lsGet(STORE.panelCollapsed) === '1';
    function applyCollapse() {
      box.classList.toggle('collapsed', collapsed);
      foldBtn.textContent = collapsed ? '展开 ▾' : '收起 ▴';
      foldBtn.title = collapsed ? '展开面板' : '收起面板';
    }
    applyCollapse();

    foldBtn.addEventListener('click', () => {
      collapsed = !collapsed;
      lsSet(STORE.panelCollapsed, collapsed ? '1' : '0');
      applyCollapse();
    });

    panel.runBtn.addEventListener('click', onRunBtnClick);

    initPanelResize(box, shadow.getElementById('resize'));
    (document.documentElement || document.body).appendChild(host);
    renderPanelState();
    renderLogs();
    updateClockUI();
  }

  function onRunBtnClick() {
    if (running) {
      running = false;
      lsSet(STORE.running, '0');
      lsSet(STORE.pausedHref, location.href);
      lsSet(STORE.autoNav, '');
      renderPanelState();
      log('脚本已暂停');
      return;
    }
    running = true;
    lsSet(STORE.running, '1');
    lsSet(STORE.pausedHref, '');
    try {
      const host = document.getElementById('jxauto-panel-host');
      if (host) host.removeAttribute('data-all-done');
    } catch (e) {}
    resetRunState();
    renderPanelState();
    log('已开始运行脚本');
    if (isVideoPage()) {
      const v = getVideo();
      if (v) {
        if (!v.__jxBound) bindVideo(v);
        tryPlay(v, true);
      }
    }
    mainTick();
  }

  function resetRunState() {
    leaving = false;
    switchKey = '';
    switchTries = 0;
    lastSwitchAt = 0;
    endedInfo = { key: '', at: 0, tries: 0, lastActAt: 0 };
    classState = freshClassState();
    clock.phase = '';
    clock.active = false;
    clock.tries = 0;
    clock.missingSince = 0;
  }

  function logPausedHint() {
    if (isVideoPage()) {
      log('脚本已暂停：如需继续自动学习，请点击右下角「脚本已暂停」按钮');
    } else if (isClassroomPage()) {
      log('请先选择课程后再开始自动运行脚本：点击课程右侧「学习」进入视频页后会自动开始运行');
    } else {
      log('请先选择课程后再开始自动运行脚本：进入课程页面并选择课程后，点击右下角按钮开始');
    }
  }

  /* ============================ 随堂打卡弹窗 ============================ */
  const DIALOG_SEL = '.layui-layer, .el-dialog, .el-message-box, [role="dialog"], .ant-modal, .el-overlay-message-box';
  const CONTINUE_EXACT = /^(继续学习|继续观看|继续课程|继续播放)$/;
  const CONTINUE_LOOSE = /继续学习|继续观看/;
  const CONFIRM_EXACT = /^(完成打卡|确定打卡|立即打卡|马上打卡|去打卡|开始打卡|确认打卡|立即完成打卡)$/;
  const CONFIRM_LOOSE = /完成打卡|确定打卡|立即打卡|马上打卡|去打卡|开始打卡|确认打卡/;

  let clock = {
    phase: '', since: 0, tries: 0, lastTryAt: 0,
    lastClickAt: 0, lastClickPhase: '', missingSince: 0, active: false,
  };

  function hasClockDialog() {
    for (const box of $$(DIALOG_SEL)) {
      if (!isVisible(box)) continue;
      const t = norm(txt(box));
      if (!t || t.length > 500) continue;
      if (/随堂打卡|随堂抽查|完成打卡|确定打卡|立即打卡|马上打卡|去打卡|继续学习/.test(t)) return true;
    }
    return false;
  }

  function findDialogConfirm() {
    const boxes = $$(DIALOG_SEL).filter((b) => isVisible(b));
    for (const box of boxes) {
      const t = norm(txt(box));
      if (!t || t.length > 500) continue;
      if (!/随堂打卡|完成打卡|确定打卡|立即打卡|马上打卡|去打卡/.test(t)) continue;
      if (/继续学习|继续观看/.test(t)) continue;
      const b = $$('button, a, [role="button"], .el-button, .layui-layer-btn a', box)
        .find((x) => isVisible(x) && !x.disabled && /^(确定|确认|我知道了|知道了|好的|好)$/.test(norm(txt(x))));
      if (b) return b;
    }
    return null;
  }

  // 收集页面上可见、文案很短的按钮类元素（弹窗按钮、普通按钮、链接）
  function collectClickables() {
    const out = [];
    const seen = new Set();
    const add = (el) => {
      if (!el || seen.has(el)) return;
      seen.add(el);
      try { if (el.closest && el.closest('#jxauto-panel-host')) return; } catch (e) {}
      if (!isVisible(el)) return;
      if (el.disabled) return;
      if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') return;
      const label = norm(txt(el));
      if (!label || label.length > 14) return;
      out.push({ el: el, label: label });
    };
    [
      '#comfirmClock', '#flushState',
      '.layui-layer-btn a', '.layui-layer-btn button',
      '.el-message-box__btns button', '.el-message-box__btns a',
      '.el-dialog__footer button', '.el-dialog__footer a',
      '.el-dialog button', '.el-dialog a',
      '[role="dialog"] button', '[role="dialog"] a',
      '.ant-modal button', '.ant-modal a',
      'button', 'a', '[role="button"]', '.el-button',
    ].forEach((sel) => { try { $$(sel).forEach(add); } catch (e) {} });

    // 兜底：有些弹窗用 div / span 当按钮，只取文字恰好是目标文案的叶子节点
    if (!out.some((x) => CONTINUE_EXACT.test(x.label) || CONFIRM_EXACT.test(x.label) || x.label === '刷新打卡状态')) {
      try {
        for (const el of $$('span, div, p, b, strong, label')) {
          if (el.children.length > 2) continue;
          const label = norm(txt(el));
          if (!label || label.length > 8) continue;
          if (!(CONTINUE_EXACT.test(label) || CONFIRM_EXACT.test(label) || label === '刷新打卡状态')) continue;
          add(el);
        }
      } catch (e) {}
    }
    return out;
  }

  let dailyLimitPaused = false;
  let dailyLimitLogged = false;

  function findDailyLimitPrompt() {
    try {
      const raw = (document.body && document.body.textContent) || '';
      if (raw.indexOf('6小时') < 0 && raw.indexOf('6 小时') < 0) return false;
      const rt = norm(raw);
      if (!/每日最多6小时|累计学习6小时|今日学习已满6小时|休息一下明天继续/.test(rt)) return false;
      const limitRe = /每日最多6小时|累计学习6小时|今日学习已满6小时|休息一下明天继续/;
      const check = (el) => {
        if (!el) return false;
        try { if (el.closest && el.closest('#jxauto-panel-host')) return false; } catch (e) {}
        const t = norm(txt(el));
        if (!t || t.length > 260 || !limitRe.test(t)) return false;
        return isVisible(el);
      };
      const modalSels = DIALOG_SEL + ', [class*="dialog"], [class*="modal"], [class*="popup"], [class*="layer"], [class*="message-box"], [class*="overlay"]';
      for (const el of $$(modalSels)) {
        if (check(el)) return true;
      }
      for (const el of $$('div, section, p, span, li, h1, h2, h3, h4')) {
        const t = norm(txt(el));
        if (!t || t.length < 10 || t.length > 160 || !limitRe.test(t)) continue;
        if (check(el)) return true;
      }
    } catch (e) {}
    return false;
  }

  // 检测到平台“每日最多6小时”提示：暂停脚本和视频，并在日志提示一次
  function checkDailyLimit() {
    if (!IS_TOP) return false;
    if (dailyLimitPaused && !running) return true;
    if (!findDailyLimitPrompt()) return false;
    const wasRunning = running;
    const host = document.getElementById('jxauto-panel-host');
    if (host) { try { host.setAttribute('data-daily-limit', '1'); } catch (e) {} }
    lsSet(STORE.dailyLimitDate, todayKey());
    clearVideoLease();
    running = false;
    lsSet(STORE.running, '0');
    lsSet(STORE.pausedHref, location.href);
    lsSet(STORE.autoNav, '');
    clock.phase = '';
    clock.active = false;
    clock.tries = 0;
    clock.missingSince = 0;
    try {
      const v = getVideo();
      if (v && !v.paused) v.pause();
    } catch (e) {}
    dailyLimitPaused = true;
    renderPanelState();
    if (!dailyLimitLogged || wasRunning) {
      dailyLimitLogged = true;
      log('今日学习已满6小时，已自动暂停脚本');
    }
    return true;
  }

  let allDonePaused = false;
  let allDoneLogged = false;

  function markAllDoneHost() {
    const host = document.getElementById('jxauto-panel-host');
    if (host) { try { host.setAttribute('data-all-done', '1'); } catch (e) {} }
  }

  // 三类课程全部扫描完成且全部 100%：暂停脚本并提示一次
  function pauseForAllCoursesDone() {
    const wasRunning = running;
    if (allDonePaused && !wasRunning) return;
    lsSet(STORE.allDoneDate, todayKey());
    markAllDoneHost();
    clearVideoLease();
    running = false;
    lsSet(STORE.running, '0');
    lsSet(STORE.pausedHref, location.href);
    lsSet(STORE.autoNav, '');
    clock.phase = '';
    clock.active = false;
    clock.tries = 0;
    clock.missingSince = 0;
    try {
      const v = getVideo();
      if (v && !v.paused) v.pause();
    } catch (e) {}
    allDonePaused = true;
    renderPanelState();
    if (!allDoneLogged || wasRunning) {
      allDoneLogged = true;
      log('所有课程学习完成，已自动暂停脚本');
    }
  }

  function handleClock() {
    if (!running) { clock.active = false; return false; }

    // 非视频页：只有出现明确的打卡弹窗时才处理，避免误点课程列表里的「继续学习」
    if (IS_TOP && !isVideoPage()) {
      const confirmEl = $('#comfirmClock');
      const hasConfirmVisible = confirmEl && isVisible(confirmEl);
      if (!hasConfirmVisible && !hasClockDialog()) {
        if (clock.phase) log('打卡流程结束');
        clock.phase = '';
        clock.active = false;
        clock.tries = 0;
        clock.missingSince = 0;
        return false;
      }
    }

    const list = collectClickables();
    const pick = (exactRe, looseRe) => {
      const a = list.find((x) => exactRe.test(x.label));
      if (a) return a.el;
      const b = list.find((x) => x.label.length <= 8 && looseRe.test(x.label));
      return b ? b.el : null;
    };

    let continueBtn = pick(CONTINUE_EXACT, CONTINUE_LOOSE);
    let confirmBtn = pick(CONFIRM_EXACT, CONFIRM_LOOSE);
    if (!confirmBtn) {
      const c = $('#comfirmClock');
      if (c && isVisible(c)) confirmBtn = c;
    }
    if (!confirmBtn && !continueBtn) confirmBtn = findDialogConfirm();

    let refreshBtn = null;
    if (!confirmBtn && !continueBtn) {
      const f = $('#flushState');
      if (f && isVisible(f)) refreshBtn = f;
      if (!refreshBtn) {
        const x = list.find((i) => /刷新打卡状态/.test(i.label));
        if (x) refreshBtn = x.el;
      }
    }

    const now = Date.now();

    // 没有任何打卡按钮：若之前处于打卡流程中，稍等片刻再判定结束（防止两步弹窗切换的间隙被误判）
    if (!continueBtn && !confirmBtn && !refreshBtn) {
      if (!clock.phase) { clock.active = false; return false; }
      if (!clock.missingSince) { clock.missingSince = now; scheduleTick(800); return true; }
      if (now - clock.missingSince < 2500) { scheduleTick(500); return true; }
      log('打卡流程结束');
      clock.phase = '';
      clock.active = false;
      clock.tries = 0;
      clock.missingSince = 0;
      setTimeout(() => tryPlay(null, true), 300);
      return false;
    }
    clock.missingSince = 0;
    clock.active = true;

    const hidden = document.hidden;
    const phase = continueBtn ? 'continue' : (confirmBtn ? 'confirm' : 'refresh');
    const btn = continueBtn || confirmBtn || refreshBtn;

    if (phase !== clock.phase) {
      clock.phase = phase;
      clock.since = now;
      clock.tries = 0;
      clock.lastTryAt = 0;
      if (phase === 'confirm') {
        log('检测到随堂打卡弹窗');
      } else if (phase === 'continue') {
        log('打卡完成 → 点击「继续学习」');
      } else {
        log('打卡弹窗：需要刷新打卡状态');
      }
    }

    // 同一阶段重复点击的间隔（后台标签页也尽量及时）
    const samePhaseGap = hidden ? 1800 : CFG.CLICK_GAP;
    if (clock.lastClickPhase === phase && now - clock.lastClickAt < samePhaseGap) {
      scheduleTick(400);
      return true;
    }
    if (clock.tries === 0) {
      const firstWait = hidden ? 0 : CFG.POPUP_FIRST_DELAY;
      if (now - clock.since < firstWait) { scheduleTick(300); return true; }
    } else {
      const retryWait = phase === 'confirm' ? 3500 : phase === 'continue' ? 2500 : 4000;
      if (now - clock.lastTryAt < retryWait) { scheduleTick(500); return true; }
    }
    if (clock.tries >= CFG.POPUP_MAX_TRIES) {
      if (now - clock.lastTryAt < 10000) { scheduleTick(1000); return true; }
      clock.tries = 0;
    }

    clock.tries++;
    clock.lastTryAt = now;
    clock.lastClickAt = now;
    clock.lastClickPhase = phase;
    humanClick(btn);

    if (phase === 'continue') {
      log(clock.tries === 1 ? '已点击「继续学习」' : '「继续学习」补点第 ' + clock.tries + ' 次');
      setTimeout(() => { tryPlay(null, true); }, 600);
      scheduleTick(500);
    } else if (phase === 'confirm') {
      log(clock.tries === 1 ? '已点击「完成打卡」' : '「完成打卡」补点第 ' + clock.tries + ' 次');
      scheduleTick(600);
    } else {
      log(clock.tries === 1 ? '已点击「刷新打卡状态」' : '「刷新打卡状态」第 ' + clock.tries + ' 次');
      scheduleTick(800);
    }
    return true;
  }

  /* ============================ 视频播放 ============================ */
  let lastPlayTry = 0;
  let lastPlayLog = 0;

  function getVideo() {
    let list = [];
    try { list = $$('video'); } catch (e) { return null; }
    if (!list.length) return null;
    const vis = list.filter(isVisible);
    const arr = vis.length ? vis : list;
    arr.sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight));
    return arr[0];
  }

  function tryPlay(v, force) {
    if (!running || !CFG.AUTO_PLAY) return;
    if (clock.active && !force) return;
    v = v || getVideo();
    if (!v) return;
    if (!v.paused || v.ended) return;
    if (v.readyState < 2) return;
    const now = Date.now();
    if (!force && now - lastPlayTry < 1500) return;
    lastPlayTry = now;
    try {
      const p = v.play();
      if (p && p.catch) {
        p.catch(() => {
          if (CFG.AUTO_MUTE && !v.muted) {
            v.muted = true;
            try { const p2 = v.play(); if (p2 && p2.catch) p2.catch(() => {}); } catch (e) {}
            if (Date.now() - lastPlayLog > 10000) {
              lastPlayLog = Date.now();
              log('浏览器拦截了自动播放，已静音后重试');
            }
          } else if (Date.now() - lastPlayLog > 10000) {
            lastPlayLog = Date.now();
            log('自动播放被浏览器拦截，请先在页面点一下播放按钮');
          }
        });
      }
    } catch (e) {}
  }

  function recordTimeUpdate(v) {
    const ct = v.currentTime;
    if (typeof v.__jxLastT === 'number') {
      const dt = ct - v.__jxLastT;
      if (dt > 0 && dt < 2.5 && !v.paused && !v.ended) addStudySeconds(dt);
    }
    v.__jxLastT = ct;
  }

  function bindVideo(v) {
    if (!v || v.__jxBound) return;
    try { v.__jxBound = true; } catch (e) {}
    v.addEventListener('timeupdate', () => recordTimeUpdate(v));
    v.addEventListener('pause', () => flushStudy());
    v.addEventListener('ended', () => {
      flushStudy();
      if (!running || !IS_TOP || !isVideoPage()) return;
      const cur = currentLessonEl();
      if (cur && itemDone(cur)) {
        switchKey = '';
        lastSwitchAt = 0;
      } else {
        log('本节视频播放结束');
      }
      scheduleTick(500);
    });
  }

  function bindCurrentVideo() {
    const v = getVideo();
    if (v && !v.__jxBound) bindVideo(v);
  }

  /* ============================ 课程目录与进度 ============================ */
  const CATA_SEL = '.videorevision-catalogue-single';

  function playableItems() {
    return $$(CATA_SEL).filter((it) => {
      const type = it.getAttribute('data-type');
      const st = it.getAttribute('data-state');
      if (type === '1') return false;        // 文档类课件，跳过
      if (st && st !== '2') return false;    // 转码中，跳过
      return true;
    });
  }

  function currentLessonEl() {
    const std = $(CATA_SEL + '.on');
    if (std) return std;
    return $$(CATA_SEL).find((it) =>
      /(^|\s)(on|active|current|playing|cur|selected)(\s|$)/.test(it.className || '') ||
      !!it.querySelector('[class*="playing"], [class*="is-active"]')
    ) || null;
  }

  function lessonName(it) {
    const n = it && it.querySelector('.videorevision-catalogue-single-name');
    return txt(n) || (it ? txt(it).slice(0, 40) : '');
  }

  function lessonKey(it) {
    if (!it) return '';
    return it.getAttribute('data-lessonid') ||
      it.getAttribute('data-chapterId') ||
      txt(it).replace(/\d{1,3}\s*%/g, '').replace(/\s+/g, '').slice(0, 60);
  }

  // 目录行往上找最多 4 层，找到文字里恰好只有一个百分数的那一层
  function percentNear(it) {
    let node = it;
    for (let i = 0; i < 4 && node; i++) {
      const t = txt(node);
      const all = t.match(/(\d{1,3})\s*%/g);
      if (all && all.length === 1) return Math.min(100, parseInt(all[0], 10));
      if (all && all.length > 1) return null;
      node = node.parentElement;
    }
    return null;
  }

  function itemRatio(it) {
    if (!it) return 0;
    let r = parseFloat(it.getAttribute('data-progress'));
    if (!isNaN(r) && r > 0) return Math.min(1, Math.max(0, r > 1 ? r / 100 : r));

    const pt = it.querySelector('.videorevision-catalogue-single-progress-text, [class*="progress-text"]');
    if (pt) {
      const m = txt(pt).match(/(\d{1,3})\s*%?/);
      if (m) {
        let n = parseInt(m[1], 10);
        if (!isNaN(n)) return Math.min(1, Math.max(0, n / 100));
      }
    }

    const bar = it.querySelector('.el-progress-bar__inner, [role="progressbar"], [class*="progress-inner"], [class*="progressInner"]');
    if (bar) {
      const aria = parseFloat(bar.getAttribute('aria-valuenow'));
      if (!isNaN(aria)) return Math.min(1, Math.max(0, Math.min(100, Math.round(aria)) / 100));
      const w = parseFloat((bar.style && bar.style.width) || '');
      if (!isNaN(w)) return Math.min(1, Math.max(0, Math.min(100, Math.round(w)) / 100));
    }

    const all = txt(it).match(/(\d{1,3})\s*%/g);
    if (all && all.length) return Math.min(1, Math.max(0, parseInt(all[all.length - 1], 10) / 100));

    const near = percentNear(it);
    if (near != null) return Math.min(1, Math.max(0, near / 100));
    return 0;
  }

  function itemDone(it) { return !!it && itemRatio(it) >= 0.995; }

  function clickLesson(it) {
    const nameEl = (it && it.querySelector('.videorevision-catalogue-single-name')) || it;
    markAutoNav();
    humanClick(nameEl);
  }

  function findNextTarget(items, cur) {
    const idx = items.indexOf(cur);
    if (idx < 0) return null;
    for (let i = idx + 1; i < items.length; i++) if (!itemDone(items[i])) return items[i];
    for (let i = 0; i < idx; i++) if (!itemDone(items[i])) return items[i];
    return null;
  }

  /* ============================ 视频页自动连播 ============================ */
  let switchKey = '';
  let switchTries = 0;
  let lastSwitchAt = 0;
  let endedInfo = { key: '', at: 0, tries: 0, lastActAt: 0 };

  function cleanTitle() {
    const t = (document.title || '').replace(/\s*[-|_—].*$/, '').trim();
    return (t && t.length >= 2 && t.length <= 60) ? t : '';
  }

  function getCourseTitle() {
    const t = cleanTitle();
    if (t && !/^(江西智慧教育|教师学习平台|学习公社|首页|登录|个人学习中心)/.test(t)) return t;
    return lsGet(STORE.courseName) || t || '—';
  }

  function updateCourseUI() {
    if (!panel || !IS_TOP) return;
    if (isVideoPage()) {
      const cur = currentLessonEl();
      const lesson = cur ? (lessonName(cur) || '—') : '—';
      setCourseUI(getCourseTitle(), lesson);
    } else if (isClassroomPage()) {
      setCourseUI('课程列表（请选择课程）', '点击课程右侧「学习」进入');
    } else {
      setCourseUI(cleanTitle() || '—', '—');
    }
  }

  function bumpReloadCount(key) {
    const k = 'jxauto_reload_' + hashStr(key);
    let o = { n: 0, t: 0 };
    try { o = JSON.parse(ssGet(k) || 'null') || o; } catch (e) {}
    if (Date.now() - (o.t || 0) > 10 * 60 * 1000) o.n = 0;
    o.n = (o.n || 0) + 1;
    o.t = Date.now();
    ssSet(k, JSON.stringify(o));
    return o.n;
  }

  function resetReloadCount(key) {
    ssDel('jxauto_reload_' + hashStr(key));
  }

  function finishCourse() {
    if (leaving) return;
    leaving = true;
    const name = getCourseTitle();
    if (name && name !== '—') lsSet(STORE.doneCourse, JSON.stringify({ name: name, at: Date.now() }));
    log('整门课程已学完' + (name && name !== '—' ? '：' + name : '') + ' → 返回选课页');
    clearVideoLease();
    lsSet(STORE.classroomLeader, '');
    const url = lsGet(STORE.classroomUrl) || '';
    let ok = false;
    try { ok = !!url && new URL(url).pathname.indexOf('/p/uc/myClassroom/') === 0; } catch (e) {}
    setTimeout(() => {
      markAutoNav();
      if (ok) location.href = url;
      else if (document.referrer && /ttcdw/.test(document.referrer)) location.href = document.referrer;
      else { markAutoNav(); history.back(); }
    }, 900);
  }

  function videoTick() {
    if (!IS_TOP || !running || !isVideoPage()) return;
    if (leaving || clock.active) return;

    const v = getVideo();
    if (v) {
      if (!v.__jxBound) bindVideo(v);
      if (v.paused && !v.ended && CFG.AUTO_PLAY) tryPlay(v);
    }

    // 同步课程名（优先页面标题），供学完后回列表跳过已学课程使用
    const title = cleanTitle();
    if (title && !/^(江西智慧教育|教师学习平台|学习公社|首页|登录|个人学习中心)/.test(title) && lsGet(STORE.courseName) !== title) {
      lsSet(STORE.courseName, title);
    }

    const items = playableItems();
    if (!items.length) return;
    const cur = currentLessonEl();
    if (!cur) return;
    const key = lessonKey(cur);
    const name = lessonName(cur);

    // 1) 本节已经 100% → 切下一节 / 整门完成
    if (itemDone(cur)) {
      const target = findNextTarget(items, cur);
      if (!target) {
        if (CFG.AUTO_NEXT_COURSE) finishCourse();
        return;
      }
      if (!CFG.AUTO_NEXT_LESSON) return;
      const now = Date.now();
      if (switchKey !== key) { switchKey = key; switchTries = 0; lastSwitchAt = 0; }
      if (now - lastSwitchAt < 3500) return;
      if (switchTries >= 6) { log('⚠ 无法自动切换下一节，请手动点击目录'); return; }
      switchTries++;
      lastSwitchAt = now;
      log('本节已完成 → 切换到：' + lessonName(target));
      clickLesson(target);
      return;
    }

    // 2) 本节未到 100%，视频已播完 → 等平台上报进度，必要时补播
    if (v && v.ended) {
      if (!CFG.AUTO_NEXT_LESSON) return;
      const now = Date.now();
      if (endedInfo.key !== key) endedInfo = { key: key, at: now, tries: 0, lastActAt: 0 };
      const pct = Math.round(itemRatio(cur) * 100);
      if (now - endedInfo.at < CFG.END_WAIT_MS) return;
      if (now - endedInfo.lastActAt < 3000) return;
      endedInfo.lastActAt = now;
      endedInfo.tries++;

      if (endedInfo.tries <= CFG.REPLAY_MAX) {
        const dur = v.duration || 0;
        let from = 0;
        const studied = parseFloat(cur.getAttribute('data-studyProgress'));
        if (endedInfo.tries === 1 && studied > 1) from = Math.min(studied, dur - 2);
        else if (endedInfo.tries === 2) from = Math.max(0, dur - 30);
        from = Math.max(0, Math.min(from, Math.max(0, dur - 1.5)));
        try { v.currentTime = from; } catch (e) {}
        log('本节进度 ' + pct + '% 未到 100% → 补播（第 ' + endedInfo.tries + ' 次）');
        tryPlay(v, true);
        return;
      }

      const rel = bumpReloadCount(key);
      if (rel <= CFG.RELOAD_MAX) {
        log('补播后进度仍未更新 → 刷新页面重新核对（第 ' + rel + ' 次）');
        markAutoNav();
        setTimeout(() => location.reload(), 600);
        return;
      }

      if (now - endedInfo.lastActAt < 30000) return;
      endedInfo.tries = 0;
      endedInfo.lastActAt = now;
      resetReloadCount(key);
    }
  }

  /* ============================ 选课列表页 ============================ */
  function rowName(row) {
    const n = row.querySelector('.course-name, [class*="course-name"], [class*="courseName"]');
    if (n && txt(n)) return txt(n);
    const td = row.querySelector('td');
    return td ? txt(td) : '';
  }

  function rowProgress(row) {
    const el = row.querySelector('.course-progress .el-progress__text, .el-progress__text, [class*="progress-text"], [class*="progressText"]');
    if (el) {
      const t = txt(el);
      const m = t.match(/(\d{1,3})\s*%/);
      if (m) return Math.min(100, parseInt(m[1], 10));
      const n = parseInt(t, 10);
      if (!isNaN(n) && String(n).length <= 3) return Math.min(100, n);
    }
    const bar = row.querySelector('[role="progressbar"], .el-progress-bar__inner, [class*="progress-bar"], [class*="progressBar"]');
    if (bar) {
      const aria = parseFloat(bar.getAttribute('aria-valuenow'));
      if (!isNaN(aria)) return Math.min(100, Math.round(aria));
      const w = parseFloat((bar.style && bar.style.width) || '');
      if (!isNaN(w)) return Math.min(100, Math.round(w));
    }
    const t = txt(row);
    const all = t.match(/(\d{1,3})\s*%/g);
    if (all && all.length) return Math.min(100, parseInt(all[all.length - 1], 10));
    if (/无进度|不计时/.test(t)) return 100;
    return 0;
  }

  function rowButton(row) {
    const b = row.querySelector('a.study-btn:not(.btn_del), a[class*="study"]');
    if (b) return b;
    return $$('a, button', row).find((x) => /^(学习|继续学习|去学习|开始学习|进入学习)$/.test(norm(txt(x)))) || null;
  }

  function getBadMap() {
    let o = {};
    try { o = JSON.parse(lsGet(STORE.bad) || '{}') || {}; } catch (e) {}
    const now = Date.now();
    for (const k of Object.keys(o)) if (o[k] < now) delete o[k];
    return o;
  }

  function markBad(name) {
    const o = getBadMap();
    o[name] = Date.now() + 30 * 60 * 1000;
    lsSet(STORE.bad, JSON.stringify(o));
  }

  function getMainTabs() {
    const hits = [];
    const seen = new Set();
    for (const el of $$('span, div, a, li, p, button')) {
      if (el.children.length > 2) continue;
      const raw = txt(el);
      if (!raw || raw.length > 12) continue;
      const label = raw.replace(/[（(]\s*\d+\s*[)）]\s*$/, '').trim();
      if (CATS.indexOf(label) < 0) continue;
      if (!isVisible(el) || seen.has(el)) continue;
      seen.add(el);
      hits.push({ el: el, label: label });
    }
    const leaves = hits.filter((h) => !hits.some((o) => o !== h && h.el.contains(o.el)));
    const groups = [];
    for (const h of leaves) {
      let r;
      try { r = h.el.getBoundingClientRect(); } catch (e) { continue; }
      const y = r.top + r.height / 2;
      let g = groups.find((x) => Math.abs(x.y - y) <= 18);
      if (!g) { g = { y: y, items: [] }; groups.push(g); }
      g.items.push(h);
    }
    groups.sort((a, b) => new Set(b.items.map((i) => i.label)).size - new Set(a.items.map((i) => i.label)).size);
    const best = groups[0];
    if (!best) return [];
    const out = [];
    for (const it of best.items) {
      if (!out.some((o) => o.label === it.label)) out.push(it);
    }
    return out;
  }

  function tabActive(el) {
    let n = el;
    for (let i = 0; i < 4 && n && n !== document.body; i++, n = n.parentElement) {
      const cls = typeof n.className === 'string' ? n.className : '';
      if (/(^|[\s_-])(active|current|selected|on|is-active|primary)([\s_-]|$)/i.test(cls)) return true;
      if (n.getAttribute && (n.getAttribute('aria-selected') === 'true' || n.getAttribute('aria-current'))) return true;
      let cs;
      try { cs = getComputedStyle(n); } catch (e) { continue; }
      const bg = cs.backgroundColor || '';
      const m = bg.match(/rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
      if (m && (+m[3] > 140) && (+m[3] - +m[1] > 50)) return true;
      const col = cs.color || '';
      const cm = col.match(/rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
      if (cm && (+cm[3] > 140) && (+cm[3] - +cm[1] > 50)) return true;
      if (cs.backgroundImage && cs.backgroundImage.indexOf('gradient') >= 0 && /(primary|active|selected)/i.test(cls)) return true;
    }
    return false;
  }

  function freshClassState() {
    return {
      clickedAt: 0, clickedName: '', clickedCount: 0,
      nextPageAt: 0, tabAt: 0, waitStart: 0, warned: false,
      clearedCats: {}, activeLabel: '', pendingTab: '', pendingSince: 0,
      pendingSig: '', pendingTries: 0, tabWarned: false, missingWarned: false,
      leaseLogged: false,
    };
  }
  let classState = freshClassState();

  function rowsSignature(rows) {
    try {
      return rows.map((r) => rowName(r) + ':' + rowProgress(r)).join('|').slice(0, 2000);
    } catch (e) { return ''; }
  }

  function startTabSwitch(target, now, sig) {
    classState.pendingTab = target.label;
    classState.pendingSince = now;
    classState.pendingTries = 1;
    classState.pendingSig = sig || '';
    classState.tabAt = now;
    humanClick(target.el);
  }

  function classroomTick() {
    if (!IS_TOP || !running || !isClassroomPage()) return;
    if (leaving || clock.active) return;
    if (document.hidden) return; // 课程在新标签页打开时，本页不要继续点

    const here = location.href.split('#')[0];
    if (lsGet(STORE.classroomUrl) !== here) lsSet(STORE.classroomUrl, here);

    // 多个课程列表标签页时只让一个可见页执行选课
    if (!isClassroomLeader()) return;

    // 视频页正在运行/正在加载：课程列表页停止重复选课（跨标签页解决反复点课）
    const lease = readVideoLease();
    if (lease && lease.running && lease.href !== location.href) {
      if (!lease.pending && !classState.leaseLogged) {
        classState.leaseLogged = true;
        log('检测到视频页正在播放，选课页暂停重复选课');
      }
      return;
    }
    classState.leaseLogged = false;

    const rows = $$('.el-table__row').filter(isVisible);
    if (!rows.length) {
      if (!classState.waitStart) classState.waitStart = Date.now();
      if (Date.now() - classState.waitStart < 20000) return;
      if (!classState.warned) { classState.warned = true; log('⚠ 20 秒未找到课程表格，请检查页面或刷新'); }
      return;
    }
    classState.waitStart = 0;
    classState.warned = false;

    // 表格/分页加载中先等待，避免把旧数据误判成已完成
    try {
      if ($$('.el-loading-mask, .el-loading-spinner').some(isVisible)) return;
    } catch (e) {}

    const now = Date.now();
    const tabs = getMainTabs();
    const sig = rowsSignature(rows);

    // 等待分类切换后的数据刷新，确认切换成功后才继续扫描
    if (classState.pendingTab) {
      if (now - classState.pendingSince < 3500) return;
      const target = tabs.find((t) => t.label === classState.pendingTab);
      const activeNow = tabs.find((t) => tabActive(t.el));
      const confirmed = (activeNow && activeNow.label === classState.pendingTab)
        || (target && tabActive(target.el))
        || (classState.pendingSig !== '' && sig !== classState.pendingSig);
      if (!confirmed) {
        if (classState.pendingTries < 3 && target) {
          classState.pendingTries++;
          classState.pendingSince = now;
          classState.pendingSig = sig;
          humanClick(target.el);
          return;
        }
        if (!classState.tabWarned) {
          classState.tabWarned = true;
          log('⚠ 分类标签切换未生效，暂不判定全部课程完成');
        }
        classState.pendingTab = '';
        classState.pendingTries = 0;
        if (activeNow) classState.activeLabel = activeNow.label;
        return;
      }
      classState.activeLabel = classState.pendingTab;
      delete classState.clearedCats[classState.pendingTab];
      classState.pendingTab = '';
      classState.pendingTries = 0;
      classState.tabWarned = false;
      classState.waitStart = 0;
    }

    const activeNow = tabs.find((t) => tabActive(t.el));
    if (activeNow) {
      if (classState.activeLabel !== activeNow.label) {
        classState.activeLabel = activeNow.label;
        classState.waitStart = 0;
      }
    } else if (!classState.activeLabel) {
      // 无法从样式判断当前分类时，先点第一个分类标签，确保知道正在扫描哪一个分类
      if (tabs.length) {
        log('确认当前分类：' + tabs[0].label);
        startTabSwitch(tabs[0], now, sig);
      }
      return;
    }

    if (now - classState.clickedAt < 12000) return;
    if (now - classState.nextPageAt < 4000) return;
    if (now - classState.tabAt < 3500) return;

    let doneInfo = null;
    try { doneInfo = JSON.parse(lsGet(STORE.doneCourse) || 'null'); } catch (e) {}
    const bad = getBadMap();

    // 1) 当前页找第一门进度 < 100% 的课程
    for (const row of rows) {
      const name = rowName(row);
      if (!name) continue;
      const pct = rowProgress(row);
      if (pct >= 100) continue;
      if (doneInfo && doneInfo.name && name === doneInfo.name && now - (doneInfo.at || 0) < 20 * 60 * 1000) continue;
      if (bad[name]) continue;
      const btn = rowButton(row);
      if (!btn) continue;
      if (btn.disabled || /\bdisabled\b/.test(btn.className || '')) continue;

      if (classState.clickedName === name) classState.clickedCount++;
      else { classState.clickedName = name; classState.clickedCount = 1; }
      if (classState.clickedCount > 3) {
        markBad(name);
        log('⚠ 「' + name + '」多次点「学习」无反应，先跳过 30 分钟');
        classState.clickedName = '';
        classState.clickedCount = 0;
        continue;
      }

      classState.clickedAt = now;
      classState.clearedCats = {};
      classState.missingWarned = false;
      classState.leaseLogged = false;
      lsSet(STORE.courseName, name);
      // 先写入短暂的“选课锁”，防止新视频标签页加载完成前本页再次点课
      lsSet(STORE.videoActive, JSON.stringify({
        href: 'pending:' + name, at: now, running: true, pending: true, tab: TAB_ID,
      }));
      log('选课：' + name + '（进度 ' + pct + '%）→ 点击「学习」');
      markAutoNav();
      humanClick(btn);
      return;
    }

    // 2) 本页没有未完成课程 → 翻下一页
    const nextBtn = $$('.el-pagination .btn-next').find((b) =>
      isVisible(b) && !b.disabled && !b.classList.contains('is-disabled')
    );
    if (nextBtn) {
      if (classState.activeLabel) delete classState.clearedCats[classState.activeLabel];
      classState.nextPageAt = now;
      log('本页没有未完成课程 → 翻到下一页');
      humanClick(nextBtn);
      return;
    }

    // 3) 当前分类所有页都没有未完成课程 → 标记该分类已全部 100%
    if (!classState.activeLabel || !CFG.AUTO_NEXT_COURSE) return;
    classState.clearedCats[classState.activeLabel] = true;

    // 必须确认三个分类标签都存在、且每个分类都扫描完最后一页，才判定全部课程完成
    const labels = new Set(tabs.map((t) => t.label));
    const missing = CATS.filter((c) => !labels.has(c));
    if (missing.length) {
      if (!classState.missingWarned) {
        classState.missingWarned = true;
        log('⚠ 未找到全部分类标签（' + missing.join('、') + '），暂不判定全部课程完成');
      }
      return;
    }
    const remaining = tabs.filter((t) => !classState.clearedCats[t.label]);
    if (remaining.length) {
      if (now - classState.tabAt > 3500) {
        const target = remaining[0];
        log('「' + classState.activeLabel + '」暂无未完成课程 → 切换到「' + target.label + '」');
        startTabSwitch(target, now, sig);
      }
      return;
    }
    if (CATS.every((c) => classState.clearedCats[c])) {
      pauseForAllCoursesDone();
    }
  }

  /* ============================ 主循环与初始化 ============================ */
  function scheduleTick(ms) {
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      mainTick();
    }, ms || 700);
  }

  function onUrlChange() {
    lastHref = location.href;
    leaving = false;
    switchKey = '';
    switchTries = 0;
    lastSwitchAt = 0;
    endedInfo = { key: '', at: 0, tries: 0, lastActAt: 0 };
    classState = freshClassState();

    const newType = pageType();
    const typeChanged = newType !== lastPathType;
    lastPathType = newType;
    if (!typeChanged) return;
    if (newType !== 'video') clearVideoLease();

    log('页面切换 → ' + (newType === 'video' ? '课程学习页' : newType === 'classroom' ? '选课列表页' : '其他页面'));

    if (newType === 'video') {
      const pausedHereNow = lsGet(STORE.pausedHref) === location.href;
      const limitTodayNow = lsGet(STORE.dailyLimitDate) === todayKey();
      const allDoneTodayNow = lsGet(STORE.allDoneDate) === todayKey();
      if (!pausedHereNow && !limitTodayNow && !allDoneTodayNow) {
        const wasRunning = running;
        running = true;
        lsSet(STORE.running, '1');
        lsSet(STORE.pausedHref, '');
        lsSet(STORE.autoNav, '');
        resetRunState();
        renderPanelState();
        if (!wasRunning) log('已进入视频学习页，脚本自动开始运行（桌面版会自动关闭多余标签页）');
        const v = getVideo();
        if (v) {
          if (!v.__jxBound) bindVideo(v);
          tryPlay(v, true);
        }
      } else if (running) {
        running = false;
        lsSet(STORE.running, '0');
        renderPanelState();
      }
      return;
    }

    lsSet(STORE.pausedHref, '');
    if (running && !consumeAutoNav()) {
      running = false;
      lsSet(STORE.running, '0');
      renderPanelState();
      log('检测到手动切换页面，脚本已暂停');
      logPausedHint();
    } else if (!running && newType === 'classroom') {
      logPausedHint();
    }
  }

  function mainTick() {
    try {
      if (location.href !== lastHref) onUrlChange();

      // 日期跨天时重新载入今日时长
      const dk = todayKey();
      if (dk !== studyDate) {
        flushStudy();
        studyDate = dk;
        studySeconds = parseFloat(lsGet(STORE.studyPrefix + dk) || '0') || 0;
        studyDirty = false;
      }

      if (IS_TOP && !document.getElementById('jxauto-panel-host')) {
        panel = null;
        createPanel();
        renderPanelState();
        renderLogs();
        updateClockUI();
        updateCourseUI();
      }

      bindCurrentVideo();
      if (IS_TOP) {
        updateClockUI();
        updateStudyUI();
        updateCourseUI();
      }

      // 课程列表页与视频页同步运行状态，避免视频页已暂停而旧列表页仍自动选课
      if (IS_TOP && isClassroomPage()) {
        const storedRunning = lsGet(STORE.running) === '1';
        if (storedRunning !== running) {
          running = storedRunning;
          if (running) resetRunState();
          renderPanelState();
        }
        if (lsGet(STORE.allDoneDate) === todayKey()) markAllDoneHost();
      }

      if (isVideoPage()) writeVideoLease();

      if (checkDailyLimit()) return;
      handleClock();
      if (!running) return;

      if (IS_TOP) {
        if (isClassroomPage()) classroomTick();
        else if (isVideoPage()) videoTick();
        else tryPlay(null, false);
      } else {
        tryPlay(null, false);
      }
    } catch (e) {
      try { console.warn('[研修助手] tick error', e); } catch (_) {}
    }
  }

  function startObserver() {
    try {
      let moLast = 0;
      const mo = new MutationObserver(() => {
        if (!running) return;
        const now = Date.now();
        if (now - moLast < 500) return;
        moLast = now;
        try {
          if (!checkDailyLimit()) handleClock();
        } catch (e) {}
      });
      mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    } catch (e) {}
  }

  function init() {
    if (IS_TOP) createPanel();
    if (IS_TOP && isClassroomPage() && lsGet(STORE.allDoneDate) === todayKey()) markAllDoneHost();
    log('研修助手 v' + SCRIPT_VERSION + ' 已加载');
    if (IS_TOP) {
      if (isVideoPage()) {
        if (running) log('已进入视频学习页，脚本自动开始运行（桌面版会自动关闭多余标签页）');
        else if (lsGet(STORE.dailyLimitDate) !== todayKey()) {
          log('已进入视频学习页（当前为手动暂停状态）');
          logPausedHint();
        }
      } else if (isClassroomPage()) {
        log('已进入课程列表页');
        if (!running) logPausedHint();
        else log('脚本处于运行状态，继续自动学习');
      } else if (!running) {
        logPausedHint();
      } else {
        log('脚本处于运行状态，继续自动学习');
      }
    }
    renderPanelState();
    updateClockUI();
    updateCourseUI();
    startObserver();
    mainTick();
    setInterval(mainTick, 800);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();