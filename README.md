# HUST Mail AI

通过 ChatGPT 私人插件查询华中科技大学邮箱、处理附件、保存草稿和收发邮件。服务采用 MCP Streamable HTTP，使用 Auth0 完成登录与授权，通过 IMAP 和 SMTP 连接学校邮箱。

**[下载完整复现包](https://github.com/showstarpro/HUST-Mail-AI/releases/latest/download/HUST-Mail-AI-Reproduction-Kit.zip)** · [在线阅读中文手册](docs/Guide.md) · [查看 PDF](docs/Guide.pdf) · [下载离线配置助手](https://github.com/showstarpro/HUST-Mail-AI/releases/latest/download/Setup.html)

> 每位使用者独立部署一个实例，只绑定自己的一个华科邮箱和一个 Auth0 用户。此仓库不提供共享邮箱服务。本项目为个人项目，与学校官方服务无隶属关系。

## 选择使用方式

- **按手册从零搭建**。下载完整复现包，解压后先看 `README.md`。第 02 至 07 页介绍部署和授权，第 08 页验证收发与自动续期，第 09 页排查常见问题。
- **直接使用仓库**。本仓库根目录对应复现包的 `project/`。已克隆仓库时跳过手册中的 `cd project` 与 `git init`，从仓库根目录运行下面的命令。导入 AI Studio 时可直接选择此仓库或自己的独立副本。
- **生成配置**。将 [Setup.html](docs/Setup.html) 下载到本机并用浏览器打开。它仅根据两个公开域名生成资源地址、签发地址、授权范围和自检命令，默认选中只读权限。

## 本地运行

使用 Node.js 22.22.0、npm 和 Bun 1.5.0。首次安装需要能够访问 npm 仓库。

```sh
git clone https://github.com/showstarpro/HUST-Mail-AI.git
cd HUST-Mail-AI
npx --yes bun@1.5.0 install --frozen-lockfile
npm run verify
npm start
```

`npm run verify` 会做类型检查、运行测试并构建前端。干净环境预期 27 项通过，2 项真实邮箱登录测试跳过。启动后访问 [本地健康检查](http://127.0.0.1:8080/health) 应返回 `{"status":"ok"}`。未配置 Auth0 前，`/mcp` 返回 503 属于预期。

服务默认监听 `0.0.0.0:8080`，端口可用 `PORT` 覆盖。请在可信网络或隔离环境运行。生产部署先安装完整依赖并构建，再以 `NODE_ENV=production` 启动。不要直接向公网开放 Vite 开发服务器。

## 部署与授权

1. **发布服务**。将仓库导入自己的 Google AI Studio 全栈项目，先不填邮箱凭据，发布后记录 HTTPS 根地址。也可以使用自己的 Node.js 托管环境。
2. **配置 Auth0**。创建 Regular Web Application 和 RS256 API。API Identifier 使用服务根地址加 `/mcp`。启用 RBAC、用户委托和 Resource Parameter Compatibility Profile，只把需要的角色分配给自己的用户。
3. **填写服务端变量**。参照 [空白模板](.env.example)，在托管平台的 Secrets 中填入下表六项并重新发布。默认两个邮箱服务器都为 `mail.hust.edu.cn`，IMAP 走 993，SMTP 走 465。
4. **连接 ChatGPT**。新建自定义 MCP 插件，使用预注册 OAuth 客户端。把插件实际显示的回调地址加入 Auth0 的 Allowed Callback URLs。按需开启 Refresh Token、Allow Offline Access 和轮换，在客户端申请 `offline_access`。
5. **验收**。先用 `get_profile` 和 `list_folders` 验证读取。需要发信时先生成预览，核对地址后只向自己的外部邮箱发一封测试信，并从收件端确认投递。

| 服务端变量 | 用途 |
| --- | --- |
| `HUST_EMAIL` | 完整华科邮箱地址，同时用于登录和发件 |
| `HUST_APP_PASSWORD` | 华科邮箱允许客户端使用的凭据 |
| `HUST_AUTH0_ISSUER` | Auth0 签发地址，使用 HTTPS，保留末尾的 `/` |
| `HUST_MCP_RESOURCE` | 服务 HTTPS 地址，以 `/mcp` 结尾，与 API Identifier 一致 |
| `HUST_AUTH0_CLIENT_ID` | Auth0 应用的 Client ID |
| `HUST_AUTH0_SUB` | 唯一允许登录的 Auth0 用户完整 User ID，含提供方前缀 |

## 工具和权限

服务按访问令牌的实际授权范围提供工具。完整配置共 17 项，建议先用只读权限验证。

| 范围 | 工具数 | 功能 |
| --- | ---: | --- |
| `mail:read` | 6 | 查看账号、文件夹、搜索与读取邮件、列出和下载附件 |
| `mail:draft` | 1 | 保存草稿 |
| `mail:send` | 2 | 发送和回复 |
| `mail:manage` | 5 | 标记、移动、复制、新建和重命名文件夹 |
| `mail:delete` | 3 | 移至废纸篓、永久删除、删除文件夹 |

`create_draft`、`send_email` 和 `reply_email` 均支持可选的 `attachments` 数组，每项包含 `filename`、`content_base64` 和可选的 `content_type`（MIME 类型）。单封邮件最多 10 个附件，合计不超过 10 MiB；省略 MIME 类型时使用 `application/octet-stream`。发送预览只返回文件名、MIME 类型和大小，不回显 Base64 文件内容。示例：

```json
{
  "filename": "Academic-CV.pdf",
  "content_base64": "JVBERi0xLjc...",
  "content_type": "application/pdf"
}
```

发信与回复在 `confirm_send=true` 时才投递，永久删除及删除文件夹需要 `confirm_delete=true`。建草稿、标记、移动和移入废纸篓会直接修改邮箱。对已有邮件操作时请传回搜索结果中的 UID 和 UIDVALIDITY。

## 自检与隐私

| 命令 | 用途 |
| --- | --- |
| `npm run check:config` | 离线检查本机环境变量格式 |
| `npm run check:mail` | 使用本机配置验证 IMAP 和 SMTP 的 TLS 登录，不读信、不发信 |
| `npm run check:public -- https://my-mail.example.org https://tenant.region.auth0.com/` | 替换为自己的根地址和签发地址，检查公开端点、匿名访问拦截和 OAuth 发现文档 |

仅在本地诊断时把 `.env.example` 复制为 `.env`。请勿将邮箱凭据、令牌、个人配置、真实邮件或含有敏感信息的截图提交至仓库或 Issue。Auth0 Client Secret 仅填在 ChatGPT 的 OAuth 客户端配置里。读取邮件会把相应内容返回给客户端，使用前请确认符合学校和课题组的数据处理要求。
