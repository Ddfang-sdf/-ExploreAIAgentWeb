# Explore AI Agent Web

基于 React + Vite + Tailwind CSS 的 Explore AI Agent 前端界面。

## 技术栈

- **React 19** + **TypeScript**
- **Vite** 构建工具
- **Tailwind CSS 4** 样式框架
- **react-markdown** Markdown 渲染（含代码高亮 react-syntax-highlighter）

## 环境要求

- Node.js 18+
- npm 或 yarn

## 安装

```bash
git clone https://github.com/Ddfang-sdf/ExploreAIAgentWeb-dev.git
cd ExploreAIAgentWeb-dev
npm install
```

## 开发

确保后端服务已在 `http://localhost:3000` 启动后：

```bash
npm run dev
```

浏览器打开 `http://localhost:5173`。

## 构建部署

```bash
npm run build
```

构建产物在 `dist/` 目录，可直接部署到 Nginx、Caddy 等静态服务。

## 项目结构

```
src/
├── App.tsx        # 主应用（聊天界面、多会话管理）
├── index.css      # 全局样式（Tailwind + 自定义滚动条）
└── main.tsx       # React 入口
```

## API

前端通过 SSE 与后端 `/chat/stream` 端点实时通信：

| 事件 | 说明 |
|------|------|
| `{"type":"thinking","text":"..."}` | 实时思考过程 |
| `{"type":"answer","text":"..."}` | 回答内容 |
| `{"type":"done","session_id":"..."}` | 完成 |
