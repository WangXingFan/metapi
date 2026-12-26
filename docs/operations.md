# 运维手册

## 备份

优先使用“导入导出”页面进行备份。备份内容覆盖 Lite 当前仍维护的核心数据，包括站点、账户、账号 Key、签到相关设置和部分历史兼容字段。

建议在以下操作前备份：

- 切换数据库
- 升级版本
- 批量导入数据
- 删除站点或账户

## 流光绘境账号与自动签到

在“站点”页面添加 `https://images.aihappy.indevs.in`，平台会自动识别为 `flowrealm`，也可手动选择“流光绘境（FlowRealm）”。其他 FlowRealm 实例可手动选择同一平台。

在“账户”页面选择该站点，通过账号密码登录，用户名填写站点绑定的邮箱。Metapi 会加密保存重登凭据，并启用该账户的签到；登录过期时沿用现有自动重登流程。导入 Session 的账户也可以签到、刷新余额，但不带密码时无法自动重登。

签到使用 Metapi 现有的调度和日志，签到后会自动刷新余额；账户页面也可手动“刷新余额”。无需安装额外的系统 cron。当前 Lite 界面的“账户 → 签到设置”使用每日 08:00 开始的错峰签到，新增账户会加入已有队列。调度采用服务端本地时区，需要中国时间时，将进程或容器的 `TZ` 设置为 `Asia/Shanghai`。

流光绘境的余额和签到奖励按站点“点数”原值记录，不按 New API 比例换算美元，也不会再次从可用余额中减去已用额度。当天重复签到不计入新增奖励。此适配器支持登录、Session 验证、签到、余额与模型列表；账号 Key 的同步、创建和删除暂未接入，可在站点管理密钥并手动导入 API Key。

## CatVideo 账号与自动签到

在“站点”页面添加 `https://video.ooyyh.x10.mx`，平台会自动识别为 `catvideo`，也可手动选择“CatVideo”。

先在原站通过 Linux DO 登录普通账号，再从浏览器开发者工具的 `/api/me` 请求中复制 `Cookie` 请求头。在 Metapi 的“账户”页面导入凭据，选择“Session / Cookie”，粘贴 `session=...` 或完整 Cookie；也支持直接填写 session 值，平台用户 ID 可留空。

账户启用签到后会加入现有调度，也可手动执行签到。签到先检查当天状态，再领取奖励；重复签到不计入新增奖励。余额和奖励按原站积分记录，不按美元换算。商户账号不支持签到。

Cookie 过期后，重新登录原站并在账户中“重新绑定 Session”。当前适配范围为账户验证、积分余额和签到，API Key 管理与模型发现暂未接入。

## 噜皮生图账号与自动签到

在“站点”页面添加 `https://image.mlgb7.com`，平台会自动识别为 `lupi`，也可手动选择“噜皮生图”。

在原站通过 Linux DO 或站内账号登录，复制 `/api/me` 请求头中的完整 `Cookie`。在 Metapi 的“账户 → 添加账户 → 直接导入凭据”中选择“Session / Cookie”，填入 `chatgpt2api_session=...` 或完整 Cookie，也支持只填 session 值；平台用户 ID 留空。Cookie 名以 `chatgpt` 开头，注意不要漏掉第一个 `c`。

添加后沿用现有后台初始化、余额刷新和签到调度。余额及奖励按原站积分记录，重复签到不会计入新增奖励。Cookie 过期后，在原站重新登录并使用“重新绑定 Session”更新凭据。

当前接入范围为 Cookie 验证、积分余额和签到。站内账号密码登录、API Key 管理及模型发现暂未接入。

## Receler Studio 账号与自动签到

在“站点”页面添加 `https://studio.receler.com`，平台会自动识别为 `receler`，也可手动选择“Receler Studio”。

先在原站完成登录（站内账号或 Linux DO），再从浏览器开发者工具的 `/api/nova/me` 请求中复制 `Cookie` 请求头。在 Metapi 的“账户”页面导入凭据，选择“Session / Cookie”，粘贴 `receler_session=...` 或完整 Cookie，也支持只填 session 值；平台用户 ID 可留空。

添加后沿用现有后台初始化、余额刷新和签到调度。签到先读取站点当天状态，再领取每日积分；重复签到不计入新增奖励。余额和奖励按原站积分记录，不按美元换算。Cookie 过期后，在原站重新登录并使用“重新绑定 Session”更新凭据。

当前接入范围为 Cookie 验证、积分余额和签到。站内账号密码登录需要网页验证，API Key 管理与模型发现暂未接入。

## NBAPI 账号与自动签到

在“站点”页面添加 `https://nbapi.moyuhut.top`，平台会自动识别为 `sub2api`；NBAPI 是 Sub2API 兼容站点，也可手动选择“Sub2API / NBAPI”。

在原站登录后，复制请求使用的 `Authorization: Bearer ...` 值（或登录后获取的 JWT access token）。在 Metapi 的“账户”页面导入凭据，选择“Session / Cookie”，粘贴 `Bearer ...` 或只填 token；平台用户 ID 可留空。

添加后沿用现有余额刷新、账号 Key 同步、站点公告和签到调度。签到会先尝试标准 Sub2API 的 `/api/v1/redeem/checkin`，站点不提供时改用 NBAPI 的 `/api/v1/user/daily-checkin` 和 `/api/v1/user/daily-checkin/claim`；重复签到不计入新增奖励。余额仍按美元原值记录。JWT 过期后重新登录并“重新绑定 Session”。

当前接入范围为 Session 验证、余额、每日签到、公告以及 Sub2API 兼容的账号 Key 与模型发现能力。

## MengMa AI 账号与自动签到

在“站点”页面添加 `https://mengmaai.pro`，也可直接粘贴签到页地址 `https://mengmaai.pro/checkin`，平台会自动识别为 `mengma`，也可手动选择“MengMa AI”。

在原站通过邮箱或 Linux DO 登录，从浏览器开发者工具中复制 `Authorization: Bearer ...` 请求头（或登录后保存在 localStorage 的 `g2a_token`）。在 Metapi 的“账户”页面导入凭据，选择“Session / Cookie”，粘贴 `Bearer ...` 或只填 JWT；平台用户 ID 可留空。

MengMa AI 的登录 JWT 带固定过期时间（当前为签发后 7 天），站点未提供刷新令牌或续期接口。过期后 Metapi 会提示重新绑定 Session；在原站重新登录并更新凭据即可。站点登录启用了 Cloudflare Turnstile 人机验证，Metapi 无法通过账号密码自动重登。

添加后沿用现有余额刷新和签到调度。签到先读取当天状态，再领取随机余额奖励；重复签到不计入新增奖励。余额和奖励按原站人民币金额记录，不换算美元。当前接入范围为 Bearer 验证、余额和每日签到；API Key 管理与模型发现暂未接入。

## 账户验证与并发签到

导入 Session / Cookie 时，前台只验证账户身份，账号 Key 和余额通过添加后的后台任务同步。验证超时会中止正在进行的请求和后续重试；如提示需要平台用户 ID，请填写原站个人资料中的 ID。

同一进程内，同一账户的手动签到与定时签到重叠时会共用正在执行的结果，避免重复请求、日志和奖励统计。间隔签到上一轮尚未结束时，会跳过本轮触发。

## 日志

本地开发和服务器部署的日志跟随进程输出。桌面版日志位于 Electron 用户数据目录下的 `logs`。

账户验证及失败请求会输出 `[platform-request]` 诊断日志，包含操作 ID、方法、站点、路径、HTTP 状态和耗时，可按操作 ID 串联重试。日志不记录请求头、查询参数或响应正文，因此不会输出其中的 Token / Cookie。

## 数据目录

默认：

```text
./data
```

生产部署应挂载持久化卷。不要在未备份时删除 `data/hub.db` 或 SQLite WAL/SHM 文件。

## 常用检查

```bash
npm run typecheck
npm run build
npm test
```

数据库检查：

```bash
npm run test:schema:unit
npm run smoke:db:sqlite
```

## 清理建议

可以清理的本地产物：

```text
dist/
node_modules/
.codex-run/
.playwright-mcp/
tmp/*
```

不要清理：

```text
data/
drizzle/
src/server/db/generated/
```
