# NodeSeeker Docker 部署指南

本指南将帮助你使用 Docker 部署 NodeSeeker 应用。

## 文件说明

- `Dockerfile` - Docker 镜像构建文件
- `docker-compose.yml` - 开发环境 Docker Compose 配置
- `docker-compose.prod.yml` - 生产环境 Docker Compose 配置
- `.dockerignore` - Docker 构建忽略文件
- `build-and-push.sh` - 可选的手动镜像构建与发布脚本

## 镜像地址

本 Fork 默认使用 `ghcr.io/wirelouis/nodeseeker-docker:latest`。确认 [GitHub Actions](https://github.com/wirelouis/nodeseeker-docker/actions) 构建成功后再拉取。GHCR 首次发布的包可能为私有，需在 Packages 设置公开可见性，或通过拥有读取权限的账户登录 GHCR。

## 从原版升级（保留数据）

**先拉取新镜像，再停止旧容器。** 以下步骤针对 README 默认 `docker run` 部署（容器名 `nodeseeker`，端口 3010，命名卷 `nodeseeker_data`）。如果实际配置不同，务必沿用现有挂载、端口、环境变量、网络和其他启动参数。

```bash
docker pull ghcr.io/wirelouis/nodeseeker-docker:latest
docker inspect nodeseeker --format '{{range .Mounts}}{{println .Type .Name .Source .Destination}}{{end}}'
docker port nodeseeker
```

确认数据挂载为 `nodeseeker_data:/usr/src/app/data` 后：

```bash
# 停止写入并备份整个数据目录（包含 SQLite WAL 等文件）
docker stop nodeseeker
backup="./nodeseeker-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$backup"
docker cp nodeseeker:/usr/src/app/data/. "$backup/" || { docker start nodeseeker; exit 1; }

# 保留旧容器供回退
docker rename nodeseeker nodeseeker-old

# 使用原数据卷启动新版
docker run -d \
  --name nodeseeker \
  --restart unless-stopped \
  -p 3010:3010 \
  -v nodeseeker_data:/usr/src/app/data \
  ghcr.io/wirelouis/nodeseeker-docker:latest

docker logs --tail 100 nodeseeker
curl -f http://localhost:3010/health
```

新版启动后自动执行增量数据库迁移。登录 Web 控制台确认旧订阅、账号、Telegram 配置和新功能正常后，再清理旧容器（不要加 `-v`）。如需回退，请先停止新容器；若必须恢复旧数据库状态，使用升级前的完整数据目录备份，不能仅靠切回旧镜像撤销数据库迁移。

### Compose 升级

先确认现有 Compose 项目和卷，备份数据库。仅更换原配置中的 `image` 为 `ghcr.io/wirelouis/nodeseeker-docker:latest`，如有 `build:` 则移除该配置，保持其余参数和项目名不变。

```bash
docker compose pull nodeseeker
docker compose up -d --no-deps nodeseeker
docker compose logs --tail 100 nodeseeker
```

生产环境使用原有的 `-f docker-compose.prod.yml` 参数。不要执行 `docker compose down -v`，它会删除命名卷。若新镜像尚未发布或拉取失败，请先保持旧服务运行。

### 镜像暂未发布：从源码构建

```bash
git clone https://github.com/wirelouis/nodeseeker-docker.git
cd nodeseeker-docker
docker build -t nodeseeker-fork:local .
```

然后在上述升级步骤中，将镜像地址替换为 `nodeseeker-fork:local`；使用 Compose 时可设置 `NODESEEKER_IMAGE=nodeseeker-fork:local` 并执行 `docker compose up -d --no-deps --pull never nodeseeker`。同样保留已有数据卷。

## 快速开始

### 开发环境

1. 确保已安装 Docker 和 Docker Compose
2. 克隆项目到本地
3. 运行以下命令：

```bash
# 构建并启动服务
docker compose up -d

# 查看服务状态
docker compose ps

# 查看日志
docker compose logs -f nodeseeker
```

应用将在 http://localhost:3010 启动。

### 生产环境

1. 设置环境变量：

```bash
export JWT_SECRET="your-super-secret-jwt-key"
export TELEGRAM_BOT_TOKEN="your-telegram-bot-token"
export TELEGRAM_WEBHOOK_URL="https://your-domain.com/telegram/webhook"
```

2. 部署应用：

```bash
# 使用生产配置启动
docker compose -f docker-compose.prod.yml up -d

# 查看服务状态
docker compose -f docker-compose.prod.yml ps
```

## Windows 部署

在 Windows 上，你可以直接使用 Docker Compose 命令：

```powershell
# 开发环境
docker compose up -d

# 生产环境
docker compose -f docker-compose.prod.yml up -d

# 查看日志
docker compose logs -f

# 停止服务
docker compose down
```

## 配置说明

### 环境变量

生产环境需要设置以下环境变量：

- `JWT_SECRET` - JWT 密钥（必需）
- `TELEGRAM_BOT_TOKEN` - Telegram 机器人令牌（可选）
- `TELEGRAM_WEBHOOK_URL` - Telegram Webhook URL（可选）

### 数据持久化

- 开发环境：数据存储在 Docker 卷中
- 生产环境：数据存储在 `/opt/nodeseeker/data` 目录


## 低延迟配置

已有 RSS 间隔保留，交易监控建议在网页设为 10–15 秒。默认完整请求超时 10000 毫秒，可用 `RSS_TIMEOUT` 覆盖。自动抓取与推送独立执行；失败退避，Telegram 重试队列持久化。请单容器运行并遵守服务限流。

升级自动执行尚未执行的迁移（包括 `005_push_retry_queue.sql`、`006_keyword_aliases.sql`），请先备份完整 SQLite 数据目录。已使用本 Fork 的 Compose 无需改镜像地址，直接 `docker compose pull nodeseeker && docker compose up -d --no-deps nodeseeker`。

其他叫法为选填项，进入订阅管理后展开 **其他叫法**，点击对应关键词右侧的添加或编辑即可配置，最后保存订阅。旧规则保持原样；请刷新网页以加载新版 PWA 静态资源。

## 监控和日志

### 查看日志

```bash
# 查看应用日志
docker compose logs -f nodeseeker

# 查看所有服务日志
docker compose logs -f
```

### 健康检查

应用包含健康检查端点 `/health`，Docker 会自动监控服务状态。

### 自动更新（生产环境）

生产配置包含 Watchtower 服务，可以自动更新容器镜像。

## 故障排除

### 常见问题

1. **端口冲突**
   ```bash
   # 检查端口占用
   netstat -tulpn | grep :3010
   # 或者修改 docker-compose.yml 中的端口映射
   ```

2. **权限问题**
   ```bash
   # 确保数据目录权限正确
   sudo chown -R $USER:$USER /opt/nodeseeker/data
   ```

3. **容器无法启动**
   ```bash
   # 查看详细错误信息
   docker compose logs nodeseeker
   ```

### 重置环境

```bash
# 注意：以下为破坏性重置，会删除数据卷；普通升级切勿执行
docker compose down -v

# 清理未使用的资源
docker system prune -a
```

## 备份和恢复

### 备份数据

```bash
# 备份数据库
docker cp nodeseeker-app:/usr/src/app/data/nodeseeker.db ./backup/

# 或者直接备份数据卷
docker run --rm -v nodeseeker_data:/data -v $(pwd):/backup alpine tar czf /backup/nodeseeker-backup.tar.gz -C /data .
```

### 恢复数据

```bash
# 恢复数据库
docker cp ./backup/nodeseeker.db nodeseeker-app:/usr/src/app/data/

# 或者恢复整个数据卷
docker run --rm -v nodeseeker_data:/data -v $(pwd):/backup alpine tar xzf /backup/nodeseeker-backup.tar.gz -C /data
```

## 性能优化

1. **资源限制**：在 docker-compose.yml 中添加内存和 CPU 限制
2. **日志轮转**：配置日志轮转以防止日志文件过大

## 安全建议

1. 使用强密码和密钥
2. 定期更新 Docker 镜像
3. 配置防火墙规则
4. 启用 HTTPS
5. 定期备份数据
6. 监控系统资源使用情况