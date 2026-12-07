# NodeSeeker Docker

[![Docker Build](https://github.com/wirelouis/nodeseeker-docker/actions/workflows/docker-build.yml/badge.svg)](https://github.com/wirelouis/nodeseeker-docker/actions/workflows/docker-build.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![GHCR](https://img.shields.io/badge/GHCR-latest-blue)](https://github.com/wirelouis/nodeseeker-docker/pkgs/container/nodeseeker-docker)
[![Bun](https://img.shields.io/badge/Bun-1.0+-ff69b4.svg)](https://bun.sh/)

基于 **Bun + Hono.js + SQLite** 的 NodeSeek 社区 RSS 监控与 Telegram 推送系统。

## ✨ 功能特性

| 功能 | 说明 |
|------|------|
| 🔄 自动 RSS 抓取 | 10–3600 秒自定义间隔，独立抓取与推送、失败自动退避 |
| 🎯 智能关键词匹配 | 最多 5 个 AND 关键词组，每组可选 OR 同义词（默认折叠），支持正则表达式、作者/分类和屏蔽词 |
| 📱 Telegram 推送 | 新帖及未命中帖子的内容变化触发匹配，持久化重试队列、限流保护、耗时日志及命令管理 |
| 🌐 Web 控制台 | RESTful API + 可视化管理界面 |
| 🔐 安全认证 | JWT 认证 + 密码加密存储 |
| 📊 实时统计 | 推送统计与系统监控 |
| 📲 PWA 支持 | 离线访问、安装到桌面、推送通知 |

## 🚀 快速开始

### Docker 部署（推荐）

```bash
docker run -d \
  --name nodeseeker \
  -p 3010:3010 \
  -v nodeseeker_data:/usr/src/app/data \
  --restart unless-stopped \
  ghcr.io/wirelouis/nodeseeker-docker:latest
```

访问 http://localhost:3010，首次使用时创建管理员账户即可。镜像由本 Fork 的 GitHub Actions 构建；首次发布后若镜像仍为私有，请在 GitHub Packages 中设置公开可见性，或登录 GHCR 后拉取。

### 已部署本 Fork：升级到最新版

先备份数据库，在原 Compose 目录中执行：

```bash
docker compose pull nodeseeker && docker compose up -d --no-deps nodeseeker
docker compose logs --tail 100 nodeseeker
```

保留原项目名、镜像地址、数据卷及配置。启动时自动执行尚未执行的增量迁移（包括 `006_keyword_aliases.sql`），保留旧订阅及原有匹配行为。不要执行 `docker compose down -v`。

### 从原版升级（保留数据）

先确认新版镜像已发布并能拉取，再更新现有容器；不要删除原数据库卷。

```bash
docker pull ghcr.io/wirelouis/nodeseeker-docker:latest
docker inspect nodeseeker --format '{{range .Mounts}}{{println .Type .Source .Destination}}{{end}}'
```

若原版是按上方默认 `docker run` 命令部署、容器名为 `nodeseeker`、数据卷为 `nodeseeker_data`，可按 [无损升级步骤](docs/Docker.md#从原版升级保留数据) 更换镜像。若使用 Compose，只修改原 Compose 文件中的 `image`（并移除原 `build` 配置），保持原项目名、数据卷、端口、环境变量和网络不变，执行 `docker compose pull nodeseeker` 和 `docker compose up -d --no-deps nodeseeker`。

### Docker Compose

```bash
git clone https://github.com/wirelouis/nodeseeker-docker.git
cd nodeseeker-docker

# （可选）配置环境变量
cp .env.example .env

# 启动
docker compose pull
docker compose up -d
```

> 生产环境请使用 `docker compose -f docker-compose.prod.yml up -d`，详见 [Docker 部署文档](docs/Docker.md)。

### 本地开发

```bash
# 安装依赖（需要 Bun 1.0+）
bun install

# 配置环境变量
cp .env.example .env

# 启动开发服务器（热重载）
bun run dev
```

<details>
<summary>更多开发命令</summary>

```bash
bun run dev          # 开发模式（热重载）
bun run build        # 构建项目
bun run start        # 生产模式
bun run db:migrate   # 数据库迁移
bun test             # 运行测试
```

</details>

## ⚙️ 配置

无需任何环境变量即可运行，**开箱即用**。可选配置见 [.env.example](.env.example)：

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `3010` | 服务端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `CORS_ORIGINS` | `http://localhost:3010` | 允许的跨域源 |
| `RSS_CHECK_ENABLED` | `true` | 是否启用自动抓取及推送任务 |
| `RSS_TIMEOUT` | `10000` | 完整 RSS 请求超时（毫秒，1000–120000） |

> **RSS 源地址、抓取间隔、代理** 等配置已迁移到数据库，可在 Web 控制台 → **基础设置** 中动态修改。

## 🔧 初始化配置

1. 访问 http://localhost:3010，创建管理员账户
2. **配置 Telegram Bot**（可选）：
   - 在 Telegram 中通过 [@BotFather](https://t.me/BotFather) 创建 Bot 并获取 Token
   - 在控制台配置 Bot Token，向 Bot 发送 `/start` 完成绑定
3. **配置 RSS 源**（可选）：
   - 控制台 → 基础设置 → RSS 抓取设置
   - 可修改源地址、间隔、代理，支持 **测试连接**

## ⚡ 低延迟监控与推送

在 Web 控制台 → RSS 配置中可将抓取间隔设为 10–15 秒（最低 10 秒）。已有配置保持不变，不会擅自提高抓取频率。RSS 抓取与 Telegram 推送独立执行，新文章入库或未命中帖子内容更新后立即触发匹配，手动刷新与自动轮询共用单一抓取任务。请求失败时退避，遵守 RSS 和 Telegram 的 Retry-After；Telegram 短暂网络故障最多重试三次（共四次发送尝试，10 分钟有效期），只对新版新入队的帖子生效，旧的未推送记录不会被自动重发。网络超时后服务端是否已接受消息有时无法确定，因此不能保证绝对无重复。日志记录抓取、Telegram 请求及发布到发送的耗时；实际通知延迟仍取决于上游 RSS 更新和网络。

独立推送任务每 2 秒检查队列；暂时发送失败按 5 / 15 / 45 秒（或服务端要求的更长等待）重试，最多四次发送尝试。单实例串行发送，私人聊天约 1.1 秒、群组约 3.1 秒最小发送间隔。旧状态 1 记录不自动重发，状态 0 正常匹配。建议单容器运行。

```bash
docker compose logs -f nodeseeker
```

日志示例（非实测）：`新增 1 篇 | 抓取及入库 320ms`、`推送成功 #12345 | Telegram 210ms | 发布至发送 7s`。10 秒轮询理论平均等待 5 秒，不含上游 RSS、网络及队列等待。

## 📱 Telegram 通知

通知顶部仅显示本帖实际命中的关键词和其他叫法，用空格分隔，不再显示 AND / OR 表达式。例如：

```text
🎯 出 lift s2 🗂️ 交易

【剩余价值出】PPF lift s2 年付49刀
```

设置 `圣何塞` 的其他叫法为 `SJC, San Jose` 时，如果帖子仅命中 `SJC`，通知只显示 `SJC`；若同时命中多个叫法，则一并显示，重复词去重。普通关键词保留配置的写法，正则表达式显示实际匹配的文本。匹配条件、屏蔽词、分类、作者及原帖链接不变；订阅管理和 Telegram 的 `/list` 仍显示完整规则。

## 🤖 Telegram Bot 命令

| 命令 | 说明 |
|------|------|
| `/start` | 绑定账户 |
| `/list` | 查看订阅列表 |
| `/add 关键词1 ... 关键词5` | 添加订阅（最多 5 组，可选 `--or2 SJC,San Jose` 和 `--exclude 收,求购`） |
| `/del 订阅ID` | 删除订阅 |
| `/post` | 查看最近文章 |
| `/stop` / `/resume` | 停止 / 恢复推送 |

### 其他叫法（OR 匹配）

普通订阅保持原来的五个关键词输入框。需要兼容多种叫法时，展开 **其他叫法**，在对应关键词右侧点击 **添加**。已设置的叫法以标签显示，点击 **编辑** 修改，清空即可删除。每项最多添加 5 个其他叫法（每个最多 100 字符），以中英文逗号、分号或换行分隔，不区分大小写。点击 **完成** 收起输入框，最后使用订阅表单的添加或保存按钮提交整条规则。折叠不会禁用已设置的叫法。

例如关键词 1 为 `DMIT`，关键词 2 为 `圣何塞`，第二组同义词为 `SJC, San Jose`，屏蔽词为 `收,求购`：

```text
DMIT AND (圣何塞 OR SJC OR San Jose) AND NOT (收 OR 求购)
```

| 帖子 | 结果 |
|---|---|
| 出 DMIT SJC | 匹配 |
| 出 DMIT San Jose | 匹配 |
| 出 DMIT LAX | 不匹配 |
| 收 DMIT 圣何塞 | 屏蔽 |
| 出其他商家 SJC | 不匹配 |

Telegram 同样支持 `/add DMIT 圣何塞 --or2 SJC,San Jose --exclude 收,求购`；`--or1` 至 `--or5` 对应主关键词位置。未填写主关键词的组不能配置同义词。主关键词支持原有正则格式，同义词仅为字面量，不将 `|` 或 `.*` 解释成正则。历史帖子列表的订阅筛选仍为标题和正文的字面量查询，不等同于实时匹配器的全部正则及作者/分类规则。

<details>
<summary>关键词匹配格式</summary>

在 Web 控制台的订阅管理中可添加或编辑最多五个关键词，并配置多个屏蔽词（中英文逗号、分号或换行分隔）。任一屏蔽词出现在标题或 RSS 提供的正文中，即跳过该订阅；屏蔽词按字面量匹配，不区分大小写，且不受仅匹配标题设置影响。其他订阅独立判断。已有订阅通过自动数据库迁移保留；不会批量重新推送历史帖子。仍在 RSS 中且标题、正文、作者或分类发生变化的未命中帖子会重新匹配；已推送帖子仅更新内容，不重复通知。已匹配未推送记录保留原有重试状态与期限。此功能依赖上游 RSS 同步编辑后的内容，不额外请求帖子页面。

例如：`/add DMIT --exclude 收,求购`。已有订阅不设置同义词时仍为原有 AND 模式。注意 `收` 也会匹配 `收费`、`回收` 等文本。

**普通字符串**：`JavaScript` — 匹配包含该文本的内容

**正则表达式**：
- `/javascript/i` — 不区分大小写
- `/\d{4}年/` — 匹配 4 位数字 + "年"
- `regex:新特性|特性` — `regex:` 前缀

```bash
# 示例
/add /javascript/i React       # 混合使用
/add regex:AI|人工智能 深度学习    # regex: 前缀
/add /\d+\.?\d*GB/ 内存         # 匹配规格
```

</details>

## 📁 项目结构

```
src/
├── config/          # 配置文件
├── components/      # React 组件
├── database/        # 数据库迁移
├── routes/          # API 路由
├── services/        # 业务逻辑服务
├── types/           # TypeScript 类型
└── utils/           # 工具函数
```

## 🔧 故障排除

| 问题 | 解决方案 |
|------|----------|
| 端口冲突 | 修改 `.env` 中的 `PORT` |
| 数据库权限 | 确保 `data/` 目录有写权限 |
| Telegram Bot 无响应 | 检查 Token 并发送 `/start` 绑定 |
| RSS 抓取失败 | 检查网络 / RSS 源可用性 / 代理设置 |
| RSS 配置不生效 | 修改间隔后点击 **重启任务** |

```bash
# 诊断命令
docker-compose logs nodeseeker    # 查看日志
curl http://localhost:3010/health # 健康检查
```

## 📚 更多文档

| 文档 | 说明 |
|------|------|
| [Docker 部署指南](docs/Docker.md) | 详细的 Docker / Compose / 生产部署说明 |
| [API 文档](API.md) | 完整的 RESTful API 接口文档 |
| [CI/CD 文档](docs/CI-CD.md) | 测试与镜像发布 |
| [更新记录](CHANGELOG.md) | 版本变更 |

## 🙏 技术栈

[Bun](https://bun.sh/) · [Hono.js](https://hono.dev/) · [SQLite](https://sqlite.org/) · [grammY](https://grammy.dev/)

## 📄 许可证

[MIT](LICENSE)
