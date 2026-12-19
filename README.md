# Preview PDF Exporter

**网页预览 PDF 导出中枢 · Web Preview to PDF Exporter**

> 语言 / Language: [简体中文](#中文) | [English](#english)

> 🌐 项目主页（安装 · 使用流程 · FAQ）：<https://czy1326.github.io/preview-pdf-downloader/>

---

<a id="中文"></a>

## 简介

两个互不依赖的用户脚本，把网页预览里的分页内容导出为一份 PDF：一个专攻阿里云 WebOffice 的 PPT/Word 预览，一个通用处理分页大图预览页。**全部在本地浏览器完成，不上传任何文档内容。**

| 脚本 | 形态 | 用途 |
|---|---|---|
| **WebOffice 预览导出 PDF** | Tampermonkey / Violentmonkey / ScriptCat | 抓取 WebOffice 内部渲染的 SVG 整页，导出横版 PPT 或竖版 A4 Word |
| **通用网页预览 PDF 下载** | Tampermonkey / Violentmonkey / ScriptCat | 扫描页面中的分页大图，导出 PDF 或打包原图 ZIP |

当前版本：**v1.0.1**（两个脚本版本号已统一）

脚本名称与描述自带简体中文 / 英文两套，脚本管理器会按其语言设置自动显示；网页内操作面板的语言不受影响。

---

## 一、WebOffice 预览导出 PDF

适用：嵌入阿里云 WebOffice 的预览页，例如高教社统一资源中心的 `/app/preview?previewId=...`

| 文档类型 | 路径 | 输出 |
|---|---|---|
| PPT | `/office/p/` | 横版，自动适配 4:3 与 16:9 宽屏 `viewBox` |
| Word | `/office/w/` | 竖版 A4，按实际渲染页抓取 |

**使用流程**（面板即这三步）：

1. **滚动加载**：在预览区把文档从第一页滚到最后一页，让末页等懒加载内容真正渲染出来
2. **抓取页面**：点面板按钮，把已渲染页抓到缩略图墙，点图可放大确认
3. **下载 PDF**：填写文件名，确认页数无误后生成

**特性**：零依赖内置 PDF 写出（JPEG 直嵌）、图片等比居中不拉伸、Windows 安全文件名、写入失败页上报、面板「诊断详情」按钮。

其他站点若也用 WebOffice，在脚本头部 `@match` 加上该主站域名即可（iframe 的 `*.aliyuncs.com` 规则已覆盖）。

---

## 二、通用网页预览 PDF 下载

适用：以分页图片形式呈现的通用课程 / 课件预览页，如超星、学堂在线、xuetangx 及各类 `*.edu.cn` 页面。

**特性**：

- 自动滚动预加载、多信号识别图片、下载失败重试
- 在线预览、自定义文件名、PDF 或原图 ZIP 打包
- CDN 不可达时自动回退到内置 PDF / ZIP 写出（零依赖）
- 默认严格拦截 302，支持单条 URL 级放行

---

## 安装

1. 浏览器安装脚本管理器：[Tampermonkey](https://www.tampermonkey.net/)、Violentmonkey 或 ScriptCat（脚本猫）均可
2. 一键安装：点击下面的 Raw 直链 → 脚本管理器自动弹出确认页 → 点 **安装** 即可

   | 脚本 | 一键安装（Raw 直链） | 仓库文件页 |
   |---|---|---|
   | WebOffice 预览导出 PDF | [WebOffice-PDF-Exporter.user.js](https://raw.githubusercontent.com/CZY1326/preview-pdf-downloader/main/WebOffice-PDF-Exporter.user.js) | [查看文件](https://github.com/CZY1326/preview-pdf-downloader/blob/main/WebOffice-PDF-Exporter.user.js) |
   | 通用网页预览 PDF 下载 | [Preview-PDF-Downloader.user.js](https://raw.githubusercontent.com/CZY1326/preview-pdf-downloader/main/Preview-PDF-Downloader.user.js) | [查看文件](https://github.com/CZY1326/preview-pdf-downloader/blob/main/Preview-PDF-Downloader.user.js) |

   - 也可以打开仓库文件页，点右上角 **Raw** 打开原始内容 → 确认安装
   - ScriptCat（脚本猫）：点 Raw 直链同样会弹出安装页；网络打不开 Raw 时，可在脚本猫面板用「导入」粘贴直链，或直接导入本地 `.user.js` 文件
3. 打开预览页，等待面板出现，按面板提示操作

---

## 自动更新

两个脚本头部都写入了更新地址，指向上面的 Raw 直链：

- **Tampermonkey**：从 Raw 直链安装的脚本会按管理器设置定期检查更新；若是「新建脚本」粘贴代码安装的，需先用 Raw 直链重装一次
- **ScriptCat（脚本猫）**：显式更新地址已写入；旧副本需用 Raw 直链重装一次
- **Violentmonkey**：同样支持更新地址；旧副本建议用 Raw 直链重装一次

若希望关闭自动更新，可在脚本管理器里关闭该脚本的「检查更新」，或管理器设置中把检查间隔设为「从不」。

> 注意：v1.0.1 为统一后的版本号。从更高版本（如 2.2.x）降级不会触发自动更新，请用 Raw 直链重装一次。若脚本列表出现两条，删掉旧的那条。

---

## 常见问题

**Q：检测到 PPT 但显示 0 页？**  
先滚完全文；再确认版本 ≥ v1.0.1（已修复 16:9 宽屏识别）。可点面板「诊断详情」查看 `viewBox` 分布。

**Q：Word 从首页下载只识别一页？**  
Word 正文是懒渲染的 SVG，必须从第一页滚到最后一页让每页渲染出来，再点「抓取页面」。

**Q：会上传文档吗？**  
不会。PDF 合成、图片处理全部在本地浏览器完成；唯一外部请求是脚本管理器按更新地址检查新版本。

**Q：文件名怎么定？**  
在面板「文件名」输入框填写，默认取文档标题。Windows 非法字符自动过滤，保存为 `文件名.pdf`，不带时间戳。

---

## 免责声明

本项目仅供学习交流与技术演示使用。使用本项目产生的任何下载行为，请遵守当地法律法规及各平台的服务条款；由此产生的一切后果由使用者自行承担。请勿用于商业用途或大规模分发受版权保护的内容。

## 许可证

[MIT](https://github.com/CZY1326/preview-pdf-downloader)

---

<a id="english"></a>

## English

Two independent userscripts that export paginated web previews into a single PDF: one specialized for Alibaba Cloud WebOffice PPT/Word previews, the other for generic paginated-image preview pages. **Everything runs locally in your browser — no document content is ever uploaded.**

| Script | Form | Purpose |
|---|---|---|
| **WebOffice Preview → PDF** | Tampermonkey / Violentmonkey / ScriptCat | Grabs full-page SVGs rendered inside WebOffice; exports landscape PPT or portrait A4 Word |
| **Generic Preview → PDF** | Tampermonkey / Violentmonkey / ScriptCat | Scans paginated large images on a page; exports PDF or zips the original images |

Current version: **v1.0.1** (both scripts share the same version number)

Script names and descriptions ship with both Simplified Chinese and English variants; the userscript manager picks one according to its language setting. The in-page panel is not affected.

---

### 1. WebOffice Preview → PDF

Works with pages embedding Alibaba Cloud WebOffice, e.g. HEP's `/app/preview?previewId=...`

| Document | Path | Output |
|---|---|---|
| PPT | `/office/p/` | Landscape, auto-detects 4:3 and 16:9 wide `viewBox` |
| Word | `/office/w/` | Portrait A4, grabbed per rendered page |

**How to use** (the panel follows these three steps):

1. **Scroll to load** — scroll from the first to the last page so lazy-rendered pages are ready
2. **Grab pages** — click the panel button; pages appear in a thumbnail wall you can click to verify
3. **Download PDF** — set the file name, confirm the page count, then generate

**Highlights**: dependency-free built-in PDF writer (direct JPEG embedding), aspect-ratio-preserving centered images, Windows-safe file names, failed-page reporting, on-demand "diagnostics" button.

For other WebOffice sites, add the host to the script header's `@match` (the iframe `*.aliyuncs.com` rules are already covered).

---

### 2. Generic Preview → PDF

Works with paginated-image course / slide preview pages such as Chaoxing, XuetangX, yuketang and various `*.edu.cn` sites.

**Highlights**:

- Auto-scroll preloading, multi-signal image detection, download retry
- Inline preview, custom file name, export as PDF or zip original images
- Automatic fallback to the built-in dependency-free PDF/ZIP writer when the CDN is unreachable
- Strict 302 blocking by default, with per-URL allowlisting

---

### Installation

1. Install a userscript manager: [Tampermonkey](https://www.tampermonkey.net/), Violentmonkey or ScriptCat
2. One-click install: open a Raw link below → the manager shows a confirm page → click **Install**

   | Script | One-click install (Raw) | Repo file page |
   |---|---|---|
   | WebOffice Preview → PDF | [WebOffice-PDF-Exporter.user.js](https://raw.githubusercontent.com/CZY1326/preview-pdf-downloader/main/WebOffice-PDF-Exporter.user.js) | [View file](https://github.com/CZY1326/preview-pdf-downloader/blob/main/WebOffice-PDF-Exporter.user.js) |
   | Generic Preview → PDF | [Preview-PDF-Downloader.user.js](https://raw.githubusercontent.com/CZY1326/preview-pdf-downloader/main/Preview-PDF-Downloader.user.js) | [View file](https://github.com/CZY1326/preview-pdf-downloader/blob/main/Preview-PDF-Downloader.user.js) |

   - Or open the repo file page and click **Raw** → confirm install
   - ScriptCat: Raw links work too; if Raw is unreachable, use the panel's "Import" with the link, or import a local `.user.js` file
3. Open a preview page, wait for the panel, then follow its instructions

---

### Auto-update

Both scripts declare update URLs pointing to the Raw links above:

- **Tampermonkey**: scripts installed from a Raw link check for updates per the manager's settings; scripts created by pasting code need one reinstall from the Raw link
- **ScriptCat**: explicit update URLs are included; older copies need one reinstall from the Raw link
- **Violentmonkey**: update URLs are supported; older copies should be reinstalled from the Raw link

To disable auto-update, turn off "check for updates" for the script, or set the manager's check interval to "never".

> Note: v1.0.1 is the unified version number. Downgrading from a higher version (e.g. 2.2.x) will not trigger auto-update — reinstall once from the Raw link. If two entries appear in the script list, delete the old one.

---

### FAQ

**Q: PPT detected but 0 pages?**  
Scroll the whole document first; then confirm version ≥ v1.0.1 (16:9 wide-screen detection is fixed). Use the panel's "diagnostics" to inspect `viewBox` values.

**Q: Word shows only one page from the first page?**  
Word body is lazily rendered SVG. Scroll from the first to the last page, then click "Grab pages".

**Q: Is my document uploaded?**  
No. PDF composition and image processing happen entirely in your browser; the only external request is the manager checking the update URL.

**Q: How is the file named?**  
Set it in the panel's "File name" field (defaults to the document title). Windows-illegal characters are filtered; the result is `file name.pdf` with no timestamp.

---

**Disclaimer**: for learning and technical demonstration only. Any downloading activity must comply with local laws and the terms of service of each platform. Use at your own risk; do not use for commercial purposes or mass distribution of copyrighted content.

**License**: [MIT](https://github.com/CZY1326/preview-pdf-downloader)
