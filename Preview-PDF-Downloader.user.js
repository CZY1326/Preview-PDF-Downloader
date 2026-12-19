// ==UserScript==
// @name         网页预览PDF下载
// @name:zh-CN   网页预览PDF下载
// @name:en      Web Preview PDF Downloader
// @namespace    https://github.com/CZY1326/preview-pdf-downloader
// @version      1.0.1
// @description  一键提取网页分页图片，自动滚动预加载，多信号识别，失败重试，自定义文件名，在线预览。压缩并合成为PDF或原图ZIP打包下载。2.0.1：PDF/ZIP 增加零依赖内置写出——cdnjs 不可达导致 jsPDF/JSZip 未加载时不再报「组件未加载」，仍可正常导出（JPEG 直嵌 PDF、store 方式打包 ZIP）；启动横幅与界面徽标显示依赖状态。2.0.0：默认严格拦截 302，新增「单条 URL 级放行」，解决签名跳转图床整页缺失。
// @description:zh-CN  一键提取网页分页图片，自动滚动预加载，多信号识别，失败重试，自定义文件名，在线预览。压缩并合成为PDF或原图ZIP打包下载。2.0.1：PDF/ZIP 增加零依赖内置写出——cdnjs 不可达导致 jsPDF/JSZip 未加载时不再报「组件未加载」，仍可正常导出（JPEG 直嵌 PDF、store 方式打包 ZIP）；启动横幅与界面徽标显示依赖状态。2.0.0：默认严格拦截 302，新增「单条 URL 级放行」，解决签名跳转图床整页缺失。
// @description:en  Extracts paginated preview images with auto-scroll preloading, multi-signal detection, retries, custom filenames and live preview; exports a compressed PDF or a ZIP of original images. Built-in zero-dependency PDF/ZIP writers keep exports working even when cdnjs is unreachable (JPEG embedded in PDF, stored ZIP). Strict 302 blocking with per-URL allow rules fixes signed image URLs.
// @author       CZY1326
// @match        *://127.0.0.1:8099/*
// @match        *://*.chaoxing.com/*
// @match        *://*.yuketang.cn/*
// @match        *://*.xuetangx.com/*
// @match        *://*.edu.cn/*
// @exclude      *://*.edu.cn/*login*
// @exclude      *://*.edu.cn/*/admin/*
// @require      https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js
// @require      https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js
// @icon         https://cdn-icons-png.flaticon.com/512/337/337946.png
// @grant        GM_xmlhttpRequest
// @connect      *
// @updateURL    https://raw.githubusercontent.com/CZY1326/preview-pdf-downloader/main/Preview-PDF-Downloader.user.js
// @downloadURL  https://raw.githubusercontent.com/CZY1326/preview-pdf-downloader/main/Preview-PDF-Downloader.user.js
// @supportURL   https://github.com/CZY1326/preview-pdf-downloader/issues
// ==/UserScript==

(function () {
    'use strict';

    // ==========================================
    // 0. 设置项（开关，localStorage 持久化）
    // ==========================================
    const SETTINGS_KEY = 'cx_pdf_settings_v1';
    const SETTING_ITEMS = [
        { key: 'autoScroll', label: '自动滚动预加载', desc: '提取前自动滚动页面触发懒加载' },
        { key: 'confirmBeforeExtract', label: '提取前确认弹窗', desc: '关闭后点击主按钮直接开始提取' },
        { key: 'autoRetry', label: '下载失败自动重试', desc: '下载失败时自动重试（指数退避）' }
    ];
    const DEFAULT_SETTINGS = { autoScroll: true, confirmBeforeExtract: true, autoRetry: true };
    let settings = (function () {
        try {
            const raw = localStorage.getItem(SETTINGS_KEY);
            return raw ? Object.assign({}, DEFAULT_SETTINGS, JSON.parse(raw)) : Object.assign({}, DEFAULT_SETTINGS);
        } catch (e) {
            return Object.assign({}, DEFAULT_SETTINGS);
        }
    })();

    function saveSettings() {
        try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* 存储不可用时忽略 */ }
    }

    // ==========================================
    // 0. 配置常量
    // 安全说明：@connect * 是功能必需（各校课件图床域名不可穷举），
    // 因此以「协议白名单 + 公网页面禁止访问内网 + 跨站默认不带凭证」三重补偿控制收敛攻击面。
    // ==========================================
    const CONCURRENCY_LIMIT = 3;
    const ZIP_CONCURRENCY = 3;             // ZIP 原图拉取并发数
    const MAX_IMG_WIDTH = 2000;            // 提升分辨率（约 A4 240dpi）
    const THUMB_MAX_WIDTH = 320;           // 预览缩略图最大宽度
    const DEFAULT_PREFIX_FALLBACK = '网页课件';
    const FETCH_TIMEOUT_BASE = 15000;
    const FETCH_TIMEOUT_LARGE = 30000;
    const FETCH_TIMEOUT_FALLBACK = 10000;  // fetch 回退 / 重试路径使用更短超时
    const IMAGE_TOTAL_BUDGET = 60000;      // 单图（含重试）总时间预算，防无上限等待
    const MAX_SOURCE_PIXELS = 40e6;        // 源图像素上限（40MP），防解压炸弹打爆 canvas
    const MAX_BLOB_BYTES = 32 * 1024 * 1024; // 单个响应体上限（32MB），防超大响应耗尽内存
    const MIN_IMAGE_BYTES = 512;           // 压缩通道最小有效字节
    const MIN_ORIGINAL_BYTES = 256;        // ZIP 通道最小有效字节
    const RING_COLOR = '#ffffff';
    const MAX_PRELOAD_STEPS = 400;
    const PRELOAD_STAGNANT_LIMIT = 3;      // 高度连续不变的收敛次数
    const PDF_PROGRESS_INTERVAL = 100;     // PDF 进度最小刷新间隔（ms）
    const MEMORY_WARN_PAGES = 300;         // 超过该页数时在确认框提示内存占用
    const ALLOW_CROSS_SITE_CREDENTIALS = false; // 安全开关：跨站请求是否允许携带 Cookie
    const ALLOW_REDIRECT_FOLLOW = false;   // 安全开关：是否跟随 3xx（关闭=直接拒绝，防 302 绕过内网拦截）
    const FETCH_TIMEOUT_PROBE = 8000;      // 重定向预检超时
    // 预检失败（网络错误/超时）时是否直接判定失败。true=失败即拒绝（安全优先），false=放行（可用性优先）
    const STRICT_REDIRECT_PROBE = true;
    // 用户显式授权「允许跟随跳转」的图片 URL（按单条 URL 放行，不是全局开关）。
    // 仅对失败项逐条放行：既不影响默认策略，也不给任意 URL 开口子。
    const REDIRECT_FOLLOW_ALLOWED = new Set();
    const REDIRECT_BLOCKED_HINT = /重定向|跳转/;
    const SCRIPT_VERSION = '1.0.1';

    // 运行时课件特征（用于 edu.cn 等宽 match 站点避免误注入）
    const COURSEWARE_HINT = /slide|page|ppt|courseware|课件|章节|预览|preview/i;
    // 已知平台 & 明确的入口/主页路径（主页不注入按钮）
    const KNOWN_PLATFORM = /chaoxing\.com|yuketang\.cn|xuetangx\.com/i;
    const ROOT_PAGE = /^\/(index|home|login|mycourse|space)?(\.(html?|php|aspx?))?\/?$/i;
    const PROTOCOL_ALLOW = /^https?:$/i;

    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    // 安全获取元素 class（SVG 元素的 className 是 SVGAnimatedString）
    function classOf(el) {
        if (!el) return '';
        const c = el.className;
        if (typeof c === 'string') return c;
        return el.getAttribute('class') || '';
    }

    // ==========================================
    // 1. 样式（head 可能不存在，需兜底）
    // ==========================================
    const style = document.createElement('style');
    style.innerHTML = `
        #cx-download-btn {
            position: fixed; bottom: 30px; right: 30px; z-index: 99999;
            width: 56px; height: 56px; padding: 0;
            display: flex; align-items: center; justify-content: center;
            background: #FF9800;
            border-radius: 50%; cursor: pointer; outline: none;
            box-shadow: 0 4px 15px rgba(0,0,0,0.2);
            transition: transform 0.3s ease;
            border: 5px solid #ffffff;
            box-sizing: content-box;
        }
        #cx-download-btn::before {
            content: '';
            position: absolute;
            top: -5px; left: -5px; right: -5px; bottom: -5px;
            border-radius: 50%;
            background: conic-gradient(transparent 0%, transparent 100%);
            -webkit-mask: radial-gradient(transparent 50%, #000 51%);
            mask: radial-gradient(transparent 50%, #000 51%);
            z-index: -1;
            pointer-events: none;
        }
        #cx-download-btn:hover { transform: translateY(-3px) scale(1.05); }
        #cx-download-btn:active { transform: translateY(0) scale(1); }
        #cx-download-btn:disabled { cursor: default; opacity: 0.9; }
        #cx-progress-text {
            position: fixed; bottom: 46px; right: 100px; z-index: 99999;
            background: rgba(0,0,0,0.75); color: #fff;
            font: 12px/1 system-ui, sans-serif;
            padding: 6px 10px; border-radius: 6px;
            white-space: nowrap; pointer-events: none;
            opacity: 0; transition: opacity 0.2s ease;
        }
        #cx-progress-text.show { opacity: 1; }
    `;
    (document.head || document.documentElement).appendChild(style);

    // ==========================================
    // 2. 按钮 + 进度文本（延迟注入，运行时检测）
    // ==========================================
    let btn = null;
    let progressText = null;
    let injected = false;
    let lastRingKey = '';

    const iconSVG = `
        <svg viewBox="0 0 24 24" width="28" height="28" stroke="white" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
        </svg>
    `;

    function pageLooksLikeCourseware() {
        const hintText = (document.title || '') + ' ' + location.pathname + ' ' + location.search;
        if (COURSEWARE_HINT.test(hintText)) return true;

        // 已知平台：排除明确的入口/主页后注入
        if (KNOWN_PLATFORM.test(location.hostname) && !ROOT_PAGE.test(location.pathname || '/')) {
            return true;
        }

        // 兜底：页面已渲染出至少 3 张课件尺寸大图（未加载完成时靠 load 事件重试）
        let big = 0;
        for (const img of document.querySelectorAll('img')) {
            if ((img.naturalWidth || 0) >= 600 && (img.naturalHeight || 0) >= 400) {
                big++;
                if (big >= 3) return true;
            }
        }
        return false;
    }

    function injectUI() {
        if (injected) return;
        if (!document.body) return;
        injected = true;

        btn = document.createElement('button');
        btn.id = 'cx-download-btn';
        btn.setAttribute('aria-label', '提取课件图片');
        btn.setAttribute('title', '提取课件图片');
        btn.innerHTML = iconSVG;
        document.body.appendChild(btn);

        progressText = document.createElement('div');
        progressText.id = 'cx-progress-text';
        document.body.appendChild(progressText);

        // ==========================================  
        // 设置开关面板（⚙ 按钮：自动滚动 / 提取前确认 / 失败自动重试）  
        // ==========================================  
        const settingsCss = document.createElement('style');
        settingsCss.innerHTML = `
        #cx-settings-btn {
            position: fixed; bottom: 110px; right: 30px; z-index: 99999;
            width: 44px; height: 44px; padding: 0;
            display: flex; align-items: center; justify-content: center;
            background: #607D8B; border-radius: 50%; cursor: pointer; outline: none;
            border: 3px solid #ffffff; box-sizing: content-box;
            box-shadow: 0 3px 10px rgba(0,0,0,0.2);
            transition: transform 0.2s ease;
        }
        #cx-settings-btn:hover { transform: scale(1.1); }
        #cx-settings-panel {
            position: fixed; bottom: 178px; right: 30px; z-index: 100000;
            width: 270px; background: #ffffff; border-radius: 12px;
            box-shadow: 0 8px 30px rgba(0,0,0,0.3);
            padding: 14px 16px; display: none; flex-direction: column; gap: 12px;
            font-family: system-ui, sans-serif;
        }
        #cx-settings-panel.show { display: flex; }
        .cx-settings-title { font-size: 14px; font-weight: bold; color: #333; padding-bottom: 8px; border-bottom: 1px solid #eee; }
        .cx-setting-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; cursor: pointer; user-select: none; }
        .cx-setting-label { display: flex; flex-direction: column; font-size: 13px; color: #333; }
        .cx-setting-label b { font-weight: 600; }
        .cx-setting-label i { font-style: normal; font-size: 11px; color: #999; margin-top: 2px; }
        .cx-switch { position: relative; width: 40px; height: 22px; border-radius: 11px; background: #c0c0c0; flex-shrink: 0; transition: background 0.2s; }
        .cx-switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,0.3); transition: left 0.2s; }
        .cx-switch.on { background: #4CAF50; }
        .cx-switch.on::after { left: 20px; };
        `;
        document.head.appendChild(settingsCss);

        const settingBtn = document.createElement('button');
        settingBtn.id = 'cx-settings-btn';
        settingBtn.setAttribute('aria-label', '脚本设置');
        settingBtn.setAttribute('title', '脚本设置');
        settingBtn.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" stroke="white" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>';
        document.body.appendChild(settingBtn);

        const settingsPanel = document.createElement('div');
        settingsPanel.id = 'cx-settings-panel';
        document.body.appendChild(settingsPanel);

        function renderSettingsPanel() {
            settingsPanel.innerHTML = '';
            const title = document.createElement('div');
            title.className = 'cx-settings-title';
            title.textContent = '⚙️ 脚本设置';
            settingsPanel.appendChild(title);

            SETTING_ITEMS.forEach(function (item) {
                const row = document.createElement('div');
                row.className = 'cx-setting-row';
                const label = document.createElement('span');
                label.className = 'cx-setting-label';
                const nameEl = document.createElement('b');
                nameEl.textContent = item.label;
                const descEl = document.createElement('i');
                descEl.textContent = item.desc;
                label.appendChild(nameEl);
                label.appendChild(descEl);
                const sw = document.createElement('span');
                sw.className = 'cx-switch' + (settings[item.key] ? ' on' : '');
                sw.setAttribute('role', 'switch');
                sw.setAttribute('aria-checked', settings[item.key] ? 'true' : 'false');
                row.addEventListener('click', function () {
                    settings[item.key] = !settings[item.key];
                    saveSettings();
                    sw.classList.toggle('on', settings[item.key]);
                    sw.setAttribute('aria-checked', settings[item.key] ? 'true' : 'false');
                });
                row.appendChild(label);
                row.appendChild(sw);
                settingsPanel.appendChild(row);
            });
        }

        settingBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            renderSettingsPanel();
            settingsPanel.classList.toggle('show');
        });
        settingsPanel.addEventListener('click', function (e) { e.stopPropagation(); });
        document.addEventListener('click', function (e) {
            if (settingsPanel.classList.contains('show') && !settingsPanel.contains(e.target) && e.target !== settingBtn) {
                settingsPanel.classList.remove('show');
            }
        });

        btn.onclick = mainFlow;
    }

    function setProgress(done, total, extra) {
        if (!progressText) return;
        if (done === null || done === undefined) {
            progressText.classList.remove('show');
            progressText.textContent = '';
            return;
        }
        progressText.textContent = extra ? `${extra} ${done}/${total}` : `${done}/${total}`;
        progressText.classList.add('show');
    }

    function setRing(percent, color = RING_COLOR) {
        // 限幅 + 去重，避免每次进度都重写样式表触发样式重算
        const p = Math.max(0, Math.min(100, Number(percent) || 0));
        const key = p + '|' + color;
        if (key === lastRingKey) return;
        lastRingKey = key;

        const host = document.head || document.documentElement;
        if (!host) return;
        let dynamicStyle = document.getElementById('dynamic-progress-style');
        if (!dynamicStyle) {
            dynamicStyle = document.createElement('style');
            dynamicStyle.id = 'dynamic-progress-style';
            host.appendChild(dynamicStyle);
        }
        dynamicStyle.textContent = `#cx-download-btn::before{background:conic-gradient(${color} ${p}%, transparent ${p}%) !important;}`;
    }

    function safeConfirm(message) {
        try {
            if (typeof window.confirm === 'function') {
                return window.confirm(message);
            }
        } catch (e) {
            // 失败时按「取消」处理（安全失败模式），避免在受限环境下盲目批量请求
            console.warn('confirm 调用失败，已按“取消”处理:', e);
            return false;
        }
        try { window.alert(message); } catch (_) {}
        return false;
    }

    // ==========================================
    // 3. 自动滚动预加载
    // ==========================================
    async function preloadLazyImages(maxWait = 2000) {
        const startY = window.scrollY;
        const step = Math.max(300, window.innerHeight * 0.8);
        let y = 0;
        let steps = 0;
        let lastHeight = document.documentElement.scrollHeight;
        let stagnant = 0;

        while (steps < MAX_PRELOAD_STEPS) {
            const total = document.documentElement.scrollHeight;
            if (y > total) break;
            window.scrollTo(0, y);
            await sleep(120);

            const nowHeight = document.documentElement.scrollHeight;
            if (nowHeight > lastHeight) {
                lastHeight = nowHeight;
                stagnant = 0;
            } else {
                stagnant++;
            }

            y += step;
            steps++;

            // 已滚过当前文档底部且高度连续不变，说明懒加载收敛，提前结束
            if (y >= nowHeight && stagnant >= PRELOAD_STAGNANT_LIMIT) break;
        }

        window.scrollTo(0, document.documentElement.scrollHeight);
        await sleep(maxWait);
        window.scrollTo(0, startY);
        await sleep(100);

        const imgs = Array.from(document.querySelectorAll('img'));
        await Promise.all(imgs.map(img => new Promise(resolve => {
            if (img.complete && img.naturalWidth > 0) return resolve();
            let settled = false;
            let timer = null;
            const finish = () => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                img.removeEventListener('load', finish);
                img.removeEventListener('error', finish);
                resolve();
            };
            timer = setTimeout(finish, 3000);
            img.addEventListener('load', finish, { once: true });
            img.addEventListener('error', finish, { once: true });
        })));
    }

    // ==========================================
    // 4. 打分识别 + 排序
    // ==========================================
    function scoreImage(img) {
        const src = img.src || '';
        const w = img.naturalWidth || 0;
        const h = img.naturalHeight || 0;
        let score = 0;

        if (w >= 600 && h >= 400) score += 3;
        else if (w >= 300) score += 2;
        else if (w >= 150) score += 1;

        if (/ananas|chaoxing|yuketang|xuetangx|slide|page|ppt|courseware/i.test(src)) score += 2;
        if (/\.(jpe?g|png|webp)(\?|$)/i.test(src)) score += 1;

        if (/avatar|icon|logo|emoji|sprite|badge/i.test(src)) score -= 5;
        if (w < 100 || h < 100) score -= 3;

        const cls = classOf(img.closest('[class]')) + ' ' + classOf(img.parentElement);
        if (/slide|page|ppt|canvas|preview/i.test(cls)) score += 2;

        return score;
    }

    // 增强版页码提取：query 参数降级为最后兜底，各来源分开匹配避免跨字段误判
    function extractPageNum(img) {
        let pathname = '';
        let qPage = null;
        try {
            const u = new URL(img.src, location.href);
            pathname = u.pathname || '';
            const p = u.searchParams.get('page') || u.searchParams.get('slide') || u.searchParams.get('p');
            if (p && /^\d{1,4}$/.test(p)) qPage = parseInt(p, 10);
        } catch (_) {
            pathname = String(img.src || '').split(/[?#]/)[0];
        }
        const fileName = pathname.split('/').pop() || '';

        // 1) page/slide/p 前缀 + 数字（如 page5、slide_12、p-3）
        const prefixed = fileName.match(/(?:page|slide|p)[-_]?(\d{1,4})(?=\.|$)/i);
        if (prefixed) return parseInt(prefixed[1], 10);

        // 2) 文件名中的独立数字（排除扩展名），取最后一组
        const base = fileName.replace(/\.(jpe?g|png|webp|gif|bmp|avif)$/i, '');
        const nums = base.match(/\d{1,4}/g);
        if (nums && nums.length) {
            return parseInt(nums[nums.length - 1], 10);
        }

        // 3) pathname 中的数字串（限定路径部分，排除 query，避免 ?v=3 版本号误匹配）
        const pathMatch = pathname.match(/(\d{1,4})(?=\.(?:jpe?g|png|webp)|\/|$)/i);
        if (pathMatch) return parseInt(pathMatch[1], 10);

        // 4) data-page 显式页码
        const dp = String((img.dataset && img.dataset.page) || '').trim();
        if (/^\d{1,4}$/.test(dp)) return parseInt(dp, 10);

        // 5) alt 文本页码（"3" 或 "第 3 页"），单独匹配避免拼接串误判
        const alt = String(img.alt || '');
        const altExact = alt.match(/^\s*(\d{1,4})\s*$/);
        if (altExact) return parseInt(altExact[1], 10);
        const altCn = alt.match(/第\s*(\d{1,4})\s*页/);
        if (altCn) return parseInt(altCn[1], 10);

        // 6) 最后才用 query 参数
        if (qPage !== null) return qPage;

        return null;
    }

    // 取 URL 的路径前缀（去掉文件名），用于同源聚类
    function pathPrefix(src) {
        try {
            const u = new URL(src, location.href);
            const parts = u.pathname.split('/');
            parts.pop();
            return u.host + parts.join('/');
        } catch (_) {
            return '';
        }
    }

    function sortImages(imgs) {
        const withMeta = imgs.map((img, domIndex) => {
            const rect = img.getBoundingClientRect();
            return {
                img,
                domIndex,
                page: extractPageNum(img),
                prefix: pathPrefix(img.src),
                top: rect.top + window.scrollY,
                left: rect.left,
                height: rect.height || 0
            };
        });

        // 按路径前缀聚类，取最大簇
        const groups = new Map();
        for (const m of withMeta) {
            if (!groups.has(m.prefix)) groups.set(m.prefix, []);
            groups.get(m.prefix).push(m);
        }
        let bestGroup = withMeta;
        let bestSize = 0;
        for (const g of groups.values()) {
            if (g.length > bestSize) {
                bestSize = g.length;
                bestGroup = g;
            }
        }

        // 保护：最大簇占比过低（图片分散在不同 CDN 路径）时回退到全部候选
        if (withMeta.length > 0 && bestGroup.length / withMeta.length < 0.5) {
            bestGroup = withMeta;
        }

        const withPage = bestGroup.filter(m => m.page !== null);

        // 同簇内页码命中率 >= 60% 才按页码排序
        if (withPage.length >= bestGroup.length * 0.6) {
            return bestGroup.sort((a, b) => {
                if (a.page !== null && b.page !== null) return a.page - b.page;
                if (a.page !== null) return -1;
                if (b.page !== null) return 1;
                return a.domIndex - b.domIndex;
            }).map(m => m.img);
        }

        const heights = bestGroup.map(m => m.height).filter(h => h > 0).sort((a, b) => a - b);
        const medianH = heights.length ? heights[Math.floor(heights.length / 2)] : 50;
        const rowHeight = Math.max(50, medianH * 0.6);

        return bestGroup.sort((a, b) => {
            const rowA = Math.round(a.top / rowHeight);
            const rowB = Math.round(b.top / rowHeight);
            if (rowA !== rowB) return rowA - rowB;
            if (Math.abs(a.left - b.left) > 5) return a.left - b.left;
            return a.domIndex - b.domIndex;
        }).map(m => m.img);
    }

    function getSortedImages() {
        const allImgs = Array.from(document.querySelectorAll('img'));
        const candidates = allImgs
            .map(img => ({ img, score: scoreImage(img) }))
            .filter(({ img, score }) => score >= 3 && img.src && img.src.includes('http'))
            .map(({ img }) => img);

        const seen = new Set();
        const unique = candidates.filter(img => {
            if (seen.has(img.src)) return false;
            seen.add(img.src);
            return true;
        });

        return sortImages(unique);
    }

    // ==========================================
    // 5. 请求层（目标校验 + 动态超时 + 凭证策略）
    // ==========================================
    function parseUrl(raw) {
        try {
            return new URL(raw, location.href);
        } catch (_) {
            return null;
        }
    }

    // 多段公共后缀（edu.cn / co.uk 等），避免把 a.edu.cn 与 b.edu.cn 误判为同站
    const MULTI_PART_SUFFIX = new Set([
        'edu.cn', 'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'ac.cn',
        'co.uk', 'org.uk', 'ac.uk', 'com.hk', 'com.tw', 'com.au', 'co.jp', 'co.kr'
    ]);

    // 「同站」判定：IPv4/IPv6 整体比较，域名取注册域（含多段公共后缀）
    function hostKey(u) {
        const h = String((u && u.hostname) || '').toLowerCase().replace(/^\[|\]$/g, '');
        if (!h) return '';
        if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':')) return h;
        const parts = h.split('.');
        if (parts.length <= 2) return h;
        const last2 = parts.slice(-2).join('.');
        if (MULTI_PART_SUFFIX.has(last2) && parts.length >= 3) return parts.slice(-3).join('.');
        return last2;
    }

    // 内网/本地目标判定（SSRF 第一道闸）
    // 覆盖：IPv4 私有段与环回、链路本地、IPv6 字面量（ULA/link-local/映射地址无法逐一枚举，一律视为内网）、
    //      单标签主机名（http://intranet/ 这类无法经 DNS 公开解析的名字）、常见内部后缀
    function isPrivateHostname(rawHost) {
        const host = String(rawHost || '').toLowerCase().replace(/^\[|\]$/g, '');
        if (!host) return false;
        // 任意 IPv6 字面量：含冒号即按内网处理（公网课件站不会用 IPv6 字面量取图）
        if (host.includes(':')) return true;
        // 无点主机名：几乎必为内网短名，或 localhost 变体
        if (!host.includes('.')) return true;
        return /^127\./.test(host) || /^0\./.test(host) || /^10\./.test(host)
            || /^192\.168\./.test(host) || /^169\.254\./.test(host)
            || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
            || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.intranet')
            || host.endsWith('.localhost');
    }

    function fatalError(message) {
        const e = new Error(message);
        e.fatal = true; // 策略性拒绝：不可重试
        return e;
    }

    // 请求目标校验：协议白名单 + 公网页面禁止访问内网（防 SSRF）
    function checkFetchTarget(u) {
        if (!u) throw fatalError('URL 无法解析');
        if (!PROTOCOL_ALLOW.test(u.protocol)) throw fatalError('已阻止非 http(s) 请求: ' + u.protocol);
        const pagePrivate = isPrivateHostname(location.hostname);
        if (!pagePrivate && isPrivateHostname(u.hostname)) {
            throw fatalError('已阻止公网页面访问内网地址: ' + u.hostname);
        }
        return u;
    }

    // 重定向后二次校验：即使已发出请求，也不让内网响应进入处理管线
    function assertNotInternalRedirect(resolvedUrl) {
        const fin = parseUrl(resolvedUrl);
        if (!fin) return null;
        if (!isPrivateHostname(location.hostname) && isPrivateHostname(fin.hostname)) {
            throw fatalError('重定向目标为内网地址，已丢弃响应: ' + fin.hostname);
        }
        return fin;
    }

    function isSameSite(u) {
        const page = parseUrl(location.href);
        return !!page && hostKey(u) !== '' && hostKey(u) === hostKey(page);
    }

    // 日志脱敏：去掉 query 与长随机路径段，避免签名 token / session 参数落进控制台
    function redactUrl(raw) {
        const s = String(raw || '');
        const noQuery = s.split('?')[0].split('#')[0];
        return noQuery.replace(/\/[A-Za-z0-9_\-]{24,}(?=\/|$)/g, '/***');
    }

    function pickTimeout(url) {
        // 大图 / 已知大文件路径特征，使用长超时
        if (/\.(png|webp|jpe?g)(\?|$)/i.test(url) && /large|original|raw|full/i.test(url)) {
            return FETCH_TIMEOUT_LARGE;
        }
        return FETCH_TIMEOUT_BASE;
    }

    // 带大小上限的响应体读取（流式累加，超限立即取消，避免把超大响应整体读入内存）
    async function readBodyWithLimit(response, limit) {
        const lenHeader = Number(response.headers.get('content-length') || 0);
        if (lenHeader && lenHeader > limit) {
            throw fatalError(`响应体过大(${lenHeader} 字节)，已拒绝`);
        }
        if (!response.body || typeof response.body.getReader !== 'function') {
            const blob = await response.blob();
            if (blob.size > limit) throw fatalError('响应体过大，已拒绝');
            return blob;
        }
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                total += value.byteLength;
                if (total > limit) {
                    try { await reader.cancel(); } catch (_) {}
                    throw fatalError(`响应体过大(>${limit} 字节)，已中止`);
                }
                chunks.push(value);
            }
        } finally {
            try { reader.releaseLock(); } catch (_) {}
        }
        const type = String(response.headers.get('content-type') || '').split(';')[0].trim();
        return new Blob(chunks, type ? { type } : undefined);
    }

    // 重定向预检：不依赖 GM 管理器是否支持 redirect 选项。
    // 用 no-cors + redirect:'manual' 只取响应头：3xx 会得到 opaqueredirect（同源则是 basic + 3xx 状态），
    // 此时直接判失败，全程不会跟随跳转。这是唯一能在「老版 TM 忽略 redirect 选项」时仍然拦住 302 的手段。
    // 代价：每个 URL 多一次只到响应头的请求（缓存命中后不再重复）。
    const REDIRECT_PROBE_CACHE = new Set();

    async function assertNoRedirectTarget(u, credentials, allowFollow) {
        if (ALLOW_REDIRECT_FOLLOW || allowFollow) return;
        if (REDIRECT_PROBE_CACHE.has(u.href)) return;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_PROBE);
        let verified = false;
        try {
            const r = await fetch(u.href, {
                mode: 'no-cors',
                redirect: 'manual',
                credentials,
                signal: controller.signal
            });
            const redirected = r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400);
            if (redirected) {
                throw fatalError('目标发生重定向，已按安全策略拒绝跟随（防 SSRF 跳板）');
            }
            verified = true;
        } catch (e) {
            if (e && e.fatal) throw e;
            if (STRICT_REDIRECT_PROBE) {
                throw fatalError('无法确认目标是否跳转，已跳过：' + (e && e.message ? e.message : e));
            }
        } finally {
            clearTimeout(timer);
            // 只要响应头就够了，立即中断，避免把大图整份拉下来
            try { controller.abort(); } catch (_) {}
            if (verified) REDIRECT_PROBE_CACHE.add(u.href);
        }
    }

    function gmFetchBlob(url, timeout, anonymous, allowFollow) {
        const follow = ALLOW_REDIRECT_FOLLOW || !!allowFollow;
        return new Promise((resolve, reject) => {
            if (typeof GM_xmlhttpRequest !== 'function') {
                return reject(new Error('GM_xmlhttpRequest 不可用'));
            }
            let settled = false;
            let timer = null;
            let req = null;
            const done = (fn, arg) => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                fn(arg);
            };
            try {
                req = GM_xmlhttpRequest({
                    method: 'GET',
                    url,
                    responseType: 'blob',
                    timeout: timeout,
                    anonymous: !!anonymous, // 跨站不带 Cookie，避免被页面操纵成 CSRF 跳板
                    // 关键修复：3xx 一律按错误处理，绝不跟随。
                    // 之前的版本只在 onload 里用 finalUrl 事后校验，请求其实已经打到内网了（盲 SSRF/CSRF）。
                    // 注意：该选项需要 Tampermonkey build 6180+ 才生效；老版本会退化成「跟随 + 事后校验」。
                    // 例外：用户在失败重试时对「指定图片」显式授权跟随（follow），此时落地仍强制校验 finalUrl。
                    redirect: follow ? 'follow' : 'error',
                    onload: res => {
                        if (res.status < 200 || res.status >= 300) {
                            return done(reject, new Error(`HTTP ${res.status}`));
                        }
                        try {
                            // 兜底：管理器未实现 redirect 选项时，这里至少能拦住内网响应入库
                            if (res.finalUrl) assertNotInternalRedirect(res.finalUrl);
                        } catch (e) {
                            return done(reject, e);
                        }
                        const blob = res.response;
                        if (!blob) return done(reject, new Error('响应体为空'));
                        if (blob.size > MAX_BLOB_BYTES) {
                            return done(reject, fatalError(`响应体过大(${blob.size} 字节)，已丢弃`));
                        }
                        done(resolve, blob);
                    },
                    onerror: () => done(reject, new Error(
                        follow ? '网络错误' : '请求被拒（发生重定向或网络错误）'
                    )),
                    ontimeout: () => done(reject, new Error('超时')),
                    onabort: () => done(reject, new Error('已中止'))
                });
            } catch (e) {
                return reject(e);
            }
            // redirect 选项会强制 fetch 模式，部分管理器下 details.timeout 会失效，这里自行兜底
            timer = setTimeout(() => {
                try { if (req && typeof req.abort === 'function') req.abort(); } catch (_) {}
                done(reject, new Error('超时'));
            }, timeout + 500);
        });
    }

    async function fetchBlob(url, timeoutOverride, options) {
        const u = checkFetchTarget(parseUrl(url));
        const timeout = timeoutOverride || pickTimeout(u.href);
        const sameSite = isSameSite(u);
        const credMode = (sameSite || ALLOW_CROSS_SITE_CREDENTIALS) ? 'include' : 'omit';
        // 单条 URL 级放行：仅当用户对该失败项显式授权过
        const allowFollow = !!(options && options.allowRedirectFollow) || REDIRECT_FOLLOW_ALLOWED.has(u.href);

        // 预检必须先做：GM 通道无法可靠禁止跳转（老版 TM 会忽略 redirect 选项）
        await assertNoRedirectTarget(u, credMode, allowFollow);

        let gmErr = null;
        try {
            return await gmFetchBlob(u.href, timeout, !sameSite && !ALLOW_CROSS_SITE_CREDENTIALS, allowFollow);
        } catch (e) {
            if (e && e.fatal) throw e;   // 策略拒绝不再降级尝试
            gmErr = e;
        }

        // 回退 fetch：先匿名（omit），再按策略决定是否带凭证（include）
        const tryFetch = async (credentials) => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), Math.min(timeout, FETCH_TIMEOUT_FALLBACK));
            try {
                const follow = ALLOW_REDIRECT_FOLLOW || allowFollow;
                const response = await fetch(u.href, {
                    credentials,
                    signal: controller.signal,
                    redirect: follow ? 'follow' : 'manual'
                });
                if (!follow) {
                    // manual 模式下 3xx 会变成 opaqueredirect / status 0，一律视为失败
                    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
                        throw fatalError('目标发生重定向，已按安全策略拒绝跟随');
                    }
                } else {
                    assertNotInternalRedirect(response.url);
                }
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                return await readBodyWithLimit(response, MAX_BLOB_BYTES);
            } finally {
                clearTimeout(timer);
            }
        };

        let omitErr = null;
        try {
            return await tryFetch('omit');
        } catch (e) {
            if (e && e.fatal) throw e;
            omitErr = e;
        }

        if (sameSite || ALLOW_CROSS_SITE_CREDENTIALS) {
            try {
                return await tryFetch('include');
            } catch (e2) {
                if (e2 && e2.fatal) throw e2;
                throw new Error(`所有请求方式均失败（GM: ${gmErr.message}；omit: ${omitErr.message}；include: ${e2.message}）`);
            }
        }

        // 跨站且未开启凭证放行：不再发起带 Cookie 的请求
        throw new Error(`所有请求方式均失败（GM: ${gmErr.message}；omit: ${omitErr.message}；跨站请求已禁止携带凭证）`);
    }

    // ==========================================
    // 6. 下载 + 压缩 + 缩略图 + 重试
    // ==========================================
    function decodeAndCompress(blob, withThumb) {
        return new Promise((resolve, reject) => {
            const objectUrl = URL.createObjectURL(blob);
            const img = new Image();
            img.onload = () => {
                try {
                    const naturalW = img.naturalWidth || img.width;
                    const naturalH = img.naturalHeight || img.height;
                    if (!naturalW || !naturalH) throw new Error('图片尺寸无效');
                    // 解压炸弹防护：单张图源像素过大直接跳过
                    if (naturalW * naturalH > MAX_SOURCE_PIXELS) {
                        throw new Error(`图片像素过大(${naturalW}x${naturalH})，已跳过`);
                    }

                    let width = naturalW;
                    let height = naturalH;
                    if (width > MAX_IMG_WIDTH) {
                        height = Math.round((height * MAX_IMG_WIDTH) / width) || 1;
                        width = MAX_IMG_WIDTH;
                    }

                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) throw new Error('画布不可用');
                    ctx.fillStyle = '#FFFFFF';
                    ctx.fillRect(0, 0, width, height);
                    ctx.drawImage(img, 0, 0, width, height);
                    const base64 = canvas.toDataURL('image/jpeg', 0.8);

                    // 缩略图统一走小 canvas 生成；不生成时保持 null，由使用方回退 base64
                    let thumbBase64 = null;
                    if (withThumb) {
                        const tw = Math.min(THUMB_MAX_WIDTH, width);
                        const th = Math.max(1, Math.round((height * tw) / width));
                        const tCanvas = document.createElement('canvas');
                        tCanvas.width = tw;
                        tCanvas.height = th;
                        const tCtx = tCanvas.getContext('2d');
                        if (tCtx) {
                            tCtx.fillStyle = '#FFFFFF';
                            tCtx.fillRect(0, 0, tw, th);
                            tCtx.drawImage(canvas, 0, 0, tw, th);
                            thumbBase64 = tCanvas.toDataURL('image/jpeg', 0.7);
                        }
                        tCanvas.width = 0;
                        tCanvas.height = 0;
                    }

                    canvas.width = 0;
                    canvas.height = 0;
                    URL.revokeObjectURL(objectUrl);
                    resolve({ base64, thumbBase64 });
                } catch (err) {
                    URL.revokeObjectURL(objectUrl);
                    reject(err);
                }
            };
            img.onerror = () => {
                URL.revokeObjectURL(objectUrl);
                reject(new Error('图片解码失败'));
            };
            img.src = objectUrl;
        });
    }

    async function fetchAndCompress(url, retries = 2, withThumb = true, options = null) {
        const startedAt = Date.now();
        for (let attempt = 0; attempt <= retries; attempt++) {
            if (Date.now() - startedAt > IMAGE_TOTAL_BUDGET) {
                return { url, status: 'error', error: '单图处理超出时间预算' };
            }
            // 首次用动态超时，重试改用短超时，避免最坏情况无限拉长
            const timeout = attempt === 0 ? undefined : FETCH_TIMEOUT_FALLBACK;
            try {
                const blob = await fetchBlob(url, timeout, options);
                if (!blob || blob.size < MIN_IMAGE_BYTES) throw new Error('文件过小，可能非图片');
                const { base64, thumbBase64 } = await decodeAndCompress(blob, withThumb);
                return { url, status: 'ok', base64, thumbBase64 };
            } catch (e) {
                // 策略性拒绝（内网目标/非 http(s)/重定向/超大响应）不重试，避免放大请求
                if (e && e.fatal) {
                    return { url, status: 'error', error: e.message, redirectBlocked: REDIRECT_BLOCKED_HINT.test(e.message) };
                }
                if (attempt === retries) {
                    console.warn('最终失败:', redactUrl(url), e && e.message ? e.message : e);
                    const msg = e && e.message ? e.message : String(e);
                    return { url, status: 'error', error: msg, redirectBlocked: REDIRECT_BLOCKED_HINT.test(msg) };
                }
                await sleep(500 * Math.pow(2, attempt));
            }
        }
        return { url, status: 'error', error: '未知失败' };
    }

    async function fetchOriginalBlob(url) {
        const blob = await fetchBlob(url); // 单条 URL 级放行由 REDIRECT_FOLLOW_ALLOWED 自动生效
        if (!blob || blob.size < MIN_ORIGINAL_BYTES) throw new Error('原图过小');
        return blob;
    }

    // ==========================================
    // 7. 文件名工具
    // ==========================================
    const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

    // MIME → 扩展名白名单（避免 image/svg+xml 被拼成 .svg+xml）
    // 使用无原型对象，防止 blob.type 传入 "constructor"/"__proto__" 时命中原型链
    // 注意：svg 会被显式识别为 'svg'，但 ZIP 写入前必须拦截——解压后打开 SVG 可能执行内嵌脚本
    const MIME_EXT_MAP = Object.create(null);
    MIME_EXT_MAP['image/jpeg'] = 'jpg';
    MIME_EXT_MAP['image/jpg'] = 'jpg';
    MIME_EXT_MAP['image/png'] = 'png';
    MIME_EXT_MAP['image/webp'] = 'webp';
    MIME_EXT_MAP['image/gif'] = 'gif';
    MIME_EXT_MAP['image/bmp'] = 'bmp';
    MIME_EXT_MAP['image/avif'] = 'avif';
    MIME_EXT_MAP['image/svg+xml'] = 'svg';

    function extForBlob(blob, url) {
        const type = String((blob && blob.type) || '').toLowerCase().split(';')[0].trim();
        if (Object.prototype.hasOwnProperty.call(MIME_EXT_MAP, type)) return MIME_EXT_MAP[type];
        const clean = String(url || '').split(/[?#]/)[0];
        const m = /\.([a-z0-9]{2,5})$/i.exec(clean);
        if (m) {
            const ext = m[1].toLowerCase();
            if (/^(jpe?g|png|webp|gif|bmp|avif|svg)$/.test(ext)) {
                return ext === 'jpeg' ? 'jpg' : ext;
            }
        }
        return 'png';
    }

    function inferBaseName() {
        const titleSelectors = [
            '.chapter-title', '.course-title', '.ppt-title', '.slide-title',
            'h1', 'h2', '.title', '[class*="title"]'
        ];
        for (const sel of titleSelectors) {
            const el = document.querySelector(sel);
            const text = el?.textContent?.trim();
            if (text && text.length >= 2 && text.length <= 60) {
                return sanitizeFileName(text);
            }
        }
        const docTitle = (document.title || '').trim();
        if (docTitle) {
            const cleaned = docTitle
                .replace(/\s*[-_|]\s*(超星学习通|学习通|雨课堂|学堂在线|.*?教育.*?平台).*$/i, '')
                .trim();
            if (cleaned) return sanitizeFileName(cleaned);
        }
        return DEFAULT_PREFIX_FALLBACK;
    }

    function sanitizeFileName(name, maxLen = 80) {
        let s = String(name || '')
            .replace(/[\x00-\x1F\x7F]/g, '_')       // 控制字符（含 \r \n \t）
            .replace(/[\\/:*?"<>|]/g, '_')          // 路径分隔符与 Windows 非法字符，防路径穿越
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/^\.+$/, '')
            .replace(/[. ]+$/g, '');
        if (!s) s = DEFAULT_PREFIX_FALLBACK;

        // Windows 保留名：纯名与「保留名.扩展名」都非法（CON.txt / NUL.png）
        const baseName = s.split('.')[0];
        if (WINDOWS_RESERVED.test(s) || WINDOWS_RESERVED.test(baseName)) {
            s = '_' + s;
        }

        // 按码点截断，避免切断代理对（emoji 文件名）
        if (Array.from(s).length > maxLen) {
            s = Array.from(s).slice(0, maxLen).join('').trim() || DEFAULT_PREFIX_FALLBACK;
        }
        return s;
    }

    function pageFileName(prefix, index, total, ext) {
        const pad = Math.max(2, String(total).length);
        const num = String(index + 1).padStart(pad, '0');
        return `${prefix}_${num}.${ext}`;
    }

    // ==========================================
    // 8. 预览界面（按钮顺序固定，长任务互斥）
    // ==========================================
    function showPreviewUI(results, urls) {
        const overlay = document.createElement('div');
        overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
            background: rgba(0,0,0,0.85); z-index: 999999; display: flex; flex-direction: column;
            align-items: center; justify-content: center; font-family: system-ui, sans-serif;
        `;

        const contentBox = document.createElement('div');
        contentBox.style.cssText = `
            width: 90%; height: 80%; background: #fff; border-radius: 12px;
            display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);
        `;

        const toolbar = document.createElement('div');
        toolbar.style.cssText = `
            padding: 15px 20px; background: #f5f5f5; border-bottom: 1px solid #ddd;
            display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;
        `;

        const titleEl = document.createElement('h3');
        titleEl.style.cssText = 'margin:0; color:#333;';

        // 版本徽标：不用开控制台就能确认 Tampermonkey 里跑的是哪一版（避免装错/旧副本继续测）
        const versionEl = document.createElement('span');
        versionEl.style.cssText = 'font-size:11px;color:#888;margin-top:2px;display:block;';
        const deps = depsState();
        const depNote = (deps.jsPDF && deps.JSZip) ? '' : ' · 内置写出';
        versionEl.textContent = `v${SCRIPT_VERSION} · ${ALLOW_REDIRECT_FOLLOW ? '跟随跳转' : '严格拦截302'}${depNote}`;
        versionEl.setAttribute('title', '当前运行的脚本版本；与文件版本不一致说明管理器里是旧副本');

        const titleWrap = document.createElement('div');
        titleWrap.style.cssText = 'display:flex;flex-direction:column;';
        titleWrap.appendChild(titleEl);
        titleWrap.appendChild(versionEl);
        toolbar.appendChild(titleWrap);

        function refreshTitle() {
            const okCount = results.filter(r => r && r.status === 'ok').length;
            const failCount = results.length - okCount;
            titleEl.innerHTML = `预览: 共 ${okCount} 张有效图片${failCount ? `，<span style="color:#f44336">${failCount} 张失败</span>` : ''}`;
        }
        refreshTitle();

        const btnGroup = document.createElement('div');
        btnGroup.style.cssText = 'display: flex; align-items: center; flex-wrap: wrap; gap: 10px;';
        // 修复：容器创建即挂载到工具栏，否则按钮全挂在游离节点上（界面上看不到 ZIP/PDF）
        toolbar.appendChild(btnGroup);
        const btnStyle = `padding: 8px 16px; border: none; border-radius: 6px; cursor: pointer; font-weight: bold; color:white; transition: opacity 0.2s;`;

        const nameRow = document.createElement('div');
        nameRow.style.cssText = `
            padding: 12px 20px; background: #fff; border-bottom: 1px solid #eee;
            display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
        `;
        const nameLabel = document.createElement('label');
        nameLabel.innerText = '文件名前缀：';
        nameLabel.style.cssText = 'font-size: 13px; color: #555; font-weight: bold;';
        nameLabel.setAttribute('for', 'cx-filename-prefix');

        const nameInput = document.createElement('input');
        nameInput.id = 'cx-filename-prefix';
        nameInput.type = 'text';
        nameInput.value = inferBaseName();
        nameInput.setAttribute('aria-label', '下载文件名前缀');
        nameInput.style.cssText = `
            flex: 1; min-width: 200px; padding: 8px 12px; font-size: 14px;
            border: 1px solid #ccc; border-radius: 6px; outline: none;
        `;
        nameInput.addEventListener('focus', () => nameInput.style.borderColor = '#4CAF50');
        nameInput.addEventListener('blur', () => {
            nameInput.style.borderColor = '#ccc';
            nameInput.value = sanitizeFileName(nameInput.value);
        });

        const nameHint = document.createElement('span');
        nameHint.style.cssText = 'font-size: 12px; color: #999;';
        nameHint.innerText = '示例：' + pageFileName(sanitizeFileName(nameInput.value), 0, 99, 'png');

        nameInput.addEventListener('input', () => {
            const p = sanitizeFileName(nameInput.value);
            nameHint.innerText = '示例：' + pageFileName(p, 0, 99, 'png');
        });

        nameRow.appendChild(nameLabel);
        nameRow.appendChild(nameInput);
        nameRow.appendChild(nameHint);

        const getPrefix = () => sanitizeFileName(nameInput.value || DEFAULT_PREFIX_FALLBACK);

        // 长任务互斥：ZIP / PDF / 重试同一时刻只允许一个，避免内存与带宽叠加
        let busy = false;

        // ---- 按钮：先全部创建，再按固定顺序插入 ----

        // 重试按钮（始终存在，无失败项时隐藏，保证视觉顺序稳定）
        const retryBtn = document.createElement('button');
        retryBtn.style.cssText = btnStyle + 'background-color: #FF9800;';
        retryBtn.onmouseenter = () => retryBtn.style.opacity = '0.8';
        retryBtn.onmouseleave = () => retryBtn.style.opacity = '1';
        retryBtn.onclick = async () => {
            if (busy || retryBtn.disabled) return;
            const failedIdx = results.map((r, i) => (r && r.status === 'ok') ? -1 : i).filter(i => i >= 0);
            if (!failedIdx.length) return;

            // 失败原因是「302 被安全策略拦截」时，给出单条 URL 级放行选项：
            // 只放行这几条（不是全局开关），跳转落地后仍校验内网地址。
            const blockedIdx = failedIdx.filter(i => results[i] && results[i].redirectBlocked);
            const allowedNow = new Set();
            if (blockedIdx.length) {
                const ok = safeConfirm(
                    `有 ${blockedIdx.length} 页因「302 跳转」被安全策略拦截。\n\n` +
                    `如果该站点图片依赖跳转（如云存储签名 URL），可以对这几页放行跟随：\n` +
                    `· 只放行这几条 URL，其余仍严格拦截\n` +
                    `· 跳转落地后仍校验，目标是内网地址则丢弃\n` +
                    `· 代价：这一次跳转请求会先发出（无法事前得知跳转目标）\n\n` +
                    `是否放行并重试？`
                );
                if (ok) {
                    for (const i of blockedIdx) {
                        const raw = urls[i];
                        const norm = parseUrl(raw);
                        REDIRECT_FOLLOW_ALLOWED.add(raw);
                        if (norm) REDIRECT_FOLLOW_ALLOWED.add(norm.href);
                        allowedNow.add(i);
                    }
                }
            }

            busy = true;
            retryBtn.innerText = '重试中...';
            retryBtn.disabled = true;
            try {
                for (const i of failedIdx) {
                    results[i] = await fetchAndCompress(urls[i], 2, true, { allowRedirectFollow: allowedNow.has(i) });
                }
                renderGallery();
                refreshTitle();
            } catch (e) {
                console.error('重试异常:', e);
            } finally {
                busy = false;
                refreshRetryBtn();
            }
        };

        function refreshRetryBtn() {
            const failCount = results.filter(r => !r || r.status !== 'ok').length;
            if (failCount === 0) {
                retryBtn.style.display = 'none';
                retryBtn.disabled = true;
                return;
            }
            retryBtn.style.display = '';
            retryBtn.innerText = `重试失败项(${failCount})`;
            retryBtn.disabled = false;
        }

        // ZIP：并发拉取原图，语义化进度，按页序写入
        const zipBtn = document.createElement('button');
        const zipLabel = '下载原图(ZIP)';
        zipBtn.innerText = zipLabel;
        zipBtn.style.cssText = btnStyle + 'background-color: #2196F3;';
        zipBtn.onmouseenter = () => zipBtn.style.opacity = '0.8';
        zipBtn.onmouseleave = () => zipBtn.style.opacity = '1';
        zipBtn.onclick = async () => {
            if (busy || zipBtn.disabled) return;
            // 同样只信任词法绑定，并校验原型链上的关键方法，拒绝被页面替换的假实现
            const zipOk = typeof JSZip === 'function'
                && JSZip.prototype
                && typeof JSZip.prototype.file === 'function'
                && typeof JSZip.prototype.generateAsync === 'function';
            // 库缺失不再中断：改走内置 store 打包（不联网）
            if (!zipOk) {
                console.info('[网页预览PDF下载] 未检测到可用的 JSZip，改用内置 ZIP 写出（无需联网）');
            }
            const prefix = getPrefix();
            busy = true;
            zipBtn.disabled = true;
            zipBtn.innerText = '打包中...';
            let downloadUrl = null;
            try {
                const okIndices = results.map((r, i) => (r && r.status === 'ok') ? i : -1).filter(i => i >= 0);
                const totalOk = okIndices.length;
                if (!totalOk) {
                    alert('没有可打包的有效页面！');
                    return;
                }

                // 并发池拉取，结果写入固定槽位，保证打包顺序与页码一致
                const blobs = new Array(totalOk).fill(null);
                let cursor = 0;
                let processed = 0;
                let failed = 0;
                const zipWorkers = Array(Math.min(ZIP_CONCURRENCY, totalOk)).fill(null).map(async () => {
                    while (cursor < totalOk) {
                        const slot = cursor++;
                        const i = okIndices[slot];
                        try {
                            blobs[slot] = await fetchOriginalBlob(urls[i]);
                        } catch (e) {
                            console.warn('ZIP 拉取失败，跳过:', redactUrl(urls[i]), e && e.message ? e.message : e);
                            failed++;
                        }
                        processed++;
                        zipBtn.innerText = `打包中... 已处理 ${processed}/${totalOk}${failed ? `，失败 ${failed}` : ''}`;
                        await sleep(0);
                    }
                });
                await Promise.all(zipWorkers);

                const zip = zipOk ? new JSZip() : null;
                const entries = [];   // 内置写出用：与 zip.file 顺序一致
                let skippedSvg = 0;
                for (let slot = 0; slot < totalOk; slot++) {
                    const blob = blobs[slot];
                    if (!blob) continue;
                    const i = okIndices[slot];
                    const ext = extForBlob(blob, urls[i]);
                    // 安全：SVG 原图不入 ZIP。用户解压后双击会在浏览器里执行内嵌 <script>
                    if (ext === 'svg') {
                        skippedSvg++;
                        blobs[slot] = null;
                        continue;
                    }
                    const name = pageFileName(prefix, i, results.length, ext);
                    if (zip) zip.file(name, blob);
                    else entries.push({ name, blob });
                    blobs[slot] = null; // 及时释放引用
                }

                const content = zip ? await zip.generateAsync({ type: 'blob' }) : await buildZipBlob(entries);
                downloadUrl = URL.createObjectURL(content);
                const a = document.createElement('a');
                a.href = downloadUrl;
                a.download = `${prefix}_${Date.now()}.zip`;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                a.remove();

                if (failed || skippedSvg) {
                    const parts = [];
                    if (failed) parts.push(`${failed} 张拉取失败`);
                    if (skippedSvg) parts.push(`${skippedSvg} 张 SVG 已跳过（解压后打开可能执行脚本）`);
                    alert(`打包完成，但${parts.join('，')}，压缩包内页数少于预览。`);
                }
            } catch (e) {
                console.error('ZIP 打包失败:', e);
                alert('打包失败：' + (e && e.message ? e.message : e));
            } finally {
                // 大文件下载可能仍在进行，延迟释放，避免过早在途失效
                if (downloadUrl) setTimeout(() => URL.revokeObjectURL(downloadUrl), 60000);
                zipBtn.innerText = zipLabel;
                zipBtn.disabled = false;
                busy = false;
                refreshRetryBtn();
            }
        };

        const pdfBtn = document.createElement('button');
        pdfBtn.innerText = '确认无误，生成PDF';
        pdfBtn.style.cssText = btnStyle + 'background-color: #4CAF50;';
        pdfBtn.onmouseenter = () => pdfBtn.style.opacity = '0.8';
        pdfBtn.onmouseleave = () => pdfBtn.style.opacity = '1';
        pdfBtn.onclick = async () => {
            if (busy || pdfBtn.disabled) return;
            busy = true;
            pdfBtn.disabled = true;
            const prefix = getPrefix();
            const pdfLabel = pdfBtn.innerText;
            try {
                // 生成前给「被 302 拦截」的页一次机会，否则这些页会直接缺席 PDF
                const brokenIdx = results.map((r, i) => (r && r.status === 'ok') ? -1 : i).filter(i => i >= 0);
                const blockedIdx = brokenIdx.filter(i => results[i] && results[i].redirectBlocked);
                if (blockedIdx.length) {
                    const ok = safeConfirm(
                        `有 ${blockedIdx.length} 页因「302 跳转」被拦截，这些页会缺席 PDF。\n\n` +
                        `是否对这几页放行跟随并补取（只放行这几条，落地仍校验内网地址）？\n` +
                        `选「取消」则直接生成，PDF 会跳过这些页。`
                    );
                    if (ok) {
                        for (const i of blockedIdx) {
                            const norm = parseUrl(urls[i]);
                            REDIRECT_FOLLOW_ALLOWED.add(urls[i]);
                            if (norm) REDIRECT_FOLLOW_ALLOWED.add(norm.href);
                        }
                        for (let n = 0; n < brokenIdx.length; n++) {
                            const i = brokenIdx[n];
                            pdfBtn.innerText = `补取失败页 ${n + 1}/${brokenIdx.length}...`;
                            results[i] = await fetchAndCompress(urls[i], 2, true, { allowRedirectFollow: blockedIdx.includes(i) });
                        }
                        renderGallery();
                        refreshTitle();
                        refreshRetryBtn();
                    }
                }
                pdfBtn.innerText = pdfLabel;
                overlay.remove();
                await generatePDF(results, prefix);
            } catch (e) {
                console.error('PDF 生成失败:', e);
                alert('PDF 生成失败：' + (e && e.message ? e.message : e));
            } finally {
                busy = false;
                pdfBtn.innerText = pdfLabel;
            }
        };

        const closeBtn = document.createElement('button');
        closeBtn.innerText = '关闭';
        closeBtn.style.cssText = btnStyle + 'background-color: #f44336;';
        closeBtn.onmouseenter = () => closeBtn.style.opacity = '0.8';
        closeBtn.onmouseleave = () => closeBtn.style.opacity = '1';
        closeBtn.onclick = () => overlay.remove();

        // 固定顺序：重试 → ZIP → PDF → 关闭
        btnGroup.appendChild(retryBtn);
        btnGroup.appendChild(zipBtn);
        btnGroup.appendChild(pdfBtn);
        btnGroup.appendChild(closeBtn);
        refreshRetryBtn();

        // 画廊容器，重试时原地更新
        const gallery = document.createElement('div');
        gallery.style.cssText = `
            flex: 1; overflow-y: auto; padding: 20px; display: grid;
            grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 15px; background: #fafafa;
        `;

        function renderGallery() {
            gallery.innerHTML = '';
            results.forEach((res, i) => {
                const item = document.createElement('div');
                if (!res || res.status !== 'ok') {
                    item.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;border:1px dashed #f44336;padding:15px;border-radius:8px;color:#f44336;font-size:12px;text-align:center;background:#fff5f5;min-height:120px;';
                    const b = document.createElement('b');
                    b.textContent = `第 ${i + 1} 页加载失败`;
                    const span = document.createElement('span');
                    span.style.cssText = 'margin-top:6px;word-break:break-all;';
                    span.textContent = (res && res.error) || '未知错误';
                    item.appendChild(b);
                    item.appendChild(span);
                    if (res && res.redirectBlocked) {
                        const tip = document.createElement('span');
                        tip.style.cssText = 'margin-top:6px;color:#FF9800;';
                        tip.textContent = '可点「重试失败项」放行跳转后重取';
                        item.appendChild(tip);
                    }
                } else {
                    item.style.cssText = 'display:flex; flex-direction:column; align-items:center; border:1px solid #eee; padding:5px; border-radius:8px; background: #fff;';
                    const img = document.createElement('img');
                    img.src = res.thumbBase64 || res.base64;
                    img.alt = `第 ${i + 1} 页缩略图`;
                    img.style.cssText = 'width: 100%; height: auto; max-height: 200px; object-fit: contain; cursor: pointer;';
                    img.onclick = () => {
                        // 仅接受本脚本 canvas 产出的栅格 data URL（排除 svg+xml 等可执行变体）
                        const src = String(res.base64 || '');
                        if (!/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(src)) return;
                        const win = window.open();
                        if (!win) return;
                        win.document.open();
                        win.document.write('<!DOCTYPE html><meta charset="utf-8"><body style="margin:0;background:#000;display:flex;justify-content:center;"></body>');
                        const bigImg = win.document.createElement('img');
                        bigImg.src = src;
                        bigImg.alt = '预览大图';
                        bigImg.style.cssText = 'max-width:100%; max-height:100vh;';
                        win.document.body.appendChild(bigImg);
                        win.document.close();
                    };
                    const label = document.createElement('span');
                    label.innerText = `第 ${i + 1} 页`;
                    label.style.cssText = 'margin-top: 5px; font-size: 12px; color: #666;';
                    item.appendChild(img);
                    item.appendChild(label);
                }
                gallery.appendChild(item);
            });
        }
        renderGallery();

        contentBox.appendChild(toolbar);
        contentBox.appendChild(nameRow);
        contentBox.appendChild(gallery);
        overlay.appendChild(contentBox);
        document.body.appendChild(overlay);
    }

    // ==========================================
    // 8.5 零依赖兜底：内置 PDF / ZIP 写出
    // ==========================================
    // 背景：@require 走的是 cdnjs.cloudflare.com，国内网络经常超时/被拦，
    // 导致 jsPDF / JSZip 静默缺失，界面只报「组件未加载成功」，功能整体不可用。
    // 这里用纯 JS 写最小实现作为兜底：
    //   PDF：画布导出的就是 JPEG，直接以 /DCTDecode 嵌入，不需要任何第三方库；
    //   ZIP：store（不压缩）方式打包，格式简单且各系统解压器都支持。
    // 两条兜底只在库缺失时启用，库可用时仍走原路径。
    const PDF_PAGE_W = 595.28;   // A4 宽（pt）
    const PDF_PAGE_H = 841.89;   // A4 高（pt）

    function base64ToUint8(b64) {
        const raw = String(b64 || '');
        const comma = raw.indexOf(',');
        const body = raw.startsWith('data:') && comma >= 0 ? raw.slice(comma + 1) : raw;
        const bin = atob(body);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    // 从 JPEG 的 SOF 段读取宽高与分量数（PDF 的 /Width /Height /ColorSpace 依赖这些值）
    function jpegInfo(bytes) {
        if (!bytes || bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
        let i = 2;
        while (i + 9 < bytes.length) {
            if (bytes[i] !== 0xFF) { i++; continue; }
            const marker = bytes[i + 1];
            if (marker === 0xFF) { i++; continue; }
            // 无长度的独立标记
            if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
            if (marker === 0xD9 || marker === 0xDA) break; // EOI / 扫描数据开始，后面没有帧头了
            const len = (bytes[i + 2] << 8) | bytes[i + 3];
            if (len < 2) return null;
            const isSOF = marker >= 0xC0 && marker <= 0xCF
                && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC;
            if (isSOF) {
                return {
                    height: (bytes[i + 5] << 8) | bytes[i + 6],
                    width: (bytes[i + 7] << 8) | bytes[i + 8],
                    components: bytes[i + 9]
                };
            }
            i += 2 + len;
        }
        return null;
    }

    // 增量式 PDF 构建：加一页即可释放该页的 base64，内存曲线与 jsPDF 路径一致
    function createPdfBuilder() {
        const encoder = new TextEncoder();
        const chunks = [];
        const pageRefs = [];
        const objOffsets = [];
        let offset = 0;

        const pushStr = (s) => { const u = encoder.encode(s); chunks.push(u); offset += u.length; };
        const pushBytes = (u8) => { chunks.push(u8); offset += u8.length; };

        // 文件头必须存在，否则阅读器会拒绝打开（缺少时 pypdf 直接报 invalid pdf header）
        pushStr('%PDF-1.4\n');
        pushBytes(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A])); // 二进制标记注释行

        return {
            get count() { return pageRefs.length; },
            addJpegPage(base64) {
                let bytes;
                try { bytes = base64ToUint8(base64); } catch (_) { return false; }
                const info = jpegInfo(bytes);
                if (!info || !info.width || !info.height) return false;

                const pageNum = 3 + pageRefs.length * 3;
                const contentNum = pageNum + 1;
                const imgNum = pageNum + 2;

                // 等比缩放并居中，与 jsPDF 路径的排版规则保持一致
                const pageRatio = PDF_PAGE_W / PDF_PAGE_H;
                const imgRatio = info.width / info.height;
                let w, h, x, y;
                if (imgRatio > pageRatio) {
                    w = PDF_PAGE_W; h = PDF_PAGE_W / imgRatio; x = 0; y = (PDF_PAGE_H - h) / 2;
                } else {
                    h = PDF_PAGE_H; w = PDF_PAGE_H * imgRatio; x = (PDF_PAGE_W - w) / 2; y = 0;
                }

                objOffsets[pageNum] = offset;
                pushStr(`${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R `
                    + `/MediaBox [0 0 ${PDF_PAGE_W} ${PDF_PAGE_H}] `
                    + `/Resources << /XObject << /Im0 ${imgNum} 0 R >> >> `
                    + `/Contents ${contentNum} 0 R >>\nendobj\n`);

                const content = `q\n${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm\n/Im0 Do\nQ\n`;
                objOffsets[contentNum] = offset;
                pushStr(`${contentNum} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);

                const colorSpace = info.components === 1 ? '/DeviceGray'
                    : (info.components === 4 ? '/DeviceCMYK' : '/DeviceRGB');
                objOffsets[imgNum] = offset;
                pushStr(`${imgNum} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${info.width} `
                    + `/Height ${info.height} /ColorSpace ${colorSpace} /BitsPerComponent 8 `
                    + `/Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
                pushBytes(bytes);
                pushStr('\nendstream\nendobj\n');

                pageRefs.push(pageNum);
                return true;
            },
            build() {
                if (!pageRefs.length) return null;
                // Catalog / Pages 放在最后写，对象号由 xref 决定，物理顺序不影响解析
                objOffsets[1] = offset;
                pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
                objOffsets[2] = offset;
                pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs.map(p => `${p} 0 R`).join(' ')}] `
                    + `/Count ${pageRefs.length} >>\nendobj\n`);

                const xrefOffset = offset;
                const total = 3 + pageRefs.length * 3;
                let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
                for (let n = 1; n < total; n++) {
                    xref += `${String(objOffsets[n] || 0).padStart(10, '0')} 00000 n \n`;
                }
                pushStr(xref);
                pushStr(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
                return new Blob(chunks, { type: 'application/pdf' });
            }
        };
    }

    // ---------- 内置 ZIP（store 方式，仅 JSZip 不可用时启用） ----------
    const CRC32_TABLE = (() => {
        const table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            table[n] = c >>> 0;
        }
        return table;
    })();

    function crc32Bytes(u8) {
        let c = 0xFFFFFFFF;
        for (let i = 0; i < u8.length; i++) c = CRC32_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }

    function dosDateTime(d) {
        const year = Math.max(1980, d.getFullYear());
        return {
            time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
            date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
        };
    }

    // entries: [{ name, blob }]，按数组顺序写入，CRC 与偏移在写头时一次算好
    async function buildZipBlob(entries) {
        const encoder = new TextEncoder();
        const parts = [];
        const central = [];
        const { time, date } = dosDateTime(new Date());
        let offset = 0;

        for (const entry of entries) {
            const bytes = new Uint8Array(await entry.blob.arrayBuffer());
            const crc = crc32Bytes(bytes);
            const nameBytes = encoder.encode(entry.name);

            const header = new Uint8Array(30 + nameBytes.length);
            const dv = new DataView(header.buffer);
            dv.setUint32(0, 0x04034b50, true);   // 本地文件头签名
            dv.setUint16(4, 20, true);           // 解压所需版本
            dv.setUint16(6, 0x0800, true);       // 文件名使用 UTF-8
            dv.setUint16(8, 0, true);            // 0 = store，不压缩
            dv.setUint16(10, time, true);
            dv.setUint16(12, date, true);
            dv.setUint32(14, crc, true);
            dv.setUint32(18, bytes.length, true);
            dv.setUint32(22, bytes.length, true);
            dv.setUint16(26, nameBytes.length, true);
            dv.setUint16(28, 0, true);
            header.set(nameBytes, 30);

            // 内容直接用原 Blob，避免整份图片在内存里多存一遍
            parts.push(header, entry.blob);
            central.push({ nameBytes, crc, size: bytes.length, offset });
            offset += header.length + bytes.length;
        }

        const centralStart = offset;
        for (const item of central) {
            const rec = new Uint8Array(46 + item.nameBytes.length);
            const dv = new DataView(rec.buffer);
            dv.setUint32(0, 0x02014b50, true);   // 中央目录签名
            dv.setUint16(4, 20, true);
            dv.setUint16(6, 20, true);
            dv.setUint16(8, 0x0800, true);
            dv.setUint16(10, 0, true);
            dv.setUint16(12, time, true);
            dv.setUint16(14, date, true);
            dv.setUint32(16, item.crc, true);
            dv.setUint32(20, item.size, true);
            dv.setUint32(24, item.size, true);
            dv.setUint16(28, item.nameBytes.length, true);
            dv.setUint32(42, item.offset, true); // 本地头偏移
            rec.set(item.nameBytes, 46);
            parts.push(rec);
            offset += rec.length;
        }

        const eocd = new Uint8Array(22);
        const dv = new DataView(eocd.buffer);
        dv.setUint32(0, 0x06054b50, true);
        dv.setUint16(8, central.length, true);
        dv.setUint16(10, central.length, true);
        dv.setUint32(12, offset - centralStart, true);
        dv.setUint32(16, centralStart, true);
        parts.push(eocd);

        return new Blob(parts, { type: 'application/zip' });
    }

    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        // 大文件可能仍在写入磁盘，延迟释放，避免在途失效
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return url;
    }

    // 依赖探测（用于启动横幅与界面徽标，避免再靠猜判断有没有加载）
    function depsState() {
        const hasJsPdf = (() => {
            const lib = (typeof jspdf !== 'undefined' && jspdf) ? jspdf : null;
            if (!lib) return false;
            const ctor = typeof lib.jsPDF === 'function' ? lib.jsPDF
                : (typeof lib.default === 'function' ? lib.default : null);
            const api = (ctor && ctor.API) || lib.API || null;
            return !!(ctor && api && typeof api.getImageProperties === 'function');
        })();
        const hasJsZip = typeof JSZip === 'function'
            && JSZip.prototype
            && typeof JSZip.prototype.file === 'function'
            && typeof JSZip.prototype.generateAsync === 'function';
        return { jsPDF: hasJsPdf, JSZip: hasJsZip };
    }

    // ==========================================
    // 9. PDF 生成（逐页释放 + 时间节流 + 丢页上报）
    // ==========================================
    async function generatePDF(results, prefix) {
        // 安全：优先使用 @require 注入的绑定，绝不主动读 window.jspdf
        // （页面脚本可预置同名全局；一旦依赖加载失败，就会用页面的假实现“导出”任意内容）
        const jspdfLib = (typeof jspdf !== 'undefined' && jspdf) ? jspdf : null;
        const lib = jspdfLib || {};
        // UMD 导出结构：{ jsPDF, AcroForm, ... }，静态 API 在 **jsPDF.API** 上，
        // 不在 lib.API 上（旧校验写成 lib.API，恒为 undefined，导致始终报“组件未加载”）
        const jspdfCtor = typeof lib.jsPDF === 'function' ? lib.jsPDF
            : (typeof lib.default === 'function' ? lib.default : null);
        const apiObj = (jspdfCtor && jspdfCtor.API) || lib.API || null;
        const jspdfReady = !!(jspdfCtor && apiObj && typeof apiObj.getImageProperties === 'function');

        // 依赖不可用时不再中断，改走内置写出（不联网，不依赖 CDN）
        let engine = null;
        if (jspdfReady) {
            // 结构化自检：防止被替换成残缺/伪造实现后静默产出错误文件
            let pdf = null;
            try { pdf = new jspdfCtor('p', 'mm', 'a4'); } catch (e) { console.warn('jsPDF 实例化失败:', e); }
            const usable = pdf && pdf.internal && pdf.internal.pageSize
                && typeof pdf.internal.pageSize.getWidth === 'function'
                && typeof pdf.internal.pageSize.getHeight === 'function'
                && typeof pdf.addImage === 'function' && typeof pdf.save === 'function';
            if (!usable) {
                console.warn('[网页预览PDF下载] jsPDF 结构异常，改用内置 PDF 写出');
            } else {
                const pdfWidth = pdf.internal.pageSize.getWidth();
                const pdfHeight = pdf.internal.pageSize.getHeight();
                const pageRatio = pdfWidth / pdfHeight;
                let isFirst = true;
                engine = {
                    add(base64) {
                        const imgProps = pdf.getImageProperties(base64);
                        const imgRatio = imgProps.width / imgProps.height;
                        let w, h, x, y;
                        if (imgRatio > pageRatio) {
                            w = pdfWidth; h = pdfWidth / imgRatio; x = 0; y = (pdfHeight - h) / 2;
                        } else {
                            h = pdfHeight; w = pdfHeight * imgRatio; x = (pdfWidth - w) / 2; y = 0;
                        }
                        if (!isFirst) pdf.addPage();
                        pdf.addImage(base64, 'JPEG', x, y, w, h);
                        isFirst = false;
                        return true;
                    },
                    save(name) { pdf.save(name); return true; }
                };
            }
        }
        if (!engine) {
            console.info('[网页预览PDF下载] 未检测到可用的 jsPDF，改用内置 PDF 写出（无需联网）');
            const builder = createPdfBuilder();
            engine = {
                add(base64) { return builder.addJpegPage(base64); },
                save(name) {
                    const blob = builder.build();
                    if (!blob) return false;
                    downloadBlob(blob, name);
                    return true;
                }
            };
        }

        // 先把可用的页收集出来，进度按「实际写入页数」计算，避免把跳过页算成成功
        const validIndices = [];
        for (let i = 0; i < results.length; i++) {
            const r = results[i];
            if (r && r.status === 'ok' && r.base64) validIndices.push(i);
        }
        if (!validIndices.length) {
            setProgress(null);
            alert('没有可生成的有效页面！');
            return;
        }

        const totalValid = validIndices.length;
        const failedPages = [];
        let addedCount = 0;
        let lastProgressAt = 0;

        for (let k = 0; k < totalValid; k++) {
            const i = validIndices[k];
            const res = results[i];
            const base64Data = res.base64;
            let added = false;
            try {
                // 两条引擎（jsPDF / 内置写出）签名一致：返回 false 表示这一页无法写入
                added = engine.add(base64Data) !== false;
            } catch (e) {
                console.warn('PDF 添加页失败:', i + 1, e);
            }

            // 仅在成功写入 PDF 后释放引用；失败时保留数据以便排查
            if (added) {
                res.base64 = null;
                res.thumbBase64 = null;
                addedCount++;
            } else {
                failedPages.push(i + 1);
            }

            const now = Date.now();
            if (now - lastProgressAt >= PDF_PROGRESS_INTERVAL) {
                lastProgressAt = now;
                setProgress(addedCount, totalValid, '生成PDF');
                await sleep(0);
            }
        }

        setProgress(addedCount, totalValid, '生成PDF');
        await sleep(0);

        if (!addedCount) {
            setProgress(null);
            alert('没有可生成的有效页面！');
            return;
        }

        const safePrefix = sanitizeFileName(prefix || DEFAULT_PREFIX_FALLBACK);
        let saved = false;
        try {
            saved = engine.save(`${safePrefix}_${Date.now()}.pdf`) !== false;
        } catch (e) {
            console.error('PDF 保存失败:', e);
        }
        setProgress(null);
        if (!saved) {
            alert('PDF 生成失败，未能写出文件。请重试，或改用「下载原图(ZIP)」。');
            return;
        }

        // 丢页必须显式告知，否则用户会拿到缺页 PDF 而毫不知情
        if (failedPages.length) {
            const list = failedPages.slice(0, 20).join('、');
            alert(`PDF 已生成，但 ${failedPages.length} 页写入失败（第 ${list}${failedPages.length > 20 ? ' 等' : ''} 页），这些页在 PDF 中缺失。`);
        }
    }

    // 汇总候选图片的来源域名，供确认框披露（宽 match + 自动注入场景下，用户可识别异常来源）
    function summarizeOrigins(imgs, max = 3) {
        const hosts = [];
        const seen = new Set();
        for (const img of imgs) {
            const u = parseUrl(img.src);
            if (!u || !PROTOCOL_ALLOW.test(u.protocol)) continue;
            const h = u.hostname;
            if (!h || seen.has(h)) continue;
            seen.add(h);
            hosts.push(h);
            if (hosts.length > 100) break;
        }
        if (!hosts.length) return '';
        const shown = hosts.slice(0, max).join('、');
        return hosts.length > max ? `${shown} 等 ${hosts.length} 个域名` : shown;
    }

    // ==========================================
    // 10. 主流程
    // ==========================================
    async function mainFlow() {
        if (!btn || btn.disabled) return;
        btn.disabled = true;
        setProgress(0, 1, '扫描中');
        setRing(0);

        try {
            const preImgs = getSortedImages();
            const roughCount = preImgs.length;
            const originText = summarizeOrigins(preImgs);
            const memoryNote = roughCount > MEMORY_WARN_PAGES
                ? `注意：图片数量较多（约 ${roughCount} 张），提取会占用较多内存，建议先关闭其他标签页。`
                : '';
            const msg = [
                settings.autoScroll ? `即将自动滚动页面以加载所有图片（期间请勿操作）。` : `已关闭「自动滚动预加载」，将直接提取当前已加载的图片。`,
                ``,
                `当前已检测到约 ${roughCount} 张图片，滚动后可能更多。`,
                originText ? `图片来源域名：${originText}` : '',
                memoryNote,
                ``,
                `点击「确定」开始提取，点击「取消」退出。`
            ].join('\n');

            if (settings.confirmBeforeExtract && !safeConfirm(msg)) return;

            setProgress(0, 1, '加载图片中');
            if (settings.autoScroll) await preloadLazyImages();

            const slideImgs = getSortedImages();
            const total = slideImgs.length;
            if (total === 0) {
                alert('未检测到图片！请确保课件已完全加载。');
                return;
            }

            const urls = slideImgs.map(img => img.src);
            let completed = 0;
            const results = new Array(total).fill(null);

            let currentIndex = 0;
            const workers = Array(CONCURRENCY_LIMIT).fill(null).map(async () => {
                while (currentIndex < total) {
                    const i = currentIndex++;
                    results[i] = await fetchAndCompress(urls[i], settings.autoRetry ? 2 : 0, true);
                    completed++;

                    setRing(Math.floor((completed / total) * 100));
                    setProgress(completed, total, '下载中');

                    await sleep(50);
                }
            });

            await Promise.all(workers);

            showPreviewUI(results, urls);
        } catch (e) {
            console.error('提取流程异常:', e);
            alert('提取过程中出现异常：' + (e && e.message ? e.message : e));
        } finally {
            setRing(0);
            setProgress(null);
            if (btn) btn.disabled = false;
        }
    }

    // ==========================================
    // 11. 启动：运行时检测后注入（多次重试 + 图片 load 触发）
    // ==========================================
    function tryInject() {
        if (injected) return;
        if (!document.body) return;
        if (pageLooksLikeCourseware()) {
            injectUI();
        }
    }

    let retryScheduled = false;
    function scheduleInjectChecks() {
        if (retryScheduled) return;
        retryScheduled = true;

        // 递增间隔重试，覆盖慢速课件首屏渲染
        [1500, 3000, 6000, 10000, 15000].forEach(d => setTimeout(tryInject, d));

        // 图片加载完成后立即再判定一次（naturalWidth 仅在加载后可用）
        const watchImages = () => {
            if (injected) return;
            document.querySelectorAll('img').forEach(img => {
                if (img.complete) return;
                img.addEventListener('load', tryInject, { once: true });
                img.addEventListener('error', tryInject, { once: true });
            });
        };
        watchImages();
        setTimeout(watchImages, 3000);
    }

    // 版本横幅：用于确认 Tampermonkey 里跑的是哪一版（升级后必须能在控制台看到新的版本号）
    // 依赖状态一并打印：cdnjs 在部分网络下不可达时，可直接看出是不是走了内置写出
    const __deps = depsState();
    console.info(`[网页预览PDF下载] v${SCRIPT_VERSION} 已加载 | 跟随重定向=${ALLOW_REDIRECT_FOLLOW} | 预检=${STRICT_REDIRECT_PROBE ? '严格' : '宽松'} | 依赖 jsPDF=${__deps.jsPDF ? '✓' : '✗(内置)'} JSZip=${__deps.JSZip ? '✓' : '✗(内置)'}`);

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            tryInject();
            scheduleInjectChecks();
        });
    } else {
        tryInject();
        scheduleInjectChecks();
    }
})();
