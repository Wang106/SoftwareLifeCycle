# 应用发布表单 · 本地走查环境

用来亲手走完「选项目/标准发布 → 准备不可变预览 → 勾确认 → 提交 → 查回执」这条链路，不碰任何真实环境。
线上公开实例是只读且未配置可信身份的，这条链路在那里必然走不通，所以需要本地这套。

所有内容都在回环地址上跑 HTTPS：`browser-session` 和 `browser-auth` 会对 origin 做规范化并拒绝 `http`，所以不能用明文 HTTP 走查。

## 需要先有

- Python 3.11+，后端依赖已按 `backend/requirements.txt` 装好
- Node 20+，`frontend/node_modules` 已 `npm install`
- 一个本地 PostgreSQL（下面给最小做法）

`bootstrap` 里的迁移和建库命令不会自动创建数据库本身，先手动建：

```bash
sudo -u postgres psql -c "CREATE ROLE slc LOGIN PASSWORD 'slc_dev_password';"
sudo -u postgres psql -c "CREATE DATABASE software_lifecycle OWNER slc;"
```

数据库连接串可用 `HARNESS_DATABASE_URL` 覆盖。

没有系统 PostgreSQL 时，可以用便携版二进制，不需要 root：

```bash
pip install --user pgserver
PG="$(python3 -c 'import pgserver,os;print(os.path.join(os.path.dirname(pgserver.__file__),"pginstall","bin"))')"
chmod +x "$PG"/*
"$PG/initdb" -D "$PWD/.state/pgdata" -U slc --auth=trust -E UTF8
"$PG/pg_ctl" -D "$PWD/.state/pgdata" -l "$PWD/.state/logs/pg.log" -o "-p 5432 -h 127.0.0.1 -k /tmp" start
"$PG/createdb" -h 127.0.0.1 -p 5432 -U slc software_lifecycle
```

注意这些脚本不会替你启动数据库，`bootstrap` 只做迁移和数据。

## 四步

```bash
cd scripts/local-harness
./run.sh bootstrap   # 生成一次性 CA + 服务端证书 + 会话密钥，迁移、灌演示数据、授合成身份
./run.sh up          # 启动 OIDC 桩(9443)、后端(8443)、前端(3000)
```

浏览器打开 https://localhost:3000/releases/application/new ，在左栏 Account 页点「登录」走一次 OIDC 跳转，再回表单。首次访问会因为自签证书报警，本地环境选择继续即可。

```bash
./run.sh status      # 三个健康端点
./run.sh down        # 全停
```

无头走查（自动截图 + 断言全链路）：

```bash
./run.sh walk        # 结果在 .state/shots/ 与 .state/walk.log
```

## 表单怎么填

1. **项目**：选一个，或留 `不选择`（不绑定项目是合法的）。
2. **标准发布**：选一个 SSR 记录，同样可以留空。
3. **版本**：必填，≤100 字符，同一项目/软件下必须唯一，重复提交会 409。
4. **发布说明**：可空，≤4000。
5. **原因**：必填，≤4000。
6. 点 **准备不可变预览**：后端回填客户/软件/SSR 派生字段并给出 `Request UUID`。
7. 勾选确认框 → **提交空 DRAFT**。
8. 三种结果：`Original audit receipt verified`（附审计事件号）、`Request rejected`（附原因，不自动重试）、`Outcome unknown`（**不要重提**，改用恢复文本查回执）。

## 恢复文本与「仅恢复用于查询回执」

提交后页面给出 `asr-recovery-export` 文本。粘贴到「恢复先前的请求」并点「仅恢复用于查询回执」后，只在本地还原原始请求，**不会重新提交**；再点「检查原始审计回执」才走 `POST /auth/application-release-receipt` 查询已存在的 `release_id` 与审计事件号。用于「结果未知」时避免撞 `request_conflict`。

## 已知坑

- 前端 `fetch` 不认 `NODE_EXTRA_CA_CERTS`，必须 `NODE_OPTIONS=--use-openssl-ca`，且 CA 要被 OpenSSL 信任（脚本已处理）。
- 证书 SAN 必须同时含 `localhost` 和 `127.0.0.1`，否则 `sessionConfig` 的 origin 校验会失败。
- `/auth/login` 只接受 POST，直接 GET 会 405，从页面表单按钮进。
- `BROWSER_SESSION_KEY` 必须是 **base64url**（`-` `_`，无 `=`）且解码后正好 32 字节，`decode()` 会校验字符集和回编码，否则账户页只会显示「此环境暂未开放登录」。
- `backend/app` 是命名空间包（没有 `__init__.py`），环境里若装了同名 `app` 包会遮蔽它，所以 `run.sh` 把 `_shim/` 放在 `PYTHONPATH` 最前，用 `__path__` 钉住仓库内的包。
- `frontend/package.json` 里的 `playwright-core` 版本要和你装的浏览器匹配；`PLAYWRIGHT_BROWSERS_PATH` 指到 `.state/pw-browsers` 可避免撞系统目录权限。
- App Router 里下划线开头的目录是私有目录，不参与路由，放临时路由别用 `__` 前缀。

## 运行时产物

`.state/` 下的 CA 私钥、服务端证书、`session.key`、日志、截图都不入库（见 `.gitignore`）。它们是本机一次性的，删掉重跑 `bootstrap` 即可。
