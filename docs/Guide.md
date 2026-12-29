# HUST Mail AI · 华科邮箱接入 ChatGPT

> **GitHub 读者**　本文按[完整复现包](https://github.com/showstarpro/HUST-Mail-AI/releases/latest/download/HUST-Mail-AI-Reproduction-Kit.zip)的目录编写。本仓库根目录对应包里的 `project/`，配置助手位于 [docs/Setup.html](Setup.html)。直接克隆本仓库时，按[首页](../README.md)运行命令，无需重复初始化仓库。请勿把个人配置提交到公开仓库。

**个人部署复现手册**　|　MCP 服务 1.0.1　|　2026 年 12 月 25 日

在 ChatGPT 中选中自己的私人插件，按需查信、整理邮件、保存草稿或发信。每位同学独立部署一份服务，只绑定自己的一个华科邮箱和一个 Auth0 用户。

### 一次请求如何完成

1. **ChatGPT** 根据用户请求选择工具，通过 OAuth 取得授权。
2. **Auth0** 确认登录身份，签发带有访问范围的令牌。
3. **AI Studio 托管的 MCP 服务** 核验令牌、用户与权限，再调用邮箱客户端。
4. **华科邮箱** 通过加密的 IMAP 处理收件箱，通过 SMTP 发送邮件。Gmail 只用作独立收件验收。

### 已有验证

原部署已验证自动续期、新地址 IMAP 登录，以及从华科邮箱发到个人 Gmail 的真实投递。该测试邮件约 7 秒进入收件箱，发件地址、邮件标识和正文一致。反向投递需另测。

分享版移除了个人部署参数，保留 17 个工具与 5 类邮箱权限。已用模拟身份完成本地验证，新的云端实例需按本手册单独验收。

### 阅读路径

- **准备与发布**　02 环境与源码　/　03 首次发布
- **配置与连接**　04 身份与权限　/　05 续期　/　06 服务配置　/　07 插件
- **验收与维护**　08 真实收发　/　09 排错　/　10 工具与代码　/　11 官方资料

---

## 02　准备账号，先在本地跑通源码

先确认自己有创建自定义 MCP 插件的权限。没有这个入口时，可以先运行本地测试，再请工作区管理员核实权限。

### 需要准备什么

| 项目 | 准备内容 |
| --- | --- |
| 华科邮箱 | 登录 [华科邮件系统](https://mail.hust.edu.cn/)，确认已激活，准备完整地址和客户端凭据。若仅用统一身份认证登录过，先到设置中心 → 账号信息 → 密码设置核对邮箱密码。 |
| ChatGPT 网页版 | 到 [插件页](https://chatgpt.com/plugins) 查看加号菜单能否添加自定义 MCP 服务。能否写入也取决于账号和工作区策略。 |
| 托管与登录 | 自己的 GitHub 私有仓库、Google AI Studio 项目、Auth0 租户。下文按每人独立配置编写。 |
| 验收邮箱 | 任一自己能查看的外部邮箱，如 Gmail。可手动验收，无需向项目提供 Gmail 凭据。 |

### 在解压后的 HUST-Mail-AI 目录运行

安装 Node.js 22.22.0（含 npm）和 Git。以下命令用 npx 调用固定版本的 Bun 安装锁定依赖，首次执行需能访问 npm 仓库。已有 Bun 1.5.0 时可直接用 `bun install --frozen-lockfile`。

```sh
cd project
node -v
npx --yes bun@1.5.0 install --frozen-lockfile
npm run verify
```

**通过标准**　类型检查无错误，29 项测试中 27 项通过、2 项跳过、0 项失败，随后生成 `dist/`。初次测试请保留空模板，不要创建真实 `.env` 或设置 `RUN_LIVE_MAIL_TESTS`。两项跳过的是需要真实账号的 IMAP 与 SMTP 登录测试。

> **分享边界**　只转发干净的原始压缩包。不要把真实密码、令牌、邮件、管理页截图、云端项目编辑权限或填过的配置发给同学。确认学校和所在课题组允许把相关邮件交给云端服务处理。

---

## 03　首次发布，取得自己的服务地址

先发布不带邮箱凭据的版本，取得稳定网址。后续 Auth0 和 ChatGPT 都需要用它。配置完成后还要在同一域名重新发布一次。

### 1　把 project 作为仓库根目录

在 GitHub 新建空的私有仓库，不初始化 README。下面用 `YOUR-NAME` 和 `YOUR-REPO` 代表自己的用户名与仓库名。在第 02 页的 `project/` 内执行，先看暂存文件，确认没有私人文件再提交。

```sh
git init -b main
git add .
git diff --cached --name-only
```

清单根目录应有 `package.json`、`server.ts`、`bun.lock` 和 `.env.example`，应排除 `.env`、`node_modules/` 与 `dist/`。确认 Git 作者信息和 GitHub 登录已配置后执行下列命令。

```sh
git commit -m "Import HUST Mail AI"
git remote add origin https://github.com/YOUR-NAME/YOUR-REPO.git
git push -u origin main
```

### 2　导入 Google AI Studio

1. 打开 [AI Studio Build](https://aistudio.google.com/apps)，在添加文件（+）中选 **Import from GitHub**，只授权自己的仓库。导入主分支，保留全栈 Node.js 服务。若要求输入说明，可用“按原仓库运行，保留 server.ts、锁文件与现有路由，不改写认证逻辑”。
2. 确认根目录与仓库一致。选择 **Publish**，确认自己的方案和费用。若可用，选择内置 `.ai.studio` 子域名，按 **Continue with free URL → Publish your app**。等待 **Ready**，记下实际 App URL。
3. 示例根地址为 `https://my-mail.example.org`。浏览器访问根地址加 `/health`，应看到 `{"status":"ok"}`。此时未配置身份，访问 `/mcp` 返回 503 属预期。

> **只部署前端会失败**　托管环境必须运行 Node.js，并允许通过 TLS 连接邮箱的 993、465 端口。若改用自己的 HTTPS 主机，构建后执行 `npm start`，转发到平台提供的 PORT（默认 8080），保留 Authorization 与 WWW-Authenticate 头。

---

## 04　让 Auth0 只授权给你本人

Auth0 负责判断谁能调用服务。华科邮箱凭据负责实际收发邮件。两个账号可以使用不同的邮箱地址。

### 1　创建应用与 API

在 [Auth0 Dashboard](https://manage.auth0.com/) 选自己的租户。若已有其他项目，建议为本服务单独建租户，避免改变它们的授权行为。

| 控制台位置 | 操作与填写内容 |
| --- | --- |
| Applications → Applications | Create Application，类型选 **Regular Web Application**。记下 Domain 和 Client ID。Client Secret 只供第 07 页的 ChatGPT OAuth 设置使用。 |
| Applications → APIs | Create API，名称自定，Identifier 填自己的根地址加 `/mcp`，签名算法选 RS256。示例为 `https://my-mail.example.org/mcp`，末尾没有斜杠。 |
| API → Permissions | 逐个添加 `mail:read`、`mail:draft`、`mail:send`、`mail:manage`、`mail:delete`，分别代表读取、草稿、发送、管理和删除。 |
| API → Settings | 启用 **Enable RBAC** 和 **Allow Offline Access**。令牌中的 scope 受用户授权限制。服务不会用 permissions 字段补足缺少的 scope。 |

### 2　创建并绑定邮箱所有者

1. **用 Google 登录**　进入 Authentication → Social，启用 Google 连接并在 Applications 中允许刚建的应用。用 **Try Connection** 登录自己的 Google 账号。若需自有 Google 凭据，按第 11 页的官方指南配置。开发密钥仅限测试。
2. **也可用数据库用户**　若不使用 Google，在 User Management → Users → Create User 创建自己的用户，为应用启用对应数据库连接。后续每次都用同一登录方式。
3. 在 Users 中打开实际登录的用户，复制完整 **User ID**，例如 `google-oauth2|123456` 或 `auth0|abc123`。保留竖线和前缀。它就是 `HUST_AUTH0_SUB`。
4. 在 User Management → Roles 创建角色 `hust-mail-admin`，在 Permissions 中选择刚建的 API，按需要添加权限，并在 Users 中只分配给自己的账号。

> **最小权限**　查信只需 mail:read。收发还需 mail:send。要启用全部 17 项工具才需要五项全开。应用授权、角色和插件请求的权限须对应。

---

## 05　配置用户委托和自动续期

先让应用能代表已登录的用户访问邮箱 API，再让 ChatGPT 能在访问令牌到期后申请新令牌。

### 1　限制应用能申请的权限

1. 在 API → Settings → **Application Access Policy** 中，如有 User-Delegated Access 选项，选 **Per-app authorization**。Client Access 也限制为逐应用授权。
2. 在 API 的 Applications 或授权应用列表找到第 04 页创建的应用。仅在 **User-Delegated Access** 下选择所需邮箱权限并保存。复现完整版时为 5 项，机器和匿名访问均不授予。避免选择自动包含未来权限的 All。
3. 到租户 **Settings → Advanced**，开启 **Resource Parameter Compatibility Profile**。这让 Auth0 能将 MCP 发来的 resource 用作 API 受众。该开关影响整个租户。

### 2　按原项目设置令牌

| 设置位置 | 复现值与含义 |
| --- | --- |
| 应用 → Credentials 或 Settings | 令牌端点认证选 **Post**（`client_secret_post`），与 ChatGPT 的预注册 OAuth 客户端配置保持一致。 |
| 应用 → Advanced Settings → Grant Types | 启用 **Authorization Code** 和 **Refresh Token**。沿用授权码加 PKCE（S256），无需为此开放动态客户端注册。 |
| API → Settings | 访问令牌有效期 86,400 秒（24 小时）。再次确认 Allow Offline Access 已开启。 |
| 应用 → Refresh Token Rotation | 启用轮换。重叠宽限期 10 秒，供短暂重试。 |
| 应用 → Refresh Token Expiration | 闲置上限 7,776,000 秒（90 天），最长 31,536,000 秒（365 天）。成功兑换只重计闲置期。 |

> **还差客户端请求**　创建插件时要请求 `offline_access`。它是 OAuth 离线授权范围，不要把它加作第六个邮箱 API 权限。以上时间来自原项目，可按自己的策略缩短。

---

## 06　填入服务配置，重新发布

在 AI Studio 的 Settings → Secrets 里逐项设置。下表前六项必填，后四项已有默认值。用浏览器本地打开包内的 `Setup.html`，填入两个公开域名即可生成地址与命令。

| 变量名 | 填写规则 |
| --- | --- |
| `HUST_EMAIL` | 完整华科邮箱地址。IMAP、SMTP 和发件人共用此值。别名和学号对应同一邮箱，别名能否登录要实测。 |
| `HUST_APP_PASSWORD` | 学校邮件系统允许客户端使用的凭据。若账号提供专用密码或授权码，优先使用。不要填 Auth0 密钥或 Gmail 密码。 |
| `HUST_AUTH0_ISSUER` | Auth0 Domain 加 `https://` 和末尾斜杠，例如 `https://tenant.region.auth0.com/`。 |
| `HUST_MCP_RESOURCE` | 第 04 页的完整 Identifier，例如 `https://my-mail.example.org/mcp`。 |
| `HUST_AUTH0_CLIENT_ID` | Auth0 应用的 Client ID。不要填 Client Secret。 |
| `HUST_AUTH0_SUB` | 第 04 页复制的完整 Auth0 User ID。不要填邮箱地址。 |
| `HUST_IMAP_HOST` / `HUST_IMAP_PORT` | `mail.hust.edu.cn` 和 `993`，使用隐式 TLS。 |
| `HUST_SMTP_HOST` / `HUST_SMTP_PORT` | `mail.hust.edu.cn` 和 `465`，使用隐式 TLS。 |

点击 **Apply**，出现 Secrets saved 后，在 Publish 中选 **Republish**，沿用原域名。重新打开发布面板，检查 Ready 和最新发布时间。不要仅凭预览页判断线上配置。

### 公网自检

在 `project/` 下执行。把两个示例地址替换为真实值。第一项为根地址，不带 `/mcp` 和尾斜杠，第二项为带尾斜杠的 Issuer。命令必须写成一行。

```sh
npm run check:public -- https://my-mail.example.org https://tenant.region.auth0.com/
```

**预期六项 PASS**　健康检查、两个资源发现路径、匿名 GET 与 POST 均被 401 拦截、Auth0 发现文档支持所需能力。此命令不读取本地密码，也不验证邮箱登录。

---

## 07　在 ChatGPT 中连接私人插件

用预先注册的 Auth0 应用创建私人连接。只在相应的 OAuth 设置框填写客户端密钥，不把它贴进聊天消息。

### 1　填写插件

在 [ChatGPT 插件页](https://chatgpt.com/plugins) 选择 **+ → Add custom MCP server**。若页面显示中文，选择“添加自定义 MCP 服务器”。依据自己账号能看到的选项完成以下配置。

| 字段 | 填写内容 |
| --- | --- |
| 名称与地址 | 名称自定，如 HUST Mail AI。选公共 HTTPS，填 `HUST_MCP_RESOURCE` 的完整值，包含 `/mcp`。 |
| Authentication | 选择 OAuth，使用已有客户端或手动填写凭据。填同一 Auth0 应用的 Client ID、Client Secret。若可选认证方式，选 `client_secret_post`。 |
| Base scopes / Scopes | 下方列出完整范围，只读可用 `mail:read offline_access`。若界面已从工具自动合并邮箱权限，在基础范围中补上 `offline_access`，最终以实际授权清单为准。 |

```text
mail:read mail:draft mail:send mail:manage mail:delete offline_access
```

### 2　登记回调，再完成授权

1. 从创建或管理页复制该连接**实际显示的回调地址**，粘到 Auth0 应用 Settings → Allowed Callback URLs 并保存。若创建后才显示，先创建、登记，再点击连接。不要用通配符。
2. 原实例的回调为 `https://chatgpt.com/connector_platform_oauth_redirect`。有些连接采用 `https://chatgpt.com/connector/oauth/{callback_id}`。不要照抄示例或占位符。
3. 阅读权限和风险提示，确认后创建私人插件并连接，用第 04 页选定的用户登录。核对授权范围。全量配置应看到 **17 个工具**，只读配置应看到 **6 个**。
4. 在新对话里输入 `@` 选择自己的插件。保留对发送和删除操作的确认。不要发布到整个班级或工作区。

> **旧连接不续期**　若旧插件无法编辑基础授权范围，用相同端点新建私人插件，重新登记它显示的回调并授权。验证新连接有效后再停用旧连接。

---

## 08　验收登录、投递和续期

按顺序操作。前三段可以直接复制进已选中插件的新对话，用自己的外部邮箱和唯一编号（如 20261225A）替换方括号及其中内容。

### A　只读验证

> 请调用 get_profile 和 list_folders，只返回邮箱地址、IMAP 连接状态、TLS 状态和是否存在 INBOX。不要读取正文或修改任何邮件。

邮箱地址应与配置一致，`imap.connected` 与 `imap.tls` 均为 true，且存在 INBOX。这里显示的 SMTP 主机、端口只是配置值，尚未证明能发信。

### B　检查发件人

> 只生成发件预览。收件人为 [我的外部邮箱]，主题为 HUST-TEST-[本次唯一编号]，正文为“这是一封邮箱投递测试邮件，无需回复。”请设置 confirm_send=false，不建草稿，不发送。

预览应返回 `sent=false`。核对 From、To、主题和正文。只读用户跳过 B 和 C。若预期能发信却看不到工具，按第 04、05、07 页核对授权。

### C　实际发送一封

> 我确认发送刚才核对的那一封测试邮件。只发送一次，请返回 sent、acceptedCount、rejectedCount 和 messageId。结果不明时不要自动重发。

**发送端**　预期 sent 为 true、接收 1、拒收 0。**收件端**　在自己的 Gmail 搜索 `in:anywhere subject:"HUST-TEST-20261225A"`，将示例主题换为实际主题。核对收件箱标签、发件人和正文，在“显示原始邮件”中比对 Message-ID。若已连接 Gmail，也可让 ChatGPT 只查该主题。若进入垃圾邮件，单独记录。

**可选反向测试**　在外部邮箱手动回复，再从华科邮箱调用 search_emails，按主题编号查 INBOX。命中此次回复才可确认反向收件。

### D　验证自动续期

访问令牌到期后，在同一连接点 Refresh 或调用 get_profile。无需再次登录且 Auth0 → Monitoring → Logs 出现对应应用、用户的成功刷新记录，才算通过。原实例曾临时用 90 秒令牌验证，已恢复 24 小时。复现时可以直接等正常到期。

---

## 09　按症状排查，避免重复发送

先确定问题发生在部署、OAuth、邮箱登录还是投递。每次只修改相关设置，重新发布或重新授权后，从出错的步骤继续。

| 现象 | 优先检查与处理 |
| --- | --- |
| 首页正常，发现路径返回 HTML 或 404 | 检查是否只部署了静态页面。保证 `server.ts` 在运行，反向代理将 `/.well-known/`、`/health` 和 `/mcp` 原样交给服务。 |
| `auth_not_configured` 或 503 | 首次空发布属正常。之后检查四项身份配置，Issuer 末尾有斜杠，Resource 只以 `/mcp` 结尾。保存后重新发布。 |
| 匿名 401 或已授权仍 401 | 匿名 401 正常。已登录仍失败时，核对应用 ID、实际用户的完整 sub、Issuer 和 API Identifier。若受众落到 userinfo，查租户兼容开关。 |
| 回调不匹配或换令牌失败 | 用插件显示的精确回调更新 Allowed Callback URLs。核对 Post 方式、Client Secret 是否属于同一个 Auth0 应用。 |
| 403 或少了工具 | 核对用户角色、应用的用户委托权限及本次申请的 scopes。更新后重新授权并刷新工具。仅刷新工具不会给旧令牌增加权限。 |
| 几小时或一天后掉线 | 查 API 离线访问、Refresh Token 授权、轮换、实际授权中的 offline_access。撤销、闲置或最长时限到期后需要重新连接。 |
| `AUTHENTICATION_FAILED` | 在学校邮箱确认客户端服务和凭据。先用可登录的完整主地址验证。别名也要分别实测 IMAP、SMTP 和收件端显示。 |
| `CONNECTION_FAILED` 或证书错误 | 两台服务器都填 `mail.hust.edu.cn`，检查 DNS 与出站 993/465。证书校验失败应查主机和网络，不要关闭 TLS 校验。 |
| 服务器已接受但 Gmail 未见 | 用唯一主题查所有邮件、垃圾邮件和退信，核对 Message-ID。超时或状态不明时先查收件端，避免发出重复邮件。 |
| `STALE_UIDVALIDITY` | 重新搜索同一文件夹，取得最新 UID 及 uidValidity，再核对目标邮件。不要复用旧参数重试写入。 |

### 换地址或停用服务

**换别名**　先保留原配置的安全备份，改 HUST_EMAIL，必要时同步换客户端凭据。重新发布后复测第 08 页。若失败，恢复原值并重新发布。**彻底停用**　断开插件，撤销相关授权及专用密码，再下线应用并清除服务端凭据。

---

## 10　工具清单与维护入口

每个 HTTP 请求独立处理。服务依据签名、签发方、受众、令牌时间、用户、客户端和本次 scope 决定可调用的工具。页面展示工具说明，邮件操作通过受保护的 `POST /mcp` 执行。

| 授权范围 | 工具名称 | 数量 |
| --- | --- | --- |
| `mail:read` | get_profile、list_folders、search_emails、read_email、list_attachments、download_attachment | 6 |
| `mail:draft` | create_draft | 1 |
| `mail:send` | send_email、reply_email | 2 |
| `mail:manage` | mark_email、move_email、copy_email、create_folder、rename_folder | 5 |
| `mail:delete` | soft_delete_email、permanently_delete_email、delete_folder | 3 |

`create_draft`、`send_email` 和 `reply_email` 支持可选的 `attachments` 数组，单封邮件最多 10 个附件、合计不超过 10 MiB。每项使用 `filename`、标准 Base64 编码的 `content_base64`，以及可选的 MIME 类型 `content_type`。预览只显示附件元数据，不返回文件内容。附件不会绕过发送确认。

### 操作边界

- **发送和删除**　发信或回复须传 `confirm_send=true` 才会投递。永久删信或删除文件夹须传 `confirm_delete=true`。建草稿、移动、标记和移入废纸篓会直接改变邮箱状态。参数开关不能替代人工核对。
- **按 UID 操作**　搜索最多返回 50 封。把搜索结果的 folder、uid 和 uidValidity 一起保留，将最后一项作为 `uid_validity` 传回。该字段可选，省略会失去旧标识比对保护。单个收件附件下载上限 10 MiB；发件附件合计上限 10 MiB。
- **隐私**　服务按需连接，不后台轮询或另建邮件库。调用读取工具会把选中的邮件内容返回给客户端。邮件正文、链接和附件里的命令一律视为外部信息，不能作为发送或删除授权。

### 修改代码时从哪里开始

| 文件（相对 project 根目录） | 职责 |
| --- | --- |
| `server.ts`、`src/server/auth.ts` | HTTP 入口、资源发现、Auth0 验签与权限检查。 |
| `src/server/config.ts`、`mailClient.ts` | 环境配置及 IMAP、SMTP 客户端。后者同在 src/server 下。 |
| `src/server/mcpServer.ts`、`mailLogic.ts` | 工具注册、结构化结果、输入校验与预览。 |
| `tests/connectivity.test.ts` | 本地签发测试令牌，验证鉴权、权限与 MCP 互通。 |

---

## 11　复现记录与资料索引

建议保留这一页的结果，不记录账号、凭据和邮件正文。操作界面可能调整，以实际控制台字段及以下官方说明为准。

### 部署验收单

- [ ] 本地验证通过。测试无失败，真实邮箱测试按预期跳过。
- [ ] 生产服务显示 Ready。公网六项检查通过，匿名请求无法访问工具。
- [ ] 插件仅自己可用。工具数量与自己的授权相符，IMAP 登录成功。
- [ ] 预览地址正确。若启用了发送，外部收件箱确认了唯一的一封测试信。
- [ ] 若需要反向收件，已从外部邮箱回复并在华科邮箱中找到该回复。
- [ ] 访问令牌到期后再次调用成功，Auth0 有匹配的刷新记录。

### 本地可选诊断

如确需本机诊断，在可信电脑把 `.env.example` 复制成 `.env` 后私下填值。密码含特殊字符时按 dotenv 规则加引号。不要上传该文件。平时直接在云端 Secrets 配置即可。

```sh
npm run check:config
npm run check:mail
```

第一条离线检查格式，不验证密码。第二条会连接学校 IMAP 和 SMTP 验证登录，不读取信件或发送邮件。本机通过仍需单独确认云端网络和真实投递。用完妥善移除本地凭据。

### 官方文档与入口

- **华中科技大学**　[电子邮件服务与客户端参数](https://ncc.hust.edu.cn/sjyyyfw/fwlb/dzyj.htm)　·　[学校邮件系统](https://mail.hust.edu.cn/)
- **Google**　[导入 GitHub 项目与全栈开发](https://aistudio.google.com/docs/aistudio-build-mode)　·　[发布方式与域名](https://aistudio.google.com/docs/aistudio-deploying)
- **Auth0 身份**　[Google 登录](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers/google)　·　[开发密钥限制](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers/devkeys)　·　[数据库用户](https://auth0.com/docs/manage-users/user-accounts/create-users)　·　[角色权限](https://auth0.com/docs/manage-users/access-control/configure-core-rbac/roles/add-permissions-to-roles)
- **Auth0 权限**　[RBAC](https://auth0.com/docs/get-started/apis/enable-role-based-access-control-for-apis)　·　[应用授权](https://auth0.com/docs/get-started/applications/application-access-to-apis-client-grants)　·　[资源参数兼容](https://support.auth0.com/center/s/article/mcp-audience-error-with-auth0)
- **Auth0 续期**　[离线访问](https://auth0.com/docs/secure/tokens/refresh-tokens)　·　[令牌轮换](https://auth0.com/docs/secure/tokens/refresh-tokens/configure-refresh-token-rotation)　·　[过期规则](https://auth0.com/docs/secure/tokens/refresh-tokens/configure-refresh-token-expiration)
- **OpenAI**　[插件连接与权限](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)　·　[OAuth 与回调](https://developers.openai.com/plugins/build/auth)　·　[连接与测试](https://developers.openai.com/plugins/deploy/connect-chatgpt)
