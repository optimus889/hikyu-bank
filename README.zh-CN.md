[English](README.md) | 简体中文

# Hikyu Bank

一个基于 Spring Boot 和 PostgreSQL 的全栈网上银行模拟系统。功能包括账户、转账、点对点付款、账单支付、卡片管理、预算和账单导出。项目的重点是交易的正确性和分层的后端设计。

> Northeastern University **ITC6670** 课程的三人小组项目。系统里的资金、账户、短信和邮件验证码、收款机构都是模拟的。

---

## 目录

- [功能概览](#功能概览)
- [技术栈](#技术栈)
- [架构](#架构)
- [后端设计要点](#后端设计要点)
- [目录结构](#目录结构)
- [本地运行](#本地运行)
- [配置说明](#配置说明)
- [API 接口](#api-接口)
- [测试](#测试)
- [截图](#截图)
- [团队与分工](#团队与分工)
- [版本说明](#版本说明)

## 功能概览

| 模块 | 说明 |
|---|---|
| **登录与注册** | 先验证用户名和密码，再输入模拟的短信或邮件一次性验证码，**同时**输入 4 位卡片 PIN。新用户可以自助注册，系统会自动开通带模拟余额的 Checking 和 Saving 账户。 |
| **账户** | 支持 Checking、Saving 和 Credit 三类账户，可以开通新产品，也可以给账户设置昵称。 |
| **转账** | 在自己的 Checking 和 Saving 账户之间转账。每笔转账生成一张回执和两条关联的账本分录。 |
| **点对点付款** | 按用户名查到收款人后，向其他 Hikyu 用户付款。需要 PIN 和付款验证码。 |
| **付款验证码** | 付款验证码绑定到整个请求（账户、金额、备注、幂等键）的 SHA-256 哈希上，短时间内就会过期。登录用的验证码不能拿来授权付款。 |
| **卡片、账单与信用卡** | 借记卡和信用卡消费、锁卡与解锁、信用卡还款，以及向已保存的收款机构（电费、网费、水费、房租）支付账单。 |
| **收款人与预算** | 管理已保存的个人收款人和收款机构；按月、按类别设置预算，并显示已用和剩余金额。 |
| **交易查询与导出** | 服务端完成筛选（日期、金额、类型、账户、类别、关键词）、排序和分页；支持导出 CSV 对账单。 |
| **提醒与通知** | 余额过低和大额交易两类提醒，和付款在同一个数据库事务里触发，结果进入站内收件箱。 |
| **设置** | 通知偏好、修改密码、修改 PIN、"退出所有会话"。 |
| **智能助手** | 基于规则的消费助手，汇总余额和支出。它是只读的，不能转账，也不能执行 SQL。详见[智能助手](#智能助手)。 |

## 技术栈

| 层 | 技术 |
|---|---|
| 语言 / 运行时 | Java 17 |
| 框架 | Spring Boot 3.5（`spring-boot-starter-web`、`spring-boot-starter-jdbc`、`spring-boot-starter-validation`），`spring-security-crypto`（BCrypt） |
| 数据访问 | Spring `JdbcTemplate` 加手写的参数化 SQL，不使用 JPA / ORM |
| 数据库 | PostgreSQL 17，schema 用 Flyway 管理（共 8 个迁移脚本） |
| 前端 | HTML、CSS 和原生 JavaScript ES modules，由 Spring Boot 在同一个 origin 下提供 |
| 构建 | Maven Wrapper（`./mvnw`） |
| 测试 | JUnit 5、`@SpringBootTest`、MockMvc，连接真实的 PostgreSQL；前端用 Node.js `node:test` |
| 基础设施 | 本地用 Docker Compose 跑 PostgreSQL；云端数据库可以用 Supabase |

## 架构

后端采用 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 里描述的四层结构。每一层只调用它的下一层。真正起作用的金融规则都放在 Application 层和数据库层，UI 层不做任何权威判断。

```mermaid
flowchart TB
    subgraph UI["UI 层"]
        FE["静态 HTML / CSS / ES modules<br/>(frontend/)"]
        CTRL["REST controllers<br/>web.controller"]
        SEC["ApiSessionInterceptor<br/>ApiExceptionHandler"]
    end
    subgraph APP["Application 层"]
        SVC["Services<br/>TransferService · PaymentService · BankingService<br/>PaymentAuthorizationService · SecurityService · AuthService ..."]
        GW["AssistantGateway<br/>(RuleBasedAssistantGateway)"]
    end
    subgraph DAL["Data access 层"]
        REPO["Repositories<br/>JdbcTemplate + 参数化 SQL"]
    end
    subgraph DB["Database"]
        PG[("PostgreSQL · schema hikyu<br/>Flyway V1–V8")]
    end
    FE -- "JSON over HTTP<br/>session cookie" --> SEC --> CTRL
    CTRL --> SVC
    SVC --> GW
    SVC --> REPO
    REPO --> PG
```

### 数据模型

`hikyu` schema 里共有 18 张表。主键全部是 `UUID`，金额字段全部是 `NUMERIC`。下图只画了核心表。

```mermaid
erDiagram
    users ||--o{ accounts : owns
    users ||--o{ transfers : initiates
    users ||--o{ peer_payments : "sends / receives"
    users ||--o{ financial_operations : initiates
    users ||--o{ saved_payees : saves
    users ||--o{ budgets : sets
    users ||--o{ payment_verifications : requests
    accounts ||--o{ transactions : "ledger legs"
    accounts ||--o| card_controls : "card state"
    accounts ||--o{ alerts : watches
    transfers ||--|{ transactions : "2 legs"
    peer_payments ||--|{ transactions : "2 legs"
    financial_operations ||--|{ transactions : produces
    saved_payees ||--o{ financial_operations : "bill payee"
    alerts ||--o{ notifications : triggers

    users {
        uuid id PK
        varchar username UK
        varchar password_hash
        varchar pin_hash
        bigint auth_version
    }
    accounts {
        uuid id PK
        uuid user_id FK
        varchar type
        numeric balance
        numeric credit_limit
        varchar status
    }
    transactions {
        uuid id PK
        uuid account_id FK
        numeric amount
        varchar kind
        uuid transfer_id FK
        uuid peer_payment_id FK
        uuid operation_id FK
    }
    transfers {
        uuid id PK
        uuid user_id FK
        uuid source_account_id FK
        uuid target_account_id FK
        numeric amount
        uuid idempotency_key
    }
    peer_payments {
        uuid id PK
        uuid sender_id FK
        uuid recipient_id FK
        numeric amount
        uuid idempotency_key
    }
    financial_operations {
        uuid id PK
        uuid user_id FK
        varchar kind
        numeric amount
        uuid payee_id FK
        uuid idempotency_key
    }
```

其余几张表：`user_preferences`、`alert_events`、`peer_alert_events`、`financial_alert_events`、`notification_recipients`、`notification_account_links`。

## 后端设计要点

### 分层
- **Controller**（`web.controller`）只负责绑定和校验请求（`@Valid`、Bean Validation），并从 session 里取出当前用户 ID。这里不写任何业务规则。
- **Service**（`application.service`）负责业务流程：所有权检查、金额和 PIN 规则、幂等处理、提醒触发。
- **Repository**（`dataaccess`）负责所有 SQL 和行映射。核心实体通过 `dataaccess.repository` 下的接口访问，JDBC 实现放在 `dataaccess.postgresql`。Service 自己不拼 SQL。

### 事务与行锁
- 所有涉及资金变动的操作都是一个 `@Transactional` 单元，在里面写回执、写两条账本分录、更新余额、生成触发的通知。任何一步失败，整个操作都会回滚。有一个测试会故意让第二条分录写入失败，用来证明这一点。
- 并发冲突用 **`SELECT ... FOR UPDATE`** 串行化：
  1. 先锁用户行，这样即使有多个应用实例，幂等检查也是串行的。
  2. 再按 `ORDER BY id` 锁住两个账户行。加锁顺序固定，可以避免并发转账之间的死锁。
- **幂等**：每个请求都带一个 `idempotency_key`，同一个用户下唯一。用同一个 key 重放会返回原来的回执；key 相同但请求内容不同，会返回 `409 IDEMPOTENCY_CONFLICT`。
- **数据库层的完整性约束**是 Service 校验之外的第二道防线：
  - `(user_id, account_id)` 这类复合外键，保证不可能记录一笔指向别人账户的转账。
  - `CHECK` 约束保证余额不为负，操作类型合法。
  - 有一个专门的测试类直接在 PostgreSQL 上验证这些约束。
- CSV 对账单导出在只读的 `REPEATABLE READ` 事务里执行，每份文件都是一致的快照。

### 鉴权与会话安全
- **两步登录**：先验证密码，再要求输入模拟的一次性验证码**和** 4 位 PIN。登录失败和验证码尝试都有频率限制。
- **服务端会话**：`ApiSessionInterceptor` 保护所有 `/api/v1/**` 接口，只有 `/auth/**` 和 `/health` 不需要登录。
  - Cookie 设置了 `HttpOnly` 和 `SameSite=Strict`。
  - 验证通过后会更换 session ID（`changeSessionId`）。
  - 会话 30 分钟后过期。
- **用 `auth_version` 让旧会话失效**：登录时把用户当前的凭证版本号存进 session，之后每个受保护的请求都会和 `users.auth_version` 比对。修改密码、修改 PIN 或者"退出所有会话"都会让这个值加一，所有旧会话立刻失效。
- **加密存储**：密码和 PIN 用 BCrypt 哈希（`spring-security-crypto`）。付款验证码也只存哈希。
- **CSRF 防护**：所有写请求必须带 `X-Hikyu-Request: web` 请求头。系统没有配置宽松的 CORS，所以跨域页面不经过 preflight 就加不上这个头。

### 全局异常处理
`ApiExceptionHandler`（`@RestControllerAdvice`）把所有错误统一转换成 `{code, message}` 格式的 JSON，并返回对应的 HTTP 状态码：

| 来源 | 结果 |
|---|---|
| 业务异常 `BankException` | 按抛出时指定的 `400` / `401` / `404` / `409` / `429` |
| Bean Validation 校验失败 | `400`，附带可读的错误信息 |
| JSON 格式错误或包含未知字段 | `400`（配置里开启了拒绝未知字段） |
| `DataIntegrityViolationException` | `409` |
| 其他数据库错误 | 统一返回 `503`，不暴露 SQL 或堆栈信息 |

### 参数化 SQL
所有 SQL 都是手写的，通过 `JdbcTemplate` 和 `?` 占位符执行，从不把用户输入拼接进 SQL。每条业务查询都带上所有者条件（`WHERE user_id = ?`），所以资源不存在或者属于别人时，都返回 `404`。

### 智能助手
助手通过 `AssistantGateway` 接口调用。默认实现、也是唯一实际使用的实现是 `RuleBasedAssistantGateway`：一个本地规则引擎，只根据当前用户自己的账户和交易回答问题，不发任何网络请求。

代码里有一个 `OpenAiAssistantGateway` 适配器，但它只是一个按条件启用的接口实现（`HIKYU_AI_MODE=openai`），从来没有配置或部署过，**系统并不调用任何 AI 模型**。无论用哪种实现，助手都是只读的：不能写 SQL，不能转账，也不能调用任何银行操作。

## 目录结构

```text
hikyu-bank/
├── backend/
│   ├── pom.xml                       # Maven 构建；把 ../frontend 打包成静态资源
│   ├── mvnw                          # Maven Wrapper
│   └── src/
│       ├── main/hikyubank/           # Java 源码（非标准目录，在 pom.xml 里配置）
│       │   ├── web/                  # controller/、security/（ApiSessionInterceptor）、error/（ApiExceptionHandler）、session/
│       │   ├── application/          # service/、auth/、dto/、model/、exception/、integration/（AssistantGateway）
│       │   ├── dataaccess/           # repository/（接口）、postgresql/（JdbcTemplate 实现）
│       │   ├── config/               # Spring 配置、迁移保护
│       │   └── storage/              # Demo 数据初始化
│       ├── main/resources/
│       │   ├── application.yml
│       │   └── db/migration/         # Flyway V1__ … V8__
│       └── test/                     # JUnit 5 集成测试、约束测试、适配器测试
├── frontend/                         # HTML 页面、css/、js/（api/、auth/、components/、views/）、tests/
├── docs/                             # ARCHITECTURE.md、API.md、postman/、TEST-RESULTS.md、MANUAL-TESTS.md
├── scripts/                          # database.sh（启动脚本辅助）、test-databases.sql、tests/
├── compose.yaml                      # 本地 PostgreSQL（依赖一个已存在的命名卷）
├── compose.test.yaml                 # 全新、隔离的 PostgreSQL，用于演示和测试（端口 55432）
├── start.sh / start.cmd              # 启动脚本：./start.sh [local|cloud]
└── .env*.example                     # 配置模板（不含任何密钥）
```

## 本地运行

### 环境要求
- **JDK 17 及以上**（用 `java -version` 检查）。第一次运行时 Maven Wrapper 会自动下载 Maven。
- **Docker** 和 Docker Compose v2，用来跑本地 PostgreSQL。
- **Node.js 18 及以上**，只有跑前端测试时才需要。

### 快速开始：全新的演示数据库（刚 clone 下来推荐用这种方式）

```sh
git clone https://github.com/optimus889/hikyu-bank.git
cd hikyu-bank
chmod +x start.sh backend/mvnw

# 1. 在 127.0.0.1:55432 启动一个隔离的 PostgreSQL 17（使用新的数据卷）
docker compose -p hikyu-bank-test -f compose.test.yaml up -d --wait database

# 2. 启动应用；Flyway 会执行 V1–V8 迁移，并自动创建 Demo 账号
cd backend
HIKYU_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_extension_demo \
HIKYU_DB_USER=hikyu HIKYU_DB_PASSWORD=hikyu_test_only \
./mvnw spring-boot:run
```

日志里出现 `Started HikyuBankApplication` 以后，打开 **http://localhost:8080/login.html**。前端页面和 API 在同一个 origin 下，不需要单独启动前端服务。健康检查：`curl http://localhost:8080/api/v1/health`。

### 使用启动脚本

```sh
./start.sh local    # 通过 compose.yaml 启动 Docker PostgreSQL，然后执行 ./mvnw spring-boot:run
./start.sh cloud    # 读取 .env.supabase，连接 Supabase PostgreSQL（不需要 Docker）
```

`compose.yaml` 挂载的是一个已经存在的外部数据卷（`hikyu-bank-project_hikyu_postgres_data`），这个卷不存在时会启动失败。在一台新机器上，可以直接用上面的快速开始方式，也可以先创建这个卷：

```sh
docker volume create hikyu-bank-project_hikyu_postgres_data
```

云端模式：把 `.env.supabase.example` 复制成 `.env.supabase`，填上你自己的数据库连接信息。Windows 用户可以运行 `start.cmd local` 或 `start.cmd cloud`。

### Demo 账号

| 用户 | 用户名 | 密码 | PIN |
|---|---|---|---|
| Mingyu Fan | `mingyu.fan` | `HikyuDemo2026!` | `9061` |
| Cheng-Yang Lee | `chengyang.lee` | `HikyuDemo2026!` | `1037` |
| Gospelhope David | `gospelhope.david` | `HikyuDemo2026!` | `5842` |

输入密码以后，选择短信或邮件。因为发送是模拟的，6 位验证码会直接显示在页面上，然后输入验证码和 PIN 即可。也可以点 **Create a demo account** 注册一个新账号。

停止运行：先按 `Ctrl+C`，再执行 `docker compose -p hikyu-bank-test -f compose.test.yaml down`（加上 `-v` 会同时删除数据）。

## 配置说明

配置通过环境变量读取。启动脚本会从 `KEY=VALUE` 格式的配置文件里读取这些变量，这些文件都已经被 git 忽略。先从模板复制一份：

| 模板 | 复制为 | 用途 |
|---|---|---|
| [`.env.local.example`](.env.local.example) | `.env.local` | `./start.sh local` |
| [`.env.supabase.example`](.env.supabase.example) | `.env.supabase` | `./start.sh cloud` |
| [`.env.extensions.example`](.env.extensions.example) | `.env.extensions` | 助手和迁移相关的开关 |
| [`.env.example`](.env.example) | `.env` | 本地模式的备用配置 |

| 变量 | 用途 | 是否必填 | 默认值 / 示例 |
|---|---|---|---|
| `HIKYU_DB_URL` | PostgreSQL 的 JDBC URL | 云端模式或手动启动时 | `jdbc:postgresql://localhost:5432/hikyu_bank` |
| `HIKYU_DB_USER` | 数据库用户名 | 云端模式 | `hikyu` |
| `HIKYU_DB_PASSWORD` | 数据库密码 | 云端模式 | 默认值仅用于本地演示，请设置你自己的密码 |
| `HIKYU_DB_NAME`、`HIKYU_DB_PORT` | 本地 Docker 数据库的名称和端口（启动脚本会据此拼出 URL） | 否 | `hikyu_bank`、`5432` |
| `SUPABASE_DB_HOST` / `_PORT` / `_NAME` / `_USER` / `_PASSWORD` | 连接 Supabase 时可以代替 `HIKYU_DB_URL` | 否 | `YOUR_SESSION_POOLER_HOST` … |
| `PORT` | HTTP 端口 | 否 | `8080` |
| `SERVER_ADDRESS` | 监听地址 | 否 | `127.0.0.1` |
| `HIKYU_SEED_ENABLED` | 启动时是否创建三个 Demo 账号 | 否 | `true` |
| `HIKYU_DEMO_PASSWORD` | Demo 账号的密码 | 否 | `HikyuDemo2026!` |
| `HIKYU_EXTENSION_MIGRATION_APPROVED` | 是否允许把已有的旧版数据库升级到 V5 schema | 否 | `false` |
| `HIKYU_UUID_MIGRATION_APPROVED` | 是否允许对已有的云端数据库执行一次性的整数转 UUID 迁移 | 否 | `false` |
| `HIKYU_AI_MODE` | 助手的实现方式；`demo` 表示规则引擎 | 否 | `demo` |
| `HIKYU_AI_KEY`、`HIKYU_AI_MODEL`、`HIKYU_AI_URL` 等 | 留给未启用的 OpenAI 适配器，保持为空即可 | 否 | *（空）* |
| `HIKYU_TEST_DB_URL` / `_USER` / `_PASSWORD` | 测试数据库（库名必须是 `hikyu_bank_test`） | 运行 `./mvnw test` 时 | 见[测试](#测试) |

不要提交真实的 `.env*` 文件。`.gitignore` 已经排除了除 `*.example` 模板以外的所有 `.env*` 文件。

## API 接口

基础路径是 `/api/v1`。除 CSV 导出外，请求和响应都是 JSON，鉴权依靠 session cookie。所有写请求都要带 `X-Hikyu-Request: web` 请求头。错误统一返回 `{ "code": "...", "message": "..." }`。

| 方法 | 路径 | 说明 | 鉴权 |
|---|---|---|---|
| GET | `/health` | 健康检查和存储模式 | 否 |
| POST | `/auth/register` | 注册用户（密码 + PIN），自动开通 Demo 账户 | 否 |
| POST | `/auth/login` | 校验用户名和密码，返回 challenge | 否 |
| POST | `/auth/code` | 发送模拟的短信或邮件验证码 | 否 |
| POST | `/auth/verify` | 校验验证码和 PIN，建立会话 | 否 |
| GET | `/auth/session` | 当前会话的用户信息 | Session cookie |
| POST | `/auth/logout` | 结束当前会话 | 否 |
| GET | `/auth/demo-profiles` | 公开的 Demo 账号提示 | 否 |
| GET | `/accounts` · `/accounts/{id}` | 查询自己的账户列表或单个账户 | 是 |
| GET | `/accounts/products` | 可以开通的产品 | 是 |
| POST | `/accounts` | 开通新账户 | 是 |
| PATCH | `/accounts/{id}/nickname` | 修改账户昵称 | 是 |
| POST | `/payment-verifications` | 为转账或点对点付款生成绑定的付款验证码 | 是 |
| POST | `/transfers` | 本人账户间转账（需要付款验证码） | 是 |
| GET | `/transfers` | 最近的转账回执 | 是 |
| POST | `/payments/recipient` | 按用户名查找收款人 | 是 |
| POST | `/payments` | 点对点付款（PIN + 付款验证码） | 是 |
| GET | `/payments` | 发出和收到的点对点付款 | 是 |
| GET | `/banking/catalog` | 消费类别和收款机构 | 是 |
| POST | `/banking/verifications` | 为消费、还款或账单支付生成验证码 | 是 |
| POST | `/banking/operations` | 执行消费、信用卡还款或账单支付 | 是 |
| GET | `/banking/operations` | 最近的操作回执 | 是 |
| GET · POST | `/payees` | 查询或新增已保存的收款人 | 是 |
| PATCH · DELETE | `/payees/{id}` | 修改或软删除收款人 | 是 |
| GET | `/cards` | 卡片状态 | 是 |
| PATCH | `/cards/{id}` | 锁卡或解锁 | 是 |
| GET · POST | `/budgets` | 按月查询或创建预算 | 是 |
| PUT · DELETE | `/budgets/{id}` | 修改或删除预算 | 是 |
| GET | `/statements.csv` | 导出 CSV 对账单 | 是 |
| GET | `/transactions` | 交易列表（可选 `accountId`） | 是 |
| GET | `/transactions/search` | 带筛选、排序和分页的交易查询 | 是 |
| GET | `/transactions/{id}` | 交易详情 | 是 |
| GET · POST | `/alerts` | 查询或创建提醒规则 | 是 |
| PATCH · PUT · DELETE | `/alerts/{id}` | 启用/停用、修改或删除提醒规则 | 是 |
| GET | `/notifications` | 收件箱 | 是 |
| PATCH | `/notifications/{id}` · `/notifications/read-all` | 标记为已读 | 是 |
| DELETE | `/notifications/{id}` | 删除通知 | 是 |
| POST | `/notifications/test` | 生成一条测试通知 | 是 |
| GET · PUT | `/settings/preferences` | 通知偏好 | 是 |
| POST | `/settings/password` | 修改密码（旧会话全部失效） | 是 |
| GET | `/settings/security` | PIN 和会话规则 | 是 |
| POST | `/settings/security/pin` | 修改 PIN（旧会话全部失效） | 是 |
| POST | `/settings/security/logout-all` | 退出所有会话 | 是 |
| GET | `/assistant/status` | 助手当前模式 | 是 |
| POST | `/assistant/messages` | 向规则引擎助手提问 | 是 |

详细的请求和响应格式见 [docs/API.md](docs/API.md)。Postman collection 和 environment 在 [docs/postman/](docs/postman/) 目录下。

## 测试

后端测试连接的是**真实的 PostgreSQL**，不是内存数据库。为了防止误伤应用数据，只有库名是 `hikyu_bank_test` 时测试才会运行。

```sh
# 测试数据库（在 55432 端口上创建 hikyu_bank_test）
docker compose -p hikyu-bank-test -f compose.test.yaml up -d --wait database

# 后端：93 个测试
cd backend
HIKYU_TEST_DB_URL=jdbc:postgresql://127.0.0.1:55432/hikyu_bank_test \
HIKYU_TEST_DB_USER=hikyu HIKYU_TEST_DB_PASSWORD=hikyu_test_only \
./mvnw test

# 前端：18 个测试
cd ../frontend
npm test

# 启动脚本测试：14 个
cd ..
python3 scripts/tests/test_startup.py
```

| 测试集 | 数量 | 覆盖范围 |
|---|---|---|
| API 集成测试（`BankApiIntegrationTest`、`ExtensionIntegrationTest`、`PaymentIntegrationTest`、`BankingBatchIntegrationTest`） | 74 | 用 `@SpringBootTest` + MockMvc 通过 HTTP 做端到端测试：登录流程、会话失效、用户数据隔离、转账、点对点付款、付款验证码、幂等重放和冲突、并发转账和超额竞争、强制失败回滚、锁卡、信用额度、账单支付、预算、CSV 导出 |
| PostgreSQL 约束测试（`PostgresConstraintTest`） | 12 | schema 层面的保证：外键、`CHECK`、唯一约束、余额不为负 |
| AI 适配器测试（`OpenAiAdapterTest`） | 7 | 针对未启用的适配器，用 mock 的 HTTP client 测试配置校验和错误映射 |
| 前端（`node:test`） | 18 | API client、表单校验、页面渲染、银行视图逻辑 |

详细结果见 [docs/TEST-RESULTS.md](docs/TEST-RESULTS.md)，人工验收步骤见 [docs/MANUAL-TESTS.md](docs/MANUAL-TESTS.md)。

## 截图

| 登录 | 首页概览 |
|---|---|
| ![登录页](docs/screenshots/sign-in.png) | ![首页概览](docs/screenshots/overview.png) |

| 付款与转账 | 交易记录 |
|---|---|
| ![付款与转账](docs/screenshots/pay-transfer.png) | ![交易记录](docs/screenshots/transactions.png) |

## 团队与分工

| 成员 | 分工 |
|---|---|
| **Cheng-Yang Lee** | 前端 |
| **Mingyu Fan** | 后端 |
| **Gospelhope David** | API 与文档 |

## 版本说明

**V5 是核心系统的最终版本**，也就是当前分支上的代码。V6–V10 是把系统部署到低代码平台（Saltcorn、Flowable、Zapier 等）的课程交付物，保存在 [`course-deliverables`](https://github.com/optimus889/hikyu-bank/tree/course-deliverables) 分支和 [`course-archive-v10`](https://github.com/optimus889/hikyu-bank/tree/course-archive-v10) tag 里。
