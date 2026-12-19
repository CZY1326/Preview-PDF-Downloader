// ==UserScript==
// @name         WebOffice 预览导出 PDF（PPT/Word 合一）
// @name:zh-CN   WebOffice 预览导出 PDF（PPT/Word 合一）
// @name:en      WebOffice Preview to PDF (PPT/Word)
// @namespace    https://github.com/CZY1326/preview-pdf-downloader
// @version      1.0.1
// @description  适用于嵌入阿里云 WebOffice 的预览页：自动识别 PPT(/office/p/) 或 Word(/office/w/)，优先按 iframe 地址判型；PPT 自动适配 4:3 / 16:9 宽屏 viewBox；走对应 SVG 整页抓取。诊断计数移到「诊断详情」按钮，不干扰正常状态栏。PPT 一次性批量抓全部缩略图，Word 后台累积手动滚过的页。抓取前请先把文档滚动一遍让末页渲染。缩略图墙预览确认后零依赖合成 PDF（横版 PPT / 竖版 A4 自动适配）。借鉴 CZY1326《网页预览PDF下载》的 PDF 写出与命名逻辑：图片等比居中不拉伸、自定义文件名、Windows 非法字符过滤、丢页上报。其他站点若也用 WebOffice，在 @match 加上其主站域名即可。
// @description:zh-CN  适用于嵌入阿里云 WebOffice 的预览页：自动识别 PPT(/office/p/) 或 Word(/office/w/)，优先按 iframe 地址判型；PPT 自动适配 4:3 / 16:9 宽屏 viewBox；走对应 SVG 整页抓取。诊断计数移到「诊断详情」按钮，不干扰正常状态栏。PPT 一次性批量抓全部缩略图，Word 后台累积手动滚过的页。抓取前请先把文档滚动一遍让末页渲染。缩略图墙预览确认后零依赖合成 PDF（横版 PPT / 竖版 A4 自动适配）。借鉴 CZY1326《网页预览PDF下载》的 PDF 写出与命名逻辑：图片等比居中不拉伸、自定义文件名、Windows 非法字符过滤、丢页上报。其他站点若也用 WebOffice，在 @match 加上其主站域名即可。
// @description:en  Exports WebOffice previews to PDF. Auto-detects PPT (/office/p/) or Word (/office/w/) from the iframe URL, supports both 4:3 and 16:9 PPT viewBox, and captures full-page SVGs. Scroll through the whole document first to render all pages, then grab pages, preview thumbnails and download a zero-dependency PDF (landscape PPT / portrait A4). Includes custom filenames, Windows-safe naming and missing-page reports. Add your site's domain to @match if it also uses WebOffice.
// @author        CZY1326
// @match        *://urc.hep.com.cn/app/preview*
// @match        *://*.imm.aliyuncs.com/*
// @match        *://*.aliyuncs.com/*
// 其他使用阿里云 WebOffice 的站点：按主站域名另加一行 @match（iframe 已由上面两条 aliyuncs.com 规则覆盖）
// @grant        none
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/CZY1326/preview-pdf-downloader/main/WebOffice-PDF-Exporter.user.js
// @downloadURL  https://raw.githubusercontent.com/CZY1326/preview-pdf-downloader/main/WebOffice-PDF-Exporter.user.js
// @supportURL   https://github.com/CZY1326/preview-pdf-downloader/issues
// ==/UserScript==

(function () {
  'use strict';
  const isIframe = /aliyuncs\.com/i.test(location.hostname);

  /* ============================ 命名与常量（借鉴旧脚本） ============================ */
  const SCRIPT_VERSION = '1.0.1';
  const DEFAULT_PREFIX_FALLBACK = 'WebOffice预览';
  const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  let detectedTitle = ''; // iframe 端回报的文档标题，用于推断默认文件名

  // 与旧脚本一致的 Windows 安全文件名处理：控制字符/路径符替换、保留名加下划线、按码点截断
  function sanitizeFileName(name, maxLen = 80) {
    let s = String(name || '')
      .replace(/[\x00-\x1F\x7F]/g, '_')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+$/, '')
      .replace(/[. ]+$/, '');
    if (!s) s = DEFAULT_PREFIX_FALLBACK;
    const baseName = s.split('.')[0];
    if (WINDOWS_RESERVED.test(s) || WINDOWS_RESERVED.test(baseName)) s = '_' + s;
    if (Array.from(s).length > maxLen) s = Array.from(s).slice(0, maxLen).join('').trim() || DEFAULT_PREFIX_FALLBACK;
    return s;
  }

  function inferBaseName() {
    for (const raw of [detectedTitle, document.title]) {
      const t = String(raw || '').trim();
      if (!t) continue;
      // 去掉常见站点后缀，保留课程/文档名本身
      const cleaned = t
        .replace(/\s*[-_|]\s*(高等教育出版社|高教社|WebOffice|在线预览|预览).*$/i, '')
        .trim();
      if (cleaned && cleaned.length >= 2 && cleaned.length <= 80) return sanitizeFileName(cleaned);
    }
    return DEFAULT_PREFIX_FALLBACK;
  }

  console.info(`[WebOffice预览导出PDF] v${SCRIPT_VERSION} 已加载 | 内置PDF写出 | 文件名可在面板修改`);

  /* ============================ 零依赖 PDF 生成器（按页方向自动适配） ============================ */
  const LAND = { w: 960, h: 720 };      // PPT 4:3
  const PORT = { w: 595.28, h: 841.89 }; // A4 竖版
  function base64ToUint8(b64) {
    const raw = String(b64 || ''), comma = raw.indexOf(',');
    const body = raw.startsWith('data:') && comma >= 0 ? raw.slice(comma + 1) : raw;
    const bin = atob(body), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function jpegInfo(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xFF) { i++; continue; }
      const m = bytes[i + 1];
      if (m === 0xFF) { i++; continue; }
      if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
      if (m === 0xD9 || m === 0xDA) break;
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (len < 2) return null;
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC)
        return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8], components: bytes[i + 9] };
      i += 2 + len;
    }
    return null;
  }
  function createPdfBuilder() {
    const enc = new TextEncoder(), chunks = [], pageRefs = [], objOffsets = [];
    let offset = 0;
    const ps = (s) => { const u = enc.encode(s); chunks.push(u); offset += u.length; };
    const pb = (u) => { chunks.push(u); offset += u.length; };
    ps('%PDF-1.4\n'); pb(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
    return {
      addJpegPage(base64) {
        let bytes; try { bytes = base64ToUint8(base64); } catch (_) { return false; }
        const info = jpegInfo(bytes);
        if (!info || !info.width || !info.height) return false;
        // 横版按图片实际比例定页面高度：4:3→960x720，16:9→960x540
        const box = info.width >= info.height
          ? { w: 960, h: +(960 * info.height / info.width).toFixed(2) }
          : PORT;
        // 等比缩放并居中（旧脚本的排版规则），避免因页面比例差异导致文字/图形被拉伸
        const pageRatio = box.w / box.h;
        const imgRatio = info.width / info.height;
        let w, h, x, y;
        if (imgRatio > pageRatio) {
          w = box.w; h = box.w / imgRatio; x = 0; y = (box.h - h) / 2;
        } else {
          h = box.h; w = box.h * imgRatio; x = (box.w - w) / 2; y = 0;
        }
        const pn = 3 + pageRefs.length * 3, cn = pn + 1, imn = pn + 2;
        objOffsets[pn] = offset;
        ps(`${pn} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${box.w} ${box.h}] /Resources << /XObject << /Im0 ${imn} 0 R >> >> /Contents ${cn} 0 R >>\nendobj\n`);
        const content = `q\n${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm\n/Im0 Do\nQ\n`;
        objOffsets[cn] = offset;
        ps(`${cn} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);
        const cs = info.components === 1 ? '/DeviceGray' : (info.components === 4 ? '/DeviceCMYK' : '/DeviceRGB');
        objOffsets[imn] = offset;
        ps(`${imn} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
        pb(bytes); ps('\nendstream\nendobj\n');
        pageRefs.push(pn); return true;
      },
      build() {
        if (!pageRefs.length) return null;
        objOffsets[1] = offset; ps('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
        objOffsets[2] = offset;
        ps(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs.map(p => p + ' 0 R').join(' ')}] /Count ${pageRefs.length} >>\nendobj\n`);
        const xo = offset, total = 3 + pageRefs.length * 3;
        let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
        for (let n = 1; n < total; n++) xref += `${String(objOffsets[n] || 0).padStart(10, '0')} 00000 n \n`;
        ps(xref); ps(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xo}\n%%EOF\n`);
        return new Blob(chunks, { type: 'application/pdf' });
      }
    };
  }

  // 大文件下载延迟释放 URL，避免在途写入失效（沿用旧脚本做法）
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /* ============================ iframe 端公共工具 ============================ */
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  function detectType() {
    // 优先按 WebOffice iframe 地址判型：即使正文还没渲染也能先识别，不依赖 DOM 时机
    const path = (location.pathname || '') + (location.search || '');
    if (/\/office\/p\//i.test(path)) return 'ppt';
    if (/\/office\/w\//i.test(path)) return 'word';
    if (/\/office\/(f|pdf)\//i.test(path)) return 'pdf';
    // PPT: viewBox 0 0 960 720 且 g#thumbnail / g#edit
    const svgs = document.querySelectorAll('svg');
    for (const s of svgs) {
      const vb = s.getAttribute('viewBox') || '';
      if (/0 0 960 720/.test(vb) && (s.querySelector('#thumbnail') || s.querySelector('#edit') || /\bid="(thumbnail|edit)"/.test(s.outerHTML))) return 'ppt';
    }
    // Word: svg.text-page 或 viewBox 0 0 794 1123
    if (document.querySelector('svg.text-page')) return 'word';
    for (const s of svgs) {
      if (/0 0 794 1123/.test(s.getAttribute('viewBox') || '')) return 'word';
    }
    if (document.querySelector('.canvas-unit')) return 'word';
    return 'unknown';
  }

  function injectDefs(svgStr, defsStr) {
    if (!defsStr) return svgStr;
    let inner = defsStr.replace(/^<defs[^>]*>/, '').replace(/<\/defs>$/, '');
    if (/<defs\s*\/>/.test(svgStr)) return svgStr.replace(/<defs\s*\/>/, '<defs>' + inner + '</defs>');
    if (/<defs>[\s\S]*?<\/defs>/.test(svgStr)) return svgStr.replace(/<defs>[\s\S]*?<\/defs>/, '<defs>' + inner + '</defs>');
    return svgStr.replace(/(<svg[^>]*>)/, '$1<defs>' + inner + '</defs>');
  }

  async function inlineImages(svgStr) {
    const doc = new DOMParser().parseFromString(svgStr, 'image/svg+xml');
    const jobs = [];
    Array.from(doc.getElementsByTagName('image')).forEach(im => {
      const h = im.getAttribute('xlink:href') || im.getAttribute('href') || '';
      if (h && h.indexOf('data:') !== 0) jobs.push({ im, href: h.replace(/&amp;/g, '&') });
    });
    await Promise.all(jobs.map(async ({ im, href }) => {
      try {
        const r = await fetch(href, { crossOrigin: 'anonymous' });
        const b = await r.blob();
        const d = await new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = rej; f.readAsDataURL(b); });
        im.setAttribute('xlink:href', d);
      } catch (e) {}
    }));
    return new XMLSerializer().serializeToString(doc.documentElement);
  }

  function svgToJpeg(svgStr, W, H) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = W; c.height = H;
          const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
          ctx.drawImage(img, 0, 0, W, H);
          resolve(c.toDataURL('image/jpeg', 0.92));
        } catch (e) { reject(e); }
        URL.revokeObjectURL(url);
      };
      img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }

  /* ---------- PPT：一次性收集所有缩略图 SVG ----------
     注意：PPT 缩略图也是懒渲染的，抓取前需先把文档滚动一遍让末页渲染。
     这里不做事后累积——累积会把同一页的不同渲染快照重复收进来，导致页数虚多。
     v2.2.2：不再写死 960x720，自动适配 4:3 / 16:9 等任意宽屏 viewBox。 */
  function parseViewBox(svg) {
    const parts = String(svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) return { w: parts[2], h: parts[3] };
    return null;
  }
  function collectPptPages() {
    const found = [], seen = new Set();
    document.querySelectorAll('svg').forEach(s => {
      const rect = parseViewBox(s);
      if (!rect || rect.w < rect.h) return; // 只认横版幻灯片
      const ratio = rect.w / rect.h;
      if (ratio < 1.2 || ratio > 2.2) return; // 排除 UI 图标类 SVG
      const str = new XMLSerializer().serializeToString(s);
      if (!/id="(thumbnail|edit)"/.test(str) || seen.has(str)) return;
      seen.add(str);
      found.push({ str, w: rect.w, h: rect.h, thumb: /id="thumbnail"/.test(str) });
    });
    // 优先缩略图（每页一个）；没有才退回当前 edit 页，避免把 edit 当额外一页
    const thumbs = found.filter(p => p.thumb);
    const picked = thumbs.length ? thumbs : found;
    let defs = '';
    const cd = document.getElementById('common-defs');
    if (cd) { try { defs = new XMLSerializer().serializeToString(cd.querySelector('defs') || cd); } catch (e) {} }
    const size = picked.length ? { w: picked[0].w, h: picked[0].h } : { w: 960, h: 720 };
    return { pages: picked.map(p => p.str), defs, size };
  }

  /* ---------- Word：后台常驻累积已渲染的 text-page ---------- */
  const wordStash = new Map(); // top -> svg字符串快照
  function topOf(u) {
    let t = parseFloat(u.style.top);
    if (!isFinite(t)) { try { t = u.getBoundingClientRect().top + (window.pageYOffset || 0); } catch (e) { t = 0; } }
    return Math.round(t);
  }
  function wordTrack() {
    document.querySelectorAll('.canvas-unit').forEach(u => {
      const svg = u.querySelector('svg.text-page') || u.querySelector('svg');
      if (!svg) return;
      try {
        const s = new XMLSerializer().serializeToString(svg);
        if (/<text\b/.test(s) || /<image\b/.test(s) || /<path\b/.test(s)) wordStash.set(topOf(u), s);
      } catch (e) {}
    });
  }
  if (isIframe) { setInterval(wordTrack, 600); wordTrack(); }

  /* ============================ iframe 端：消息处理 ============================ */
  if (isIframe) {
    window.addEventListener('message', async function (ev) {
      const d = ev.data || {};
      if (d.type === 'WO2_PEEK') {
        const t = detectType();
        let extra = {};
        if (t === 'ppt') extra.pageCount = collectPptPages().pages.length;
        if (t === 'word') {
          const us = document.querySelectorAll('.canvas-unit').length;
          extra = { stash: wordStash.size, units: us, tops: Array.from(wordStash.keys()).sort((a, b) => a - b) };
        }
        const vbCount = {};
        document.querySelectorAll('svg').forEach(s => {
          const vb = s.getAttribute('viewBox') || '';
          if (vb) vbCount[vb] = (vbCount[vb] || 0) + 1;
        });
        extra.dom = {
          path: location.pathname || '',
          svg: document.querySelectorAll('svg').length,
          canvas: document.querySelectorAll('canvas').length,
          img: document.querySelectorAll('img').length,
          text: document.querySelectorAll('text').length,
          viewBoxes: Object.keys(vbCount).sort((a, b) => vbCount[b] - vbCount[a]).slice(0, 5).map(k => k + '×' + vbCount[k])
        };
        parent.postMessage({ type: 'WO2_PEEK_BACK', docType: t, title: document.title, ...extra }, '*');
      }
      if (d.type === 'WO2_GRAB') {
        const t = detectType();
        try {
          if (t === 'ppt') {
            const { pages, defs, size } = collectPptPages();
            parent.postMessage({ type: 'WO2_INFO', docType: 'ppt', count: pages.length }, '*');
            const jpgH = Math.round(1600 * size.h / size.w); // 4:3→1200，16:9→900
            for (let i = 0; i < pages.length; i++) {
              try {
                let s = injectDefs(pages[i], defs);
                s = await inlineImages(s);
                const jpg = await svgToJpeg(s, 1600, jpgH);
                parent.postMessage({ type: 'WO2_PAGE', index: i, total: pages.length, dataUrl: jpg }, '*');
              } catch (e) {
                parent.postMessage({ type: 'WO2_PAGE_ERR', index: i, error: String(e && e.message || e) }, '*');
              }
            }
            parent.postMessage({ type: 'WO2_DONE', docType: 'ppt', total: pages.length }, '*');
          } else if (t === 'word') {
            wordTrack(); // 抓取前再扫一次，收进刚滚到的页
            const entries = Array.from(wordStash.entries()).sort((a, b) => a[0] - b[0]);
            parent.postMessage({ type: 'WO2_INFO', docType: 'word', count: entries.length }, '*');
            for (let i = 0; i < entries.length; i++) {
              try {
                let s = await inlineImages(entries[i][1]);
                const jpg = await svgToJpeg(s, 1588, 2246);
                parent.postMessage({ type: 'WO2_PAGE', index: i, top: entries[i][0], total: entries.length, dataUrl: jpg }, '*');
              } catch (e) {
                parent.postMessage({ type: 'WO2_PAGE_ERR', index: i, error: String(e && e.message || e) }, '*');
              }
            }
            parent.postMessage({ type: 'WO2_DONE', docType: 'word', total: entries.length }, '*');
          } else {
            parent.postMessage({ type: 'WO2_DONE', docType: 'unknown', total: 0 }, '*');
          }
        } catch (e) {
          parent.postMessage({ type: 'WO2_DONE', docType: t, total: 0, error: String(e && e.message || e) }, '*');
        }
      }
    });
    const tag = document.createElement('div');
    tag.textContent = '[WebOffice导出就绪]';
    tag.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;background:#28a;color:#fff;font:12px sans-serif;padding:2px 6px;';
    try { document.body.appendChild(tag); } catch (e) {}
  } else {
    /* ============================ 主页面：统一面板 ============================ */
    let pages = []; // 有序 [{key, dataUrl}]
    let docType = 'unknown';
    let grabbing = false;
    let lastDiag = ''; // 诊断详情按需查看，不塞进正常状态栏

    const panel = document.createElement('div');
    panel.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:999999;background:#fff;border:2px solid #28a;border-radius:8px;padding:10px;font:13px sans-serif;width:340px;max-height:82vh;overflow:auto;box-shadow:0 2px 12px #0005;';
    panel.innerHTML =
      '<b>WebOffice 预览导出 v' + SCRIPT_VERSION + '</b>' +
      '<span style="font-size:10px;color:#999;margin-left:6px;">内置PDF写出 · 文件名可自定义</span>' +
      '<div id="hp2_type" style="font-size:12px;color:#28a;margin:6px 0 8px;">检测中…</div>' +

      '<div style="border:1px solid #d9eef7;border-radius:6px;padding:8px;margin-bottom:8px;background:#f4fbff;">' +
      '<div style="font-weight:bold;color:#28a;margin-bottom:4px;">① 滚动加载</div>' +
      '<div style="font-size:12px;color:#666;line-height:1.5;">在预览区把文档<b>从第一页滚到最后一页</b>，让每页都渲染出来（末页是懒加载，不滚会缺页）。</div>' +
      '</div>' +

      '<div style="border:1px solid #eee;border-radius:6px;padding:8px;margin-bottom:8px;">' +
      '<div style="font-weight:bold;color:#28a;margin-bottom:4px;">② 抓取页面</div>' +
      '<div style="font-size:12px;color:#666;line-height:1.5;margin-bottom:6px;">滚完后点下面按钮，把已渲染的页面抓到预览墙。</div>' +
      '<button id="hp2_grab" style="width:100%;background:#28a;color:#fff;border:none;padding:6px;border-radius:4px;cursor:pointer;">抓取页面</button>' +
      '<div id="hp2_gallery" style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:6px 0;max-height:42vh;overflow:auto;"></div>' +
      '</div>' +

      '<div style="border:1px solid #eee;border-radius:6px;padding:8px;">' +
      '<div style="font-weight:bold;color:#28a;margin-bottom:4px;">③ 下载 PDF</div>' +
      '<div style="font-size:12px;color:#666;line-height:1.5;margin-bottom:6px;">确认预览墙的页数和文字无误后下载。文件名：</div>' +
      '<input id="hp2_prefix" type="text" style="width:100%;box-sizing:border-box;padding:5px 6px;margin-bottom:4px;border:1px solid #ccc;border-radius:4px;font:13px sans-serif;" aria-label="PDF 文件名">' +
      '<div id="hp2_name_hint" style="font-size:11px;color:#999;margin-bottom:6px;"></div>' +
      '<button id="hp2_dl" style="width:100%;background:#28a;color:#fff;border:none;padding:6px;border-radius:4px;cursor:pointer;">确认无误，生成PDF（<span id="hp2_cnt">0</span> 页）</button>' +
      '</div>' +

      '<div id="hp2_status" style="margin:8px 0 4px;color:#555;font-size:12px;">就绪</div>' +
      '<div style="margin-top:4px;font-size:11px;">' +
      '<button id="hp2_detect" style="margin-right:6px;">检测类型</button>' +
      '<button id="hp2_clear">清空</button>' +
      '<button id="hp2_diag" style="margin-left:6px;">诊断详情</button>' +
      '</div>';
    document.body.appendChild(panel);
    const $ = (id) => document.getElementById(id);
    function status(t) { $('hp2_status').textContent = t; }

    // 文件名：默认取 iframe 回报的文档标题，用户改过之后不再被自动覆盖
    let prefixTouched = false;
    function refreshNameHint() {
      const p = sanitizeFileName($('hp2_prefix').value || DEFAULT_PREFIX_FALLBACK);
      $('hp2_name_hint').textContent = '将保存为：' + p + '.pdf';
    }
    $('hp2_prefix').value = inferBaseName();
    refreshNameHint();
    $('hp2_prefix').addEventListener('input', () => { prefixTouched = true; refreshNameHint(); });
    $('hp2_prefix').addEventListener('blur', () => {
      const el = $('hp2_prefix');
      el.value = sanitizeFileName(el.value || DEFAULT_PREFIX_FALLBACK);
      refreshNameHint();
    });

    function setType(t) {
      docType = t;
      $('hp2_type').textContent = t === 'ppt' ? '类型：PPT 课件（横版）'
        : t === 'word' ? '类型：Word 文档（竖版 A4）'
        : t === 'pdf' ? '类型：PDF（当前脚本暂不支持）'
        : '类型：未识别（请确认文档已加载并等 iframe 就绪）';
    }
    function renderGallery() {
      const g = $('hp2_gallery'); g.innerHTML = '';
      pages.forEach((p, i) => {
        const cell = document.createElement('div');
        cell.style.cssText = 'border:1px solid #ddd;border-radius:3px;overflow:hidden;cursor:zoom-in;position:relative;';
        const im = document.createElement('img');
        im.src = p.dataUrl; im.style.cssText = 'width:100%;display:block;';
        const lbl = document.createElement('div');
        lbl.textContent = 'P' + (i + 1);
        lbl.style.cssText = 'position:absolute;left:0;top:0;background:#000a;color:#fff;font-size:10px;padding:1px 4px;';
        (function (src, label) { im.onclick = () => showBig(src, label); })(p.dataUrl, 'P' + (i + 1));
        cell.appendChild(im); cell.appendChild(lbl); g.appendChild(cell);
      });
      $('hp2_cnt').textContent = pages.length;
    }
    function showBig(src, label) {
      const ov = document.createElement('div');
      ov.style.cssText = 'position:fixed;inset:0;z-index:9999999;background:#000c;display:flex;align-items:center;justify-content:center;cursor:zoom-out;';
      const im = document.createElement('img');
      im.src = src; im.style.cssText = 'max-width:92vw;max-height:92vh;box-shadow:0 0 20px #000;';
      const lb = document.createElement('div'); lb.textContent = label;
      lb.style.cssText = 'position:absolute;top:12px;left:12px;color:#fff;font:16px sans-serif;';
      ov.appendChild(im); ov.appendChild(lb); ov.onclick = () => ov.remove();
      document.body.appendChild(ov);
    }
    function fs() { return document.querySelectorAll('iframe'); }
    // 兜底：iframe 脚本还没回报时，先从 src 判断类型（WebOffice 地址特征很稳定）
    function sniffTypeFromFrames() {
      for (const f of fs()) {
        let src = '';
        try { src = f.src || f.getAttribute('src') || ''; } catch (e) {}
        if (/\/office\/p\//i.test(src)) return 'ppt';
        if (/\/office\/w\//i.test(src)) return 'word';
        if (/\/office\/(f|pdf)\//i.test(src)) return 'pdf';
      }
      return null;
    }
    function sendToIframe(type) { fs().forEach(f => { try { f.contentWindow.postMessage({ type }, '*'); } catch (e) {} }); }

    $('hp2_detect').onclick = () => {
      status('检测中…');
      const t = sniffTypeFromFrames();
      if (t) { setType(t); status('已从 iframe 地址识别为 ' + t.toUpperCase() + '，等待页面回报…'); }
      sendToIframe('WO2_PEEK');
    };
    $('hp2_grab').onclick = () => {
      if (grabbing) { alert('正在抓取，请稍候'); return; }
      grabbing = true; pages = []; renderGallery();
      status('抓取中…（第①步滚过的页才会被抓到）');
      sendToIframe('WO2_GRAB');
      setTimeout(() => { if (grabbing) { grabbing = false; status('抓取完成或超时，请查看预览墙'); } }, 20000);
    };
    $('hp2_clear').onclick = () => { pages = []; renderGallery(); status('已清空'); };
    $('hp2_diag').onclick = () => {
      status(lastDiag || '暂无诊断数据，点「检测类型」后稍等再试');
      sendToIframe('WO2_PEEK');
    };
    $('hp2_dl').onclick = async () => {
      if (!pages.length) { alert('请先完成第②步：点"抓取页面"'); return; }
      const prefix = sanitizeFileName($('hp2_prefix').value || DEFAULT_PREFIX_FALLBACK);
      const builder = createPdfBuilder();
      const failed = [];
      for (let i = 0; i < pages.length; i++) {
        try {
          if (!builder.addJpegPage(pages[i].dataUrl)) failed.push(i + 1);
        } catch (e) {
          failed.push(i + 1);
        }
        if (i % 10 === 0 || i === pages.length - 1) {
          status('生成PDF中 ' + (i + 1) + '/' + pages.length + ' 页');
          await new Promise(r => setTimeout(r, 0)); // 让进度条有机会刷新
        }
      }
      const blob = builder.build();
      if (!blob) { alert('无可合成页'); return; }
      const name = prefix + '.pdf';
      downloadBlob(blob, name);
      status('已下载：' + (pages.length - failed.length) + ' 页 → ' + name);
      // 丢页必须显式告知，否则用户会拿到缺页 PDF 而毫不知情（沿用旧脚本）
      if (failed.length) {
        const list = failed.slice(0, 20).join('、');
        alert('PDF 已生成，但 ' + failed.length + ' 页写入失败（第 ' + list + (failed.length > 20 ? ' 等' : '') + ' 页），这些页在 PDF 中缺失。');
      }
    };

    window.addEventListener('message', function (ev) {
      const d = ev.data || {};
      if (d.type === 'WO2_PEEK_BACK') {
        setType(d.docType);
        if (d.title) {
          detectedTitle = d.title;
          if (!prefixTouched) {
            $('hp2_prefix').value = inferBaseName();
            refreshNameHint();
          }
        }
        if (d.dom) {
          lastDiag = 'DOM svg=' + d.dom.svg + ' canvas=' + d.dom.canvas + ' img=' + d.dom.img + ' text=' + d.dom.text
            + (d.dom.viewBoxes && d.dom.viewBoxes.length ? '\nVB=' + d.dom.viewBoxes.join(',') : '')
            + '\niframe=' + d.dom.path;
        }
        if (d.docType === 'ppt') status('检测到 PPT，当前渲染 ' + d.pageCount + ' 页 → 请先做第①步：滚动全文，再第②步抓取');
        else if (d.docType === 'word') status('检测到 Word，已缓存 ' + d.stash + ' / DOM ' + d.units + ' 页 → 请先做第①步：滚动全文');
        else if (d.docType === 'pdf') status('检测到 PDF 预览（/office/f/），当前脚本仅支持 PPT/Word 的 SVG 渲染，PDF 需另写规则');
        else status('未识别文档类型，请确认 iframe 左上角有 [WebOffice导出就绪]');
      }
      if (d.type === 'WO2_INFO') { status('检测到 ' + d.count + ' 页，正在转换…'); }
      if (d.type === 'WO2_PAGE') {
        pages.push({ key: d.top != null ? d.top : d.index, dataUrl: d.dataUrl });
        pages.sort((a, b) => a.key - b.key);
        status('转换中 ' + pages.length + '/' + d.total + ' 页');
        if (pages.length % 2 === 1 || d.index === d.total - 1) renderGallery();
      }
      if (d.type === 'WO2_PAGE_ERR') { status('第 ' + (d.index + 1) + ' 页失败：' + d.error); }
      if (d.type === 'WO2_DONE') {
        grabbing = false; renderGallery();
        if (d.error) status('出错：' + d.error);
        else if (!d.total) status('抓到 0 页' + (d.docType === 'word' ? '：请先手动滚动全文让页面渲染，再抓取' : ''));
        else status('抓取完成，共 ' + d.total + ' 页。确认预览墙无误后做第③步：下载 PDF。');
      }
    });

    function peekAndSniff() {
      sendToIframe('WO2_PEEK');
      if (docType === 'unknown') {
        const t = sniffTypeFromFrames();
        if (t) { setType(t); status('已从 iframe 地址识别为 ' + t.toUpperCase() + '，等待页面回报…'); }
      }
    }
    // iframe 偶尔晚插入，保留 3 次探测覆盖慢加载；用户也可随时点「检测类型」
    [1200, 3000, 6000].forEach(d => setTimeout(peekAndSniff, d));
    window.addEventListener('load', () => setTimeout(peekAndSniff, 300));
    setTimeout(() => {
      const t = document.createElement('div');
      t.textContent = '[WebOffice导出 主页面就绪]';
      t.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;background:#28a;color:#fff;font:12px sans-serif;padding:2px 6px;';
      document.body.appendChild(t);
    }, 1200);
  }
})();
