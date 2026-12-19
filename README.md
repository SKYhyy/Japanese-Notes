# 日本語ノート

个人日语学习 PWA：六个本地词库列表（動詞、名詞、形容詞、数詞、他、文型）、长按拖动排序、顶部/底部快捷跳转、收藏星标、waiting list、Markdown 问答与受控的 AI 编辑、DeepSeek 余额显示、离线使用及 JSON 备份。

首次启动时会把根目录六个分类文件整理出的初始词库写入本机 IndexedDB；之后只在本机增删改，不会重复导入。

## 开发

```bash
pnpm install
pnpm dev
```

## 验证

```bash
pnpm test
pnpm build
pnpm preview
```

`pnpm build` 会同时进行 TypeScript 检查和 PWA 构建。

保持 `pnpm preview` 运行时，可另开终端执行 `pnpm test:browser`，使用本机 Edge 检查 390px/320px/桌面布局、六个列表、触摸长按排序、AI 草案确认、备份恢复、Service Worker 与离线刷新。

## GitHub Pages

将代码推送到 `main` 分支并启用仓库的 **Settings → Pages → GitHub Actions**。工作流会运行测试、构建并部署 `dist`；构建时的 `VITE_BASE_PATH` 来自 GitHub Pages 配置，因此仓库部署在子路径下也能正确注册 Service Worker 和 manifest。

代码会公开在仓库中；词条、waiting list、对话与 DeepSeek API Key 都只保存在使用设备的浏览器本地，不进入仓库或备份文件。
