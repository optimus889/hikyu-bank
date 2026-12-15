[English](README.md) | 简体中文

# Hikyu Bank

一个模拟网上银行系统：后端是 Java Spring Boot REST API，账本存放在 PostgreSQL，前端用原生 HTML/CSS/JavaScript（ES modules）实现。

> 本项目是 Northeastern University **ITC6670** 课程的小组项目。系统中的资金、用户、验证码和付款全部是模拟数据，不会接入真实的短信、邮件、银行卡网络或银行。

## 目录

- [功能概览](#功能概览)
- [技术栈](#技术栈)
- [架构](#架构)
- [后端设计](#后端设计)
- [目录结构](#目录结构)
- [本地运行](#本地运行)
- [配置说明](#配置说明)
- [API 接口](#api-接口)
- [Demo 账号](#demo-账号)
- [测试](#测试)
- [截图](#截图)
- [团队与分工](#团队与分工)
- [版本说明](#版本说明)
- [关于](#关于)

## 功能概览

**登录与安全**
- 两步登录：先输入用户名和密码，再输入 6 位短信或邮件验证码，**同时**输入 4 位永久银行卡 PIN。
- 验证码是模拟的，直接显示在页面上，不会真的发出去。
- 注册时自选用户名、密码（12–72 个字符）和银行卡 PIN。新用户会自动获得一个 Checking 账户（$1,000）和一个 Everyday Saving 账户（$200），开户余额都是模拟数据。
- 支持修改密码、修改 PIN、退出所有会话。这三个操作都会让现有的所有会话失效。
- 锁定与限流：连续 5 次登录失败锁定 30 秒；验证码输错 5 次需要重新登录；同一 IP 每小时最多注册 20 次。

**账户与银行卡**
- 查看账户列表（Checking、Savings、Credit、Loan、Investment），包括余额、信用额度和最低还款额。
- 开户：Checking 和 Savings 立即开通（每种每人限一个）；Credit、Loan、Investment 只记录为 `pending` 申请。
- 给账户改昵称。
- 锁定或解锁模拟的借记卡/信用卡，锁卡后不能发起新的消费。

**转账与付款**
- 本人账户间转账，需要短信/邮件付款验证码。
- 按用户名向其他 Hikyu 用户付款，需要先核验收款人，再输入银行卡 PIN 和付款验证码。
- Bill Pay：向已保存的演示账单方即时付款（模拟），需要 PIN 和付款验证码。
- 用 Checking 或 Saving 偿还信用卡，禁止超额还款。
- 常用收款人（个人和账单方）的新增、编辑、删除。
- 每一笔资金变动都会写入两条关联的账本记录，同一个请求 key 只会生效一次（幂等），并生成回执。

**交易记录**
- 服务端搜索：按日期范围、金额范围、类型、账户、分类、关键词筛选，支持排序和分页。
- 查看单笔交易详情。
- 导出 CSV 对账单（最多 367 天、10,000 条；文本单元格做了转义，防止表格公式注入）。

**财务洞察**
- 按月、按分类设置预算，显示实际支出、剩余额度和是否超支。
- 智能助手可以回答余额和支出相关的问题。默认使用本地规则；代码里有 OpenAI 适配器，但不配置就**不启用**。

**提醒与通知**
- 提醒规则：低余额、大额交易、储蓄目标、还款到期、定时提醒。
- 通知收件箱：标记已读、标记已处理、全部已读、删除。
- 转账、付款、消费后会自动生成提醒并去重，是否发送由用户偏好控制。

**演示工具**
- 模拟借记卡或信用卡消费（商户、分类、金额），需要 PIN 和验证码确认。

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | HTML5、CSS、原生 JavaScript（ES modules）、`fetch` API。不用框架，也不需要构建。 |
| 后端 | Java 17、Spring Boot 3.5.16（Spring Web MVC、Spring JDBC `JdbcTemplate`、Bean Validation）、`spring-security-crypto`（只用了 BCrypt）、Maven Wrapper（Maven 3.9.11） |
| 数据库 | PostgreSQL（Docker 镜像 `postgres:17`，或 Supabase），用 Flyway 管理表结构（`V1`–`V8`） |
| 测试 | 后端：JUnit 5、Spring Boot Test、MockMvc、Mockito；前端：Node.js 内置 test runner；启动脚本：Python `unittest` |
| 工具 | Docker Compose v2、Shell / PowerShell 启动脚本、Postman collection |
| 可选集成 | 助手的 OpenAI Chat Completions 适配器（默认关闭） |

没有使用：Spring Data JPA / Hibernate、Spring Security 过滤器链、JWT、Swagger/OpenAPI。

## 架构

网页和 REST API 都由 Spring Boot 在同一个源（`http://localhost:8080`）下提供。构建时 Maven 会把 `frontend/` 复制到 JAR 的 `static/` 目录，所以不需要单独的前端服务器。

```mermaid
flowchart LR
    subgraph Browser["浏览器"]
        P["HTML 页面<br/>login · verify · register · index"]
        JS["ES modules<br/>js/api/client.js → /api/v1"]
        P --> JS
    end

    subgraph SB["Spring Boot 应用（端口 8080）"]
        ST["静态资源<br/>（从 frontend/ 复制）"]
        IC["ApiSessionInterceptor<br/>会话 + 请求头校验"]
        C["Controllers<br/>web/controller"]
        S["Services<br/>application/service · auth"]
        R["Repositories<br/>dataaccess (JDBC)"]
        EH["ApiExceptionHandler<br/>{code, message}"]
        IC --> C --> S --> R
        C -.错误.-> EH
    end

    DB[("PostgreSQL<br/>schema hikyu<br/>Flyway V1–V8")]

    P -- "GET 页面" --> ST
    JS -- "JSON + 会话 Cookie" --> IC
    R --> DB

    AI["OpenAI Chat Completions<br/>（可选，默认关闭）"]
    EXT["Bubble / Zapier / WordPress<br/>（预留，未实现）"]
    S -.-> AI
    S -.-> EXT
```

虚线表示可选或预留的集成。其中只有 OpenAI 适配器有实际代码；Bubble、Zapier、WordPress 只是文档里记录的扩展点（见 `backend/src/main/hikyubank/dataaccess/integration/README.md`）。

更多细节见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 后端设计

### 分层

| 层 | 包 | 职责 |
|---|---|---|
| Web | `hikyubank.web` | REST controller、会话拦截器、错误映射，不放业务规则 |
| Application | `hikyubank.application` | Service、DTO（带 Bean Validation 的 Java record）、领域 record、登录流程 |
| Data access | `hikyubank.dataaccess` | Repository 接口，以及基于 `JdbcTemplate`、使用绑定参数的 PostgreSQL 实现 |
| Storage | `hikyubank.storage` | 一次性写入 demo 数据、初始化 PIN |
| Schema | `resources/db/migration` | Flyway SQL 迁移脚本。表结构以 SQL 为准，不自动生成 |

### 鉴权与会话

- 使用**服务端 HTTP Session**，不用 token。会话 Cookie 设置了 `HttpOnly` 和 `SameSite=Strict`，30 分钟超时。
- `ApiSessionInterceptor` 拦截所有 `/api/v1/**` 请求：
  - `/api/v1/auth/**` 和 `/api/v1/health` 无需登录；其他接口都要求已完成验证的会话，否则返回 `401 SESSION_REQUIRED`。
  - 所有写请求（GET/HEAD/OPTIONS 以外）必须带 `X-Hikyu-Request: web` 请求头。项目没有配置 CORS，跨站页面加不上这个头，以此防御 CSRF。
  - 统一加上 `Cache-Control: no-store` 和 `X-Content-Type-Options: nosniff`。
- 密码和 PIN 用 **BCrypt** 哈希存储，API 永远不会返回它们。
- 每个用户有一个 `auth_version`。修改密码、修改 PIN 或"退出所有设备"都会让它加一，旧会话在下一次请求时就会被拒绝。
- 验证成功后会更换 Session ID（`changeSessionId`）。

### 付款二次验证

- 资金操作需要一次性的**付款验证码**，和登录验证码是分开的。
- 验证码绑定用户、当前会话，以及完整付款内容（类型、账户、金额、备注、幂等 key）的 SHA-256 哈希。改动任何字段都要重新获取验证码。
- 验证码 5 分钟过期，输错 5 次锁定，每个用户 10 分钟内最多申请 10 次。
- 数据库只存哈希（`payment_verifications` 表）。输错的次数在独立事务（`REQUIRES_NEW`）里记录，即使付款回滚，计数也不会丢。

### 资金操作的一致性

- 每个资金操作都包在 `@Transactional` / `TransactionTemplate` 事务里。
- 对用户行和账户行加行锁（`SELECT … FOR UPDATE`），并按固定顺序加锁，避免双向付款时死锁。
- 幂等：`transfers`、`peer_payments`、`financial_operations` 三张表都有 `UNIQUE (user_id, idempotency_key)`。重复请求返回原来的回执；同一个 key 但内容不同则返回 `IDEMPOTENCY_CONFLICT`。
- 数据库约束兜底业务规则：余额不能为负、金额用 `NUMERIC(19,2)`、每人只能有一个未关闭的 Checking/Savings、每笔转账在每个账户上只有一条记录，并用 `(account_id, user_id)` 复合外键保证记录不能指向别人的账户。
- 集成测试覆盖了并发重复请求、并发透支以及强制第二条账本记录失败后的整体回滚。

### 异常处理

`ApiExceptionHandler`（`@RestControllerAdvice`）把所有错误统一返回为 `{"code": "...", "message": "..."}`：

| 来源 | HTTP | Code |
|---|---|---|
| `BankException`（业务规则） | 按抛出时指定（400/401/403/404/409/429/503…） | 例如 `INSUFFICIENT_FUNDS`、`SESSION_REQUIRED` |
| Bean Validation 校验失败 | 400 | `VALIDATION_ERROR`（每个字段对应固定的英文提示） |
| JSON 格式错误或含未知字段 | 400 | `INVALID_JSON` |
| 路径或参数中的 UUID 无效 | 400 | `INVALID_RESOURCE_ID` |
| 违反数据库约束 | 409 | `ACCOUNT_ALREADY_OPEN` 或 `DATA_CONFLICT` |
| 其他数据库错误 | 503 | `DATABASE_UNAVAILABLE` |

### 数据模型

所有表都在 `hikyu` schema 下，主键都是 UUID。

| 表 | 用途 |
|---|---|
| `users` | 登录凭据（BCrypt 哈希）、脱敏手机号/邮箱、`auth_version` |
| `accounts` | Checking、Savings、Credit、Loan、Investment 账户；余额、状态、信用相关字段 |
| `transactions` | 账本明细。`kind` 取值：income、expense、transfer、peer_transfer、credit_payment |
| `transfers` | 本人账户间转账（每笔两条记录） |
| `peer_payments` | 用户间付款（两条记录，双方各一条） |
| `financial_operations` | 消费、信用卡还款、账单支付 |
| `payment_verifications` | 付款验证码哈希，绑定会话和付款内容 |
| `saved_payees` | 常用收款人和账单方（软删除，保留历史） |
| `card_controls` | 每个 Checking/Credit 账户的锁卡状态 |
| `budgets` | 按月的分类预算 |
| `alerts` | 每个账户的提醒规则 |
| `notifications`、`notification_recipients`、`notification_account_links` | 收件箱消息，以及每个用户各自的已读/已处理状态 |
| `user_preferences` | 是否开启低余额、大额交易自动提醒 |
| `alert_events`、`peer_alert_events`、`financial_alert_events` | 自动提醒去重 |

```mermaid
erDiagram
    USERS ||--o{ ACCOUNTS : owns
    USERS ||--o| USER_PREFERENCES : has
    USERS ||--o{ SAVED_PAYEES : saves
    USERS ||--o{ BUDGETS : plans
    USERS ||--o{ PAYMENT_VERIFICATIONS : requests
    USERS ||--o{ TRANSFERS : makes
    USERS ||--o{ PEER_PAYMENTS : "sends / receives"
    USERS ||--o{ FINANCIAL_OPERATIONS : makes
    USERS ||--o{ NOTIFICATION_RECIPIENTS : receives
    ACCOUNTS ||--o{ TRANSACTIONS : records
    ACCOUNTS ||--o{ ALERTS : watches
    ACCOUNTS ||--o| CARD_CONTROLS : "card lock"
    TRANSFERS ||--|{ TRANSACTIONS : "2 legs"
    PEER_PAYMENTS ||--|{ TRANSACTIONS : "2 legs"
    FINANCIAL_OPERATIONS ||--|{ TRANSACTIONS : "1-2 legs"
    SAVED_PAYEES |o--o{ FINANCIAL_OPERATIONS : "bill payee"
    ALERTS |o--o{ NOTIFICATIONS : triggers
    NOTIFICATIONS ||--o{ NOTIFICATION_RECIPIENTS : "delivered to"
```

迁移历史和兼容性规则见 [docs/MIGRATION.md](docs/MIGRATION.md)。

## 目录结构

**后端**（`backend/`）

```text
backend/
├── pom.xml                         # Spring Boot 3.5.16、Java 17；同时把 ../frontend 复制到 static/
├── mvnw, mvnw.cmd                  # Maven Wrapper
├── src/main/                       # 非标准源码根目录（没有 java/ 这一层）
│   ├── hikyubank/
│   │   ├── HikyuBankApplication.java     # 启动类
│   │   ├── config/                 # BCrypt、Clock、拦截器注册、AI 配置、带保护的 Flyway 迁移
│   │   ├── web/controller/         # 15 个 REST controller，统一在 /api/v1 下
│   │   ├── web/security/           # ApiSessionInterceptor、RegistrationLimiter
│   │   ├── web/error/              # ApiExceptionHandler、校验提示文案
│   │   ├── application/service/    # 业务 service（转账、付款、银行业务、提醒等）
│   │   ├── application/auth/       # 登录、验证码和会话规则
│   │   ├── application/dto/        # 带校验的请求/响应 record
│   │   ├── application/model/      # 领域 record（Account、Transaction、Alert 等）
│   │   ├── application/integration/# 助手网关（规则版、OpenAI 版）、限流器
│   │   ├── dataaccess/repository/  # Repository 接口
│   │   ├── dataaccess/postgresql/  # JdbcTemplate 实现
│   │   └── storage/                # Demo 数据初始化、PIN 初始化
│   └── resources/
│       ├── application.yml         # 全部配置，可用环境变量覆盖
│       ├── db/migration/           # Flyway V1–V8
│       └── seed/demo-data.json     # Demo 账户、交易和提醒
├── src/test/                       # 6 个 JUnit 测试类（集成测试连真实 PostgreSQL）
└── tests/packaged_smoke.py         # 针对打包后 JAR 的 HTTP 冒烟测试
```

**前端**（`frontend/`）

```text
frontend/
├── login.html, verify.html, register.html   # 登录、验证、注册页面
├── index.html                      # 银行主应用（单页，hash 路由）
├── js/api/                         # REST 客户端；client.js 设置基础路径 /api/v1
├── js/auth/                        # 登录、验证、注册页面逻辑和 demo 提示
├── js/views/                       # 转账付款、银行业务、交易记录、设置、助手
├── js/components/                  # 账户卡片、提醒、收件箱、对话框、表单校验
├── js/main.js, js/app.js           # 应用启动和路由
├── css/                            # 按模块拆分的样式表
├── assets/hikyu-pixiu.png          # Logo
└── tests/                          # Node 测试（*.test.js）和 DOM/浏览器检查（*.cjs）
```

**根目录**

```text
start.sh, start.cmd, scripts/       # 启动脚本（本地 Docker 或 Supabase）及其测试
compose.yaml                        # 本地 PostgreSQL（使用已存在的外部数据卷）
compose.test.yaml                   # 独立的 PostgreSQL，端口 55432，用于演示和测试
.env.*.example                      # 配置模板
docs/                               # API、架构、迁移、测试结果、Postman
deliverables/                       # V6–V10 各次课程交付的归档（ZIP 和说明）
```

## 本地运行

### 环境要求

| 工具 | 版本 | 用途 |
|---|---|---|
| JDK | 17 及以上 | 后端（需要 `java` 和 `javac`） |
| Maven | 无需安装 | Wrapper 会自动下载 Maven 3.9.11 |
| PostgreSQL | Docker 中的 17（`postgres:17`），或已有的 PostgreSQL/Supabase | 数据库 |
| Docker + Compose v2 | 较新版本 | 本地数据库 |
| Node.js | 18 及以上（已用 22 测试） | 仅前端测试需要 |
| Python | 3 | 仅启动脚本测试和冒烟测试需要 |

首次运行需要联网，用来下载 Maven 和依赖。

### 1. 启动数据库

第一次运行最简单的方式是用独立的测试数据库。它会新建一个数据卷，监听 `127.0.0.1:55432`，同时创建自动化测试用的 `hikyu_bank_test` 库。

```bash
docker compose -p hikyu-bank-batch2-test -f compose.test.yaml up -d --wait database
```

### 2. 启动后端

```bash
cd backend
chmod +x mvnw
HIKYU_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_extension_demo \
HIKYU_DB_USER=hikyu \
HIKYU_DB_PASSWORD=hikyu_test_only \
./mvnw spring-boot:run
```

启动时 Flyway 会执行 V1–V8 迁移，并写入三个 demo 用户。看到 `Started HikyuBankApplication` 就说明启动好了。应用监听 **8080 端口**（默认只绑定本机回环地址）。

检查一下：

```bash
curl http://localhost:8080/api/v1/health
```

正常会返回：`{"status":"UP","storage":"postgresql","demo":true}`

### 3. 打开前端

前端不需要单独启动，直接打开：

**http://localhost:8080/login.html**

前端是怎么连到后端的：
- `frontend/js/api/client.js` 里的 `baseURL: "/api/v1"` 是相对路径，请求会发到提供页面的同一个源。
- 请求会带上会话 Cookie（`credentials: "same-origin"`），并附加 `X-Hikyu-Request: web` 请求头。
- 直接双击打开 HTML，或者用 Live Server 等静态服务器打开都不行：那里没有 API，项目也没有配置 CORS。
- 修改 `frontend/` 下的文件后，需要重启后端，文件才会重新复制过去。

### 另一种方式：启动脚本

启动脚本会读取 `.env.*` 文件、启动数据库并运行 Spring Boot。

```bash
chmod +x start.sh backend/mvnw
./start.sh local
```

```bash
./start.sh cloud
```

Windows（命令提示符）：

```bat
start.cmd local
```

注意：
- `local` 模式使用 `compose.yaml`，它挂载的是一个**已存在的外部数据卷** `hikyu-bank-project_hikyu_postgres_data`。新电脑上要先执行 `docker volume create hikyu-bank-project_hikyu_postgres_data`，或者直接用上面的独立数据库方式。
- `cloud` 模式通过 `.env.supabase`（从 `.env.supabase.example` 复制）连接 Supabase，不需要 Docker。
- 如果检测到 V5 之前的旧数据库，启动会停下来，直到设置 `HIKYU_EXTENSION_MIGRATION_APPROVED=true`。详见 [docs/MIGRATION.md](docs/MIGRATION.md)。
- 换端口可以用 `PORT=8081 ./start.sh local`。

### 停止

按 `Ctrl+C` 停止 Spring Boot，然后停止数据库：

```bash
docker compose -p hikyu-bank-batch2-test -f compose.test.yaml stop database
```

## 配置说明

所有配置都在 `backend/src/main/resources/application.yml` 中，都可以用环境变量覆盖。启动脚本会从 `.env.local`、`.env.supabase`、`.env.extensions` 读取这些变量。仓库里提供了模板：`.env.local.example`、`.env.supabase.example`、`.env.extensions.example` 和 `.env.example`。真实的 `.env.*` 文件不要提交（已在 `.gitignore` 中忽略）。

| 变量 | 用途 | 是否必填 | 默认值 / 示例 |
|---|---|---|---|
| `HIKYU_DB_URL` | PostgreSQL 的 JDBC URL | 默认值不合适时必填 | `jdbc:postgresql://localhost:5432/hikyu_bank` |
| `HIKYU_DB_USER` | 数据库用户名 | 默认值不合适时必填 | `hikyu` |
| `HIKYU_DB_PASSWORD` | 数据库密码 | 默认值不合适时必填 | `hikyu_local_demo`（仅限本地演示） |
| `PORT` | HTTP 端口 | 否 | `8080` |
| `SERVER_ADDRESS` | 绑定地址 | 否 | `127.0.0.1` |
| `HIKYU_DB_MODE` | `local` 或 `cloud`，由启动脚本设置 | 否 | `local` |
| `HIKYU_SEED_ENABLED` | 启动时是否写入三个 demo 用户 | 否 | `true` |
| `HIKYU_DEMO_PASSWORD` | Demo 用户的初始密码 | 否 | `HikyuDemo2026!` |
| `HIKYU_EXTENSION_MIGRATION_APPROVED` | 是否允许升级 V5 之前的旧数据库 | 否 | `false` |
| `HIKYU_UUID_MIGRATION_APPROVED` | 是否允许在云端数据库上执行 V2–V4 的 UUID 迁移 | 否 | `false` |
| `HIKYU_AI_MODE` | `demo`（本地规则）或 `openai` | 否 | `demo` |
| `HIKYU_AI_KEY` | OpenAI API key，仅 `openai` 模式需要 | 仅 `openai` 模式 | 空 |
| `HIKYU_AI_MODEL` | Chat Completions 模型名 | 仅 `openai` 模式 | 空 |
| `HIKYU_AI_URL` | Chat Completions 接口地址 | 否 | `https://api.openai.com/v1/chat/completions` |
| `HIKYU_AI_TIMEOUT_SECONDS` | 调用超时（秒） | 否 | `10` |
| `HIKYU_AI_MAX_TOKENS` | 输出 token 上限 | 否 | `512` |
| `HIKYU_AI_REQUESTS_PER_MINUTE` | 每个用户每分钟的助手调用上限（1–60） | 否 | `10` |
| `HIKYU_AI_ALLOW_LOCAL_HTTP` | 是否允许 HTTP（非 HTTPS）的 AI 地址，仅用于测试 | 否 | `false` |
| `HIKYU_TEST_DB_URL` / `_USER` / `_PASSWORD` | 测试数据库，URL 必须以 `/hikyu_bank_test` 结尾 | 跑后端测试时必填 | `jdbc:postgresql://127.0.0.1:55432/hikyu_bank_test` |

项目没有使用 Spring profile，也没有 JWT 密钥：会话保存在服务端。

`./start.sh local` 用的 `.env.local` 示例：

```dotenv
HIKYU_DB_NAME=hikyu_bank
HIKYU_DB_PORT=5432
HIKYU_DB_USER=hikyu
HIKYU_DB_PASSWORD=change-me
```

## API 接口

基础路径 `/api/v1`，请求和响应都是 JSON。错误统一为 `{"code","message"}`，JSON 中出现未知字段会被拒绝。

- **鉴权** 一列：*公开* 表示不需要会话；*需登录* 表示需要已验证的登录会话。
- 所有写请求（POST、PUT、PATCH、DELETE）还必须带 `X-Hikyu-Request: web` 请求头。
- 项目没有集成 Swagger/OpenAPI 页面。请求和响应字段见 [docs/API.md](docs/API.md)，Postman collection 在 [docs/postman/](docs/postman/)。

**登录与健康检查**

| 方法 | 路径 | 说明 | 鉴权 |
|---|---|---|---|
| GET | `/health` | 存活检查，同时检查数据库连接 | 公开 |
| POST | `/auth/register` | 注册用户，设置密码和 PIN | 公开 |
| POST | `/auth/login` | 校验用户名和密码，开始验证流程 | 公开 |
| POST | `/auth/code` | 下发模拟的短信/邮件验证码 | 公开 |
| POST | `/auth/verify` | 校验验证码和 PIN，建立会话 | 公开 |
| GET | `/auth/session` | 当前用户和会话过期时间 | 公开（未登录返回 401） |
| POST | `/auth/logout` | 退出登录 | 公开 |
| GET | `/auth/demo-profiles` | Demo 用户列表，以及默认凭据是否仍然有效 | 公开 |

**账户、银行卡与设置**

| 方法 | 路径 | 说明 | 鉴权 |
|---|---|---|---|
| GET | `/accounts` | 我的账户列表 | 需登录 |
| GET | `/accounts/products` | 可开通的账户类型 | 需登录 |
| GET | `/accounts/{id}` | 单个账户 | 需登录 |
| POST | `/accounts` | 开户或提交开户申请 | 需登录 |
| PATCH | `/accounts/{id}/nickname` | 修改账户昵称 | 需登录 |
| GET | `/cards` | 我的银行卡及锁卡状态 | 需登录 |
| PATCH | `/cards/{id}` | 锁卡或解锁 | 需登录 |
| GET / PUT | `/settings/preferences` | 自动提醒偏好 | 需登录 |
| POST | `/settings/password` | 修改密码（退出所有会话） | 需登录 |
| GET | `/settings/security` | 安全规则概览 | 需登录 |
| POST | `/settings/security/pin` | 修改 PIN（退出所有会话） | 需登录 |
| POST | `/settings/security/logout-all` | 退出所有会话 | 需登录 |

**付款与银行业务**

| 方法 | 路径 | 说明 | 鉴权 |
|---|---|---|---|
| POST | `/payment-verifications` | 为转账或个人付款申请付款验证码 | 需登录 |
| POST | `/transfers` | 本人账户间转账（需要验证码） | 需登录 |
| GET | `/transfers` | 最近的转账记录 | 需登录 |
| POST | `/payments/recipient` | 按用户名核验收款人 | 需登录 |
| POST | `/payments` | 向其他用户付款（需要 PIN 和验证码） | 需登录 |
| GET | `/payments` | 我发出和收到的付款 | 需登录 |
| GET | `/banking/catalog` | 消费分类和演示账单方 | 需登录 |
| POST | `/banking/verifications` | 为消费、还款或账单支付申请验证码 | 需登录 |
| POST | `/banking/operations` | 执行消费、还款或账单支付（需要 PIN 和验证码） | 需登录 |
| GET | `/banking/operations` | 业务操作回执 | 需登录 |
| GET | `/payees` | 常用收款人和账单方 | 需登录 |
| POST | `/payees` | 新增收款人或账单方 | 需登录 |
| PATCH | `/payees/{id}` | 编辑收款人 | 需登录 |
| DELETE | `/payees/{id}` | 删除收款人 | 需登录 |

**交易记录、预算与对账单**

| 方法 | 路径 | 说明 | 鉴权 |
|---|---|---|---|
| GET | `/transactions` | 我的交易记录，可选 `accountId` | 需登录 |
| GET | `/transactions/search` | 筛选、排序、分页查询交易 | 需登录 |
| GET | `/transactions/{id}` | 交易详情 | 需登录 |
| GET | `/budgets?month=YYYY-MM` | 预算及实际支出 | 需登录 |
| POST | `/budgets` | 新建预算 | 需登录 |
| PUT | `/budgets/{id}` | 修改预算 | 需登录 |
| DELETE | `/budgets/{id}` | 删除预算 | 需登录 |
| GET | `/statements.csv?from=&to=` | 下载 CSV 对账单 | 需登录 |

**提醒、通知与助手**

| 方法 | 路径 | 说明 | 鉴权 |
|---|---|---|---|
| GET | `/alerts` | 我的提醒规则 | 需登录 |
| POST | `/alerts` | 新建提醒规则 | 需登录 |
| PUT | `/alerts/{id}` | 修改提醒规则 | 需登录 |
| PATCH | `/alerts/{id}` | 启用或停用提醒 | 需登录 |
| DELETE | `/alerts/{id}` | 删除提醒规则 | 需登录 |
| GET | `/notifications` | 我的收件箱 | 需登录 |
| PATCH | `/notifications/{id}` | 标记已读 / 已处理 | 需登录 |
| PATCH | `/notifications/read-all` | 全部标记已读 | 需登录 |
| DELETE | `/notifications/{id}` | 删除通知 | 需登录 |
| POST | `/notifications/test` | 为某条提醒生成一条测试通知 | 需登录 |
| GET | `/assistant/status` | 助手模式及是否已配置 | 需登录 |
| POST | `/assistant/messages` | 向助手提问 | 需登录 |

## Demo 账号

> **仅为演示数据。** 以下用户、余额和凭据都是虚构的，只用于本地演示。

| 姓名 | 用户名 | 密码 | 银行卡 PIN |
|---|---|---|---|
| Cheng-Yang Lee | `chengyang.lee` | `HikyuDemo2026!` | `1037` |
| Gospelhope David | `gospelhope.david` | `HikyuDemo2026!` | `5842` |
| Mingyu Fan | `mingyu.fan` | `HikyuDemo2026!` | `9061` |

登录步骤：
1. 输入用户名和密码。
2. 选择短信或邮件验证，6 位验证码会直接显示在页面上。
3. 输入验证码和银行卡 PIN。

如果在"设置"里改过某个 demo 用户的密码或 PIN，登录页就不会再显示旧的默认值。内置 demo 用户都有信用卡账户；新注册的用户只有 Checking 和 Saving。

## 测试

### 后端

后端测试是连接真实 PostgreSQL 的集成测试。因为测试会创建用户、临时安装触发器，所以数据库名不是 `hikyu_bank_test` 时会拒绝运行。

```bash
docker compose -p hikyu-bank-batch2-test -f compose.test.yaml up -d --wait database
```

```bash
cd backend
HIKYU_TEST_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_bank_test \
HIKYU_TEST_DB_USER=hikyu \
HIKYU_TEST_DB_PASSWORD=hikyu_test_only \
./mvnw test
```

共 6 个测试类、93 个测试：

| 测试类 | 数量 | 覆盖内容 |
|---|---|---|
| `BankApiIntegrationTest` | 22 | 登录/MFA、会话过期、写请求头、用户数据隔离、提醒、收件箱、开户 |
| `BankingBatchIntegrationTest` | 20 | 消费、信用额度、锁卡、还款、Bill Pay、收款人、预算、CSV、并发、回滚 |
| `ExtensionIntegrationTest` | 19 | 转账、幂等、并发透支、搜索/分页、设置、修改密码/PIN |
| `PaymentIntegrationTest` | 13 | 个人付款、验证码绑定、锁定、重放、加锁顺序、回滚 |
| `PostgresConstraintTest` | 12 | 表约束、UUID 主键、哈希存储、精确小数 |
| `OpenAiAdapterTest` | 7 | 用本地 stub 测试 OpenAI 适配器：隐私、超时、错误处理、限流 |

打包后 JAR 的冒烟测试（先打包，使用同样的测试库变量）：

```bash
cd backend
HIKYU_TEST_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_bank_test \
HIKYU_TEST_DB_USER=hikyu \
HIKYU_TEST_DB_PASSWORD=hikyu_test_only \
./mvnw package
```

```bash
cd backend
HIKYU_TEST_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_bank_test \
HIKYU_TEST_DB_USER=hikyu \
HIKYU_TEST_DB_PASSWORD=hikyu_test_only \
python3 tests/packaged_smoke.py
```

### 前端

```bash
cd frontend
npm test
```

用 Node.js test runner 跑 18 个测试，覆盖 API 客户端、渲染与转义、表单校验、demo 提示和银行业务辅助函数。不需要 `npm install`。

另外还有几个使用模拟 HTTP 的检查：`npm run test:dom` 和 `npm run test:bill-pay` 需要 `jsdom`，`npm run test:browser` 需要 Playwright。

### 启动脚本

```bash
python3 scripts/tests/test_startup.py
```

用 stub 替代 Docker 和 Maven，共 14 个测试。

历次测试结果和手工测试清单见 [docs/TEST-RESULTS.md](docs/TEST-RESULTS.md)、[docs/MANUAL-TESTS.md](docs/MANUAL-TESTS.md)。

## 截图

<!-- 截图请放到 docs/screenshots/ -->

![Login](docs/screenshots/login.png)
![Verification](docs/screenshots/verify.png)
![Dashboard](docs/screenshots/dashboard.png)
![Pay & Transfer](docs/screenshots/pay-transfer.png)
![Transactions](docs/screenshots/transactions.png)
![Budgets](docs/screenshots/budgets.png)

## 团队与分工

| 成员 | 分工 |
|---|---|
| Cheng-Yang Lee | 前端 |
| Mingyu Fan | 后端（Spring Boot） |
| Gospelhope David | API 与文档 |

## 版本说明

仓库根目录下的代码就是上面介绍的 Spring Boot 应用（Maven 版本 `5.0.0`，即"V5 Batch 2"）。之后几次课程交付是另外用低代码/工作流平台做的独立项目，以 ZIP 形式归档在 `deliverables/` 下。

| 版本 | 位置 | 内容 |
|---|---|---|
| V4 | `docs/v4-reference/` | 基线版本：UUID 表结构、模拟 MFA 登录、账户、提醒、收件箱 |
| V5（Batch 1–2） | 仓库根目录 | 转账、个人付款、付款验证码、设置、注册、助手、消费、信用卡还款、Bill Pay、银行卡、预算、常用收款人、CSV 导出 |
| V6 | [deliverables/hikyu-v6](deliverables/hikyu-v6/README.md) | Saltcorn 低代码应用、Flowable 工作流、本地分类模型 |
| V7 | [deliverables/hikyu-v7](deliverables/hikyu-v7/README.md) | Saltcorn + Flowable + Zapier 集成（Zapier/Google 线上端到端验收未完成） |
| V8 | [deliverables/hikyu-v8](deliverables/hikyu-v8/README.md) | 在 V7 源码上用 prompt engineering 改进的客服界面 |
| V9 | [deliverables/hikyu-v9](deliverables/hikyu-v9/README.md) | 交易筛选（日期、类型、关键词） |
| **V10** | [deliverables/hikyu-v10](deliverables/hikyu-v10/README.md) | 见下文 |

**V10**（最新一次交付，只有 ZIP）：
- **界面重设计**（`Hikyu_Bank_V10_UI_Redesign.zip`）：新增 Payment Exception Review 用例，重新设计 Saltcorn 银行界面，并保留 V9 的交易筛选、分页和 CSV 导出。
- **Part 2**（`Hikyu_Bank_V10_Part2_Source.zip`）：HTTPS 入口、最小权限的数据库访问、两个 Saltcorn Web 副本、健康检查和 metrics 接口、PostgreSQL 账本索引，以及验证脚本。
- 安装和测试步骤见各 ZIP 内的 README。V10 没有改动本仓库中的 Spring Boot 代码。

## 关于

### Logo

Logo（`frontend/assets/hikyu-pixiu.png`）是一只**貔貅（Pixiu）**，只用作项目名称和标志，没有特殊含义。

### License

仓库中暂时没有 `LICENSE` 文件。
