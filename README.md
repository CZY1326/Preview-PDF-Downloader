# 网页预览 PDF 下载脚本

两个 Tampermonkey（油猴）用户脚本，用于把网页预览中的分页内容导出为 PDF。互不依赖，按需安装。

## 脚本一：WebOffice 预览导出 PDF（PPT/Word 合一）v2.2.5

- 文件：`WebOffice预览导出PDF.user.js`（一键安装入口：`WebOffice-PDF-Exporter.user.js`）
- 适用：嵌入阿里云 WebOffice 的预览页，例如高教社统一资源中心的 `/app/preview?previewId=...`
- 支持类型：
  - PPT（`/office/p/`）：自动适配 4:3 与 16:9 宽屏 `viewBox`
  - Word（`/office/w/`）：A4 竖版，按实际渲染页抓取
- 使用流程：
  1. **滚动加载**：在预览区把文档从第一页滚到最后一页，让末页等懒加载内容渲染出来
  2. **抓取页面**：点面板按钮，把已渲染的页抓到缩略图墙，点图可放大确认
  3. **下载 PDF**：填写文件名，确认页数无误后生成
- 特性：零依赖内置 PDF 写出（JPEG 直嵌）、图片等比居中不拉伸、Windows 安全文件名、写入失败页上报、面板「诊断详情」按钮
- 其他站点若也用 WebOffice，在脚本头部 `@match` 加上该主站域名即可（iframe 的 `*.aliyuncs.com` 规则已覆盖）

## 脚本二：网页预览 PDF 下载 v2.0.3

- 文件：`预览PDF只读图片下载2.0.0.js`（一键安装入口：`Preview-PDF-Downloader.user.js`）
- 适用：以分页图片形式呈现的通用课程/课件预览页（如超星、学堂在线、xuetangx 等）
- 特性：自动滚动预加载、多信号识别图片、下载失败重试、在线预览、自定义文件名、PDF 或原图 ZIP 打包；CDN 不可达时自动回退到内置 PDF/ZIP 写出

## 安装

1. 浏览器安装脚本管理器：Tampermonkey、Violentmonkey 或 ScriptCat（脚本猫）均可
2. 一键安装：点击下面的 Raw 直链 → 脚本管理器自动弹出确认页 → 点「安装」即可

   | 脚本 | 一键安装（Raw 直链） | 仓库文件页 |
   |---|---|---|
   | WebOffice 预览导出 PDF | [WebOffice-PDF-Exporter.user.js](https://raw.githubusercontent.com/CZY1326/preview-pdf-downloader/main/WebOffice-PDF-Exporter.user.js) | [查看文件](https://github.com/CZY1326/preview-pdf-downloader/blob/main/WebOffice-PDF-Exporter.user.js) |
   | 通用网页预览 PDF 下载 | [Preview-PDF-Downloader.user.js](https://raw.githubusercontent.com/CZY1326/preview-pdf-downloader/main/Preview-PDF-Downloader.user.js) | [查看文件](https://github.com/CZY1326/preview-pdf-downloader/blob/main/Preview-PDF-Downloader.user.js) |

   - 也可以打开仓库文件页，点右上角 **Raw** 打开原始内容 → 确认安装
   - ScriptCat（脚本猫）：点上面的 Raw 直链同样会弹出安装页；若网络打不开 Raw，可在脚本猫面板用「导入」粘贴直链，或直接导入本地的 `.user.js` 文件
   - 上表中的 `*.user.js` 是安装入口，与中文同名脚本内容完全一致（中文名文件保留作备份对照）
3. 打开预览页，等待面板出现，按面板提示操作

## 自动更新

两个脚本头部都已写入 `@updateURL` / `@downloadURL`，指向上面的 Raw 直链：

- **Tampermonkey**：从 Raw 直链安装的脚本会按管理器设置定期检查更新；版本号递增后自动提示/更新。若当初是「新建脚本」粘贴代码安装的，因没有安装来源地址，需用 Raw 直链重装一次。
- **ScriptCat（脚本猫）**：显式更新地址已写入；已安装的旧副本没有这两行，需要用 Raw 直链重装一次，之后即可自动检查更新。
- **Violentmonkey**：同样支持脚本头部的更新地址；已安装旧副本也建议用 Raw 直链重装一次。

若希望关闭自动更新，可在脚本管理器里关闭该脚本的「检查更新」，或管理器设置中把检查间隔设为「从不」。

## 说明

- 项目主页（GitHub Pages）：https://czy1326.github.io/preview-pdf-downloader/
- 两个脚本的 `@namespace` 已改为 `https://github.com/CZY1326/preview-pdf-downloader`（原为默认的 `http://tampermonkey.net/`）。管理器会把它当成独立脚本，重装后如出现两条，删掉旧副本即可。
- 两个脚本针对的页面结构不同：前者抓 WebOffice 内部渲染的 SVG 整页，后者扫页面中的分页大图。
- 如果面板显示「未识别」，可点「诊断详情」查看 iframe 内的 `svg/canvas/img/text` 数量与 `viewBox` 分布，便于判断是否换了渲染引擎。
