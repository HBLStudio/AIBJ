# 公网报价 API

更新日期：2026-11-20。本文面向对接开发人员，接口字段、请求头及错误码保留实际拼写，业务含义使用中文说明。

## Jewelry AI 接入结论与当前状态

Jewelry AI 可由平台后端直接提交文字和图片，替代「浏览器打开报价系统、上传 Excel、读取页面结果」。项目终审、CAD 确认、资料填写及原有防重复提交规则由 Jewelry AI 保留；完成这些步骤不代表 AIBJ 已创建报价。

本文按现有实现补齐约定，不把对方建议视为已实现功能。当前支持创建报价；未提供使用应用 Token 按报价编号查询后续状态或接收结果回调的接口。

| 项目 | 当前结论 |
| --- | --- |
| 正式服务地址 | `https://mongo.u622068.nyat.app:19092` |
| 创建报价完整地址 | `https://mongo.u622068.nyat.app:19092/api/public/quotes`，方法为 `POST` |
| 公网核对 | 2026-11-20 就绪检查返回 ready，活动版本为 `20261120-124545925`，活动 API 端口8791；本机和公网运行验收8组各10/10，关键资源摘要一致 |
| 专用 Token | 已在服务端私密配置一条 `app=jewelry-ai` 凭据，长度48；真实值不写入本文、聊天、前端或 URL |
| 业务员归属 | 已绑定黄彬琳启用账号，使用 `union_id`，具备业务员及新建报价权限；对方飞书登录人不会自动成为本单业务员 |
| 联调边界 | 报价入口此前已完成配置及一条有效测试资料的公网真实联调；2026-11-20发布核对仅检查无凭据拒绝，新增工费确认入口未执行真实业务创建 |
| 工费确认创建入口 | `POST /api/public/labor-fee-confirmations/design-dev-orders` 已随 `20261120-124545925` 部署；无凭据请求返回401，真实业务创建联调尚未执行 |

本次新增的工费确认入口不改变已部署版本的报价入口，也不新增数据库迁移。最终契约见下文「工费确认创建」。公网部署和无凭据拒绝已核对，真实业务创建仍需使用获授权的有效资料联调。

## 工费确认创建

### 实现状态与业务边界

新增入口：

```http
POST /api/public/labor-fee-confirmations/design-dev-orders
```

该路径已通过本地接口测试并随 `20261120-124545925` 发布公网；发布后无凭据请求返回401。没有新增数据库迁移，也没有调用公网创建真实工费确认记录，尚不能将此检查视为真实业务创建联调完成。

该接口每次只接收一个 SKU，并复用现有设计开发建单事务，在工费审核业务中创建「工费确认记录」。它固定使用设计开发建单身份 `design_dev` 和材质「不锈钢」，不会根据 SKU 前缀识别、拦截或改投其他接口；Jewelry AI 负责选择工费接口还是报价接口。该工费入口不创建报价占位记录，也不创建生产单。

成功响应中的 `orderId` 始终是工费记录的本地编号，对应 `labor_fee_confirmations.id`，不是关联资料、报价编号或飞书编号。记录初始状态为「报价处理」。`syncStatus: "synced"` 是现有本地建单流程的状态值，不代表飞书同步、工费审核或合同下发已经完成。HTTP 200 仅表示本地事务已提交，或通过幂等请求取回了原本地记录。

### 鉴权与授权

接口复用服务端配置 `PUBLIC_QUOTE_API_TOKENS`，每条凭据按 `app`、Token 和 `unionId` 绑定一个固定本地用户。`app=jewelry-ai` 的真实凭据不得写入本文、前端、URL、Cookie 或普通日志。接口以该绑定用户作为本单创建人、业务员和报价员；请求不能自行指定提交人，外部系统的飞书登录态不会改变 AIBJ 的固定归属。

绑定用户必须在 AIBJ 中存在且启用，并同时具备工费工作区访问、`design_dev` 来源创建资格及已发布的 `labor.design_dev_order.create` 权限。当前只有符合既有规则的设计开发或超级管理员身份能够创建该来源；Token 不会提升角色。事务开始、幂等回放及写入提交前均会重新按用户 ID 和 `union_id` 检查启用状态与权限。账号停用、角色或策略撤销后，创建和原 Key 重放都会被拒绝。

请求头：

```http
Authorization: Bearer <AIBJ_API_TOKEN>
Idempotency-Key: jewelry-ai:labor:550e8400-e29b-41d4-a716-446655440000
Content-Type: multipart/form-data; boundary=<由HTTP客户端生成>
```

`Idempotency-Key` 必填，去除首尾空白后限 `A-Z a-z 0-9 - . _ :`，长度为1—200。HTTP客户端负责生成 multipart 分隔符。

### 请求字段与业务映射

multipart 必须恰好包含一个文本字段 `orders`，其内容为只有一项的 JSON 数组。图片使用独立文件字段上传，并由订单对象的 `imageFields` 和可选 `cadImageFields` 按文件字段名引用。

```json
[
  {
    "origin": "design_dev",
    "sku": "HTKE55-18K-5x7",
    "orderType": "样品",
    "material": "不锈钢",
    "style": "耳圈",
    "productionRequirements": "316不锈钢，真空18K金电镀",
    "customerName": "客户甲",
    "businessNote": "保留镂空结构",
    "supplierRemark": "按确认图纸加工",
    "orderQuantity": "2",
    "unitPrice": "0",
    "gramWeight": "1.2",
    "imageFields": ["product_1"],
    "cadImageFields": ["cad_1"]
  }
]
```

上例同时上传名为 `product_1` 和 `cad_1` 的图片文件。`origin` 可省略，服务端默认并固定为 `design_dev`；如提供则必须为该值。`material` 可省略，提供时只能为「不锈钢」。`orderType` 必须由调用方明确选择「样品」或「大货」，接口不提供默认值。

| 请求字段 | 必填 | 长度及限制 | AIBJ 保存含义 |
| --- | --- | --- | --- |
| `sku` | 是 | 去除首尾空白后1—200字符 | 完整保存至工费关联资料的「SKU」；不在 AIBJ 按前缀分流 |
| `orderType` | 是 | 仅「样品」或「大货」 | 保存至「订单类型」 |
| `origin` | 否 | 省略默认为 `design_dev`；不接受其他值 | 建单身份固定为设计开发 |
| `material` | 否 | 省略时固定为「不锈钢」；显式值必须相同 | 服务端保存为「不锈钢」 |
| `style` | 否 | 使用 AIBJ 现有款式选项，或空字符串；最多100字符 | 保存至「款式」 |
| `productionRequirements` | 否 | 最多8,000字符 | 完整保存至「生产要求」 |
| `customerName` | 否 | 最多200字符 | 保存至「客户名称」 |
| `businessNote` | 否 | 最多8,000字符 | 保存至「业务备注」 |
| `supplierRemark` | 否 | 最多8,000字符 | 作为供应商可见备注评论保存；不是「业务备注」 |
| `supplier` | 否 | 最多200字符 | 留空可不指定；非空必须与 AIBJ 供应商名册一致 |
| `orderQuantity` | 否 | 非负数字字符串，最多40字符；`"0"` 有效 | 保存至「数量」和「下单数量」 |
| `unitPrice` | 否 | 非负数字字符串，最多40字符；`"0"` 有效 | 沿用 AIBJ 现有含义，保存为「单价」及工费记录的 `final_price` |
| `gramWeight` | 否 | 最多40字符 | 保存至「克重」 |
| `imageFields` | 是 | 1—10个唯一文件字段名，每个最多120字符 | 产品图，数组顺序为图片顺序 |
| `cadImageFields` | 否 | 0—10个唯一文件字段名，每个最多120字符 | CAD图，数组顺序为图片顺序 |

`labor_fee` 不能作为 `unitPrice` 的别名；AIBJ 现有字段的金额口径不同。`plate_fee`、`silver_price`、`moissanite_fee` 没有确认的保存映射。以上字段以及 `remark`、`packagingImageFields` 等未知 JSON 字段都会被严格拒绝，错误为 `unsupported_order_fields`，响应的 `fields` 只列字段名，不含字段值。接口不会静默丢弃金额，也不会把金额并入「生产要求」「单价」或其他金额。

所有文件必须为 `image/*` Content-Type。单张最多16 MiB，总图片内容最多128 MiB；订单最多10张产品图和10张 CAD 图。当前只检查 Content-Type 前缀，不提供图片格式白名单或完整图片解码保证；JPEG、PNG、WebP 应先以实际预览及后续流程样本确认。每个文件字段名必须唯一，且只允许上传被 `imageFields` 或 `cadImageFields` 恰好引用一次的文件。缺少引用文件、重复引用、重复文件字段、未引用文件、缺产品图或多传文本字段都会在进入创建事务前拒绝。

### 成功响应及状态

成功返回 HTTP 200：

```json
{
  "app": "jewelry-ai",
  "requestId": "请求追踪编号",
  "created": 1,
  "records": [
    {
      "entityType": "labor_fee_confirmation",
      "orderId": "工费确认记录UUID",
      "sku": "HTKE55-18K-5x7",
      "material": "不锈钢",
      "status": "报价处理",
      "syncStatus": "synced",
      "productImageCount": 1,
      "cadImageCount": 1
    }
  ]
}
```

`created` 是本次结果中的记录数；同 Key 重放时也会返回原记录数，不代表再次新建。调用方应保存 `requestId` 与 `orderId`，以 `orderId` 在工费确认业务页面核对。此接口不返回报价 `localId`，也不提供识别结果、最终工费或飞书同步状态查询。

### 幂等与错误处理

工费入口复用 `design_dev_order_requests` 持久化 Key 表，Key 在该表的全局键空间中唯一，不按 `app` 隔离，并与已有登录态设计开发建单共用；报价创建入口使用独立的报价幂等记录。当前没有自动过期或定时清理配置，不应假定经过固定时间就可安全复用 Key。服务端比较绑定用户、规范化订单字段以及每张图片的顺序、原文件名、Content-Type 和字节摘要；multipart 边界及 JSON 格式空白不参与比较。同 Key、同用户、同内容返回同一 `orderId`；内容或绑定用户不同返回409。命中重放前仍需通过当前 Token、启用状态及工费权限校验。

| HTTP | `error` | 含义及调用方动作 |
| --- | --- | --- |
| 401 | `invalid_bearer_token` | Token 缺失、格式错误或无效；检查服务端密钥配置 |
| 403 | `labor_api_identity_not_allowed` / `design_dev_order_forbidden` | 绑定用户不满足工费工作区、设计开发来源或创建策略；修复权限后再请求 |
| 400 | `multipart_required`、`labor_api_idempotency_key_required`、`labor_api_idempotency_key_invalid` | 请求类型或幂等 Key 缺失/无效 |
| 400 | `single_order_required`、`invalid_orders_json`、`invalid_order_fields`、`unsupported_order_fields` | 订单结构、必填字段或扩展字段不合法；图片引用数组内重复字段名也返回 `invalid_order_fields`；不得把未知费用字段改名后重试 |
| 400 | `unexpected_multipart_field`、`labor_api_image_references_invalid`、`duplicate_image_file_field`、`image_too_many` | 多余文本字段、缺少或未使用的图片文件、重复文件字段或图片数量不合法 |
| 400 | `design_dev_order_quantity_invalid`、`design_dev_order_unit_price_invalid`、`design_dev_supplier_not_in_roster` | 数量、单价或供应商不符合当前流程约束 |
| 413 | `image_too_large` / `image_total_too_large` | 单张图片或总大小超限 |
| 415 | `image_type_invalid` | 文件 Content-Type 不是 `image/*` |
| 409 | `design_dev_order_idempotency_key_reused` / `design_dev_order_idempotency_in_progress` | 同 Key 内容/身份冲突，或原请求仍在处理中；等待时使用原 Key 和原始内容重试 |
| 503 | `public_api_configuration_invalid`、`api_identity_unavailable`、`database_not_configured` | 服务端凭据、绑定用户或数据库不可用 |
| 500 | `local_labor_create_failed` / `internal_server_error` | 服务端创建失败；网络结果不确定时不得换 Key 补建，应保留原请求核对 |

错误响应可能含 `requestId`。对外排查时提供请求编号、HTTP 状态和错误码，不发送 Token、Cookie、完整 `union_id` 或完整业务资料。

### 2026-11-18 AIBJ 基础接入清单

基础接入沿用现有 AIBJ 创建服务，不新增重写两边系统的工作。AIBJ 侧需要完成配置、部署核对、可控测试资料准备和真实联调；Jewelry AI 侧继续使用已经完成的单 SKU 提交、前端状态和幂等重试流程。

#### AIBJ 侧必须完成

1. **配置 Jewelry AI 专用 Token。** 服务端配置模板如下，真实 Token 至少32位随机值；不得把真实值放入前端、URL、文档、聊天记录、Cookie 或日志。

   ```text
   PUBLIC_QUOTE_API_TOKENS=[{"app":"jewelry-ai","token":"<至少32位随机Token>","unionId":"<有效业务员union_id>"}]
   ```

2. **确认 Token 绑定的业务员。** 绑定值必须同时满足：

   - 对应用户存在于 AIBJ 用户资料中；
   - 用户处于启用状态；
   - 使用飞书 `union_id`，不能使用 `open_id`；
   - 用户拥有新建报价权限，通常需要业务员角色；
   - 所有通过该 Token 创建的报价都归属于这位固定业务员。

   当前已绑定黄彬琳启用账号；具体 `union_id` 只保存在服务端私密配置，不写入本文或聊天记录。

3. **确认公网服务。** 当前正式检查地址为：

   `https://mongo.u622068.nyat.app:19092/readyz`

   2026年11月18日检查返回 ready，活动版本为 `20261118-172518347`。无凭据探测仍返回 `401 invalid_bearer_token`；使用已配置的 Jewelry AI 专用凭据完成了真实单 SKU创建和同一幂等键重试。

4. **保持创建入口协议。** 当前入口为：

   `POST https://mongo.u622068.nyat.app:19092/api/public/quotes`

   必须继续支持：

   - `Authorization: Bearer ...`
   - `Idempotency-Key`
   - `multipart/form-data`
   - `products` JSON 字段
   - `imageFields`
   - `cadImageFields`

   当前实现入口位于 AIBJ `api/src/public-quote-api.ts:59`，路由注册从第60行开始；本轮没有修改创建代码。

5. **确认异步链路。** AIBJ 数据库、Outbox 和 Worker 已用有效样本完成验证。HTTP 200 只表示报价已写入 AIBJ 本地资料，后续识别和飞书同步继续由 AIBJ 异步任务完成；不能把 HTTP 200 解释成识别、定价或同步已完成。有效样本的飞书创建任务和 Outbox 均为 `completed`。

6. **准备可控联调资料。** 已使用绑定账号和测试范围资料完成验证。有效样本使用 `S925/吊坠`；测试范围、业务员归属和可见性不一致时，仍可能出现 HTTP 200 但 `records` 为空，需按测试范围核对，不能换 Key 重复创建。

7. **保留错误排查依据。** 双方排查至少保留：

   - `requestId`
   - HTTP 状态码
   - `error`
   - 返回的 `localId`

   不输出 Bearer Token、Cookie 或完整敏感业务资料。对外提交排查信息时，只提供必要的产品编号和脱敏后的请求上下文。

#### 当前无需继续重写的范围

- AIBJ 创建接口的服务端路由、单 SKU 请求、图片与 CAD 字段、幂等键和本地异步链路已具备基础能力。
- Jewelry AI 继续采用每个 SKU 独立提交；旧浏览器导入和 Excel 历史记录继续保留。
- 真实联调前仍需完成 Token、业务员、测试资料、部署配置和状态核对；这些工作不能由本地代码检查或公网 `/readyz` 代替。

### 2026-11-13 Jewelry AI 接入进度

用户转交的最新反馈称，Jewelry AI 已完成调用 AIBJ 创建报价的后端服务、单 SKU 幂等请求、前端状态和数据库迁移；旧浏览器导入及 Excel 历史记录保留。**这是对方反馈的代码完成状态，尚未部署、尚未完成双方真实业务联调。** 本机不存在反馈所列的 Jewelry AI 仓库路径，本轮无法独立读取相关代码或复跑其测试。

| 对方反馈内容 | 本次记录的状态与边界 |
| --- | --- |
| 提交单位 | 已按每个 SKU 单独提交实施；一个 SKU 的产品图与 CAD 图分字段上传，分别引用。500 个 SKU 对应 500 次独立创建请求，不合并为一个 AIBJ 请求 |
| 防重复与恢复 | 请求快照及幂等 Key 在发送前保存；结果不确定时以原 Key 重试。是否确实保持文件字节、文件名、类型和图片顺序不变，仍须真实联调验证 |
| 页面状态 | 区分「报价已创建」与「结果待核对」，不把 HTTP 200 当作识别、定价或飞书同步完成 |
| 历史入口 | 旧浏览器导入和 Excel 历史记录保留；本轮未独立验收新旧入口间的防重复及历史资料展示 |
| 运行情况 | 对方反馈尚未部署，其正式后端尚无此次新增路由；该表述指 Jewelry AI 一侧，不指 AIBJ 创建入口 |
| 工作区情况 | 对方反馈报价源码位于未跟踪的 `apps/` 树下，同时存在其他目录整理改动；尚未暂存或提交。不能据此称为已形成可部署发布包 |

对方提供的实现位置（均相对于 Jewelry AI 仓库，当前本机不可读取）：

- API 调用服务：`apps/api/app/quotation_sync/api_service.py`。
- 报价页面：`apps/web/src/components/quotation-sync/quotation-page.tsx`。
- 数据库迁移：`0048_quotation_public_api`；反馈中的迁移文件为 `migrations/versions/0048_quotation_public_api.py`。
- 模块说明：`docs/modules/quotation-sync.md`。

对方配置项及 AIBJ 侧约定：

| Jewelry AI 服务端配置 | 含义及边界 |
| --- | --- |
| `QUOTATION_API_BASE` | AIBJ 正式服务地址为 `https://mongo.u622068.nyat.app:19092`。因未读取其拼接地址的实现，配置是否应包含路径仍须按对方模块说明确认，最终请求必须落在本文创建报价完整地址 |
| `QUOTATION_API_APP` | 对方配置的应用名称，应与 AIBJ 为该 Token 配置的应用名称一致；AIBJ 根据 Token 识别应用，不由客户端自行声明应用名改变身份 |
| `QUOTATION_API_TOKEN` | AIBJ 为 Jewelry AI 配置的专用凭据，仅在双方服务端私密配置中使用；具体绑定业务员及凭据配置尚未完成，不在本文填写真实值 |

对方报告的验证结果如下，均为转述，**本轮未独立执行**：

- 最新专项：`py -m pytest tests/test_quotation_public_api.py -q`，退出码 0，4 项通过。
- 最新代码检查：`py -m ruff check app/quotation_sync tests/test_quotation_public_api.py migrations/versions/0048_quotation_public_api.py`，退出码 0；报价相关文件尾随空格检查通过。
- 此前完整回归：后端 927 项通过、38 项跳过；前端 Vitest 114 项通过；类型检查、ESLint 和生产构建通过。反馈未列出38项跳过原因，不能视作这38项已验证，也不能把此前完整回归替代最新专项记录。

当前仍待确认三项：终审设计图是否作为产品图及实际顺序和预览（CAD 单独提交）；接受幂等 Key 全局唯一、当前无自动过期配置并约定保留/清理政策；是否需要在 Jewelry AI 显示后续识别、最终报价或同步结果，进而另行约定查询或回调。终审设计图用途是待确认的业务映射，不因技术上能上传就视作已获业务确认。

### 字段对应与来源

以下 Jewelry AI 字段名称来自对方本次反馈，尚未在对方界面独立核验；AIBJ「新建报价」区域的标签已与当前页面实现核对。

| Jewelry AI 现有资料 | 请求字段 | AIBJ 对应业务内容 | 提交规则 |
| --- | --- | --- | --- |
| 补充描述 | `description` | 新建报价「补充描述」，保存为报价产品描述 | 直接提交文字；必填 |
| 材质 | `material` | 新建报价「材质」 | 直接提交文字；必填，不自动改写成下拉选项 |
| 款式 | `style` | 新建报价「款式」 | 直接提交文字；必填，不自动改写成下拉选项 |
| 客户名称 | `customer` | 新建报价「客户名称」 | 直接提交客户名称；必填 |
| SKU | `sku` | 新建报价「SKU」 | 可缺省或留空；不从描述、图片或其他字段补值 |
| 图片1、图片2、图片3 | 图片文件 + `imageFields` | 报价「产品图片」 | 后端读取自身文件存储后上传文件；数组按业务需要排列图片顺序，无须公开图片地址 |

接口只读取本次提交的资料，不代读 Jewelry AI 的审批、CAD 确认或人员登录资料。必填文字缺失、空白或主动清空均拒绝创建；SKU 缺失、空白或主动清空保存为空，不回落历史值。以上文字字段均去除首尾空白，文字 `"0"` 有效；数值 `0` 不能代替字符串提交。图片至少一张，不用 CAD 图补足产品图片。

## 认证模型

外部系统先在自己的系统内完成飞书登录。登录使用的飞书开放平台应用可以与 AIBJ 使用的应用不同；外部系统取得的飞书 `access_token`、`user_access_token` 或登录 Cookie **不能**直接作为本接口的 Bearer Token。

AIBJ 为每个外部应用单独配置一个 API Token。外部系统服务器调用接口时使用该 Token：

```http
Authorization: Bearer <AIBJ_API_TOKEN>
```

每个应用的 Token 必须不同，长度至少 32 个字符。Token 在 AIBJ 服务端配置项 `PUBLIC_QUOTE_API_TOKENS` 中按应用绑定到一个本地有效业务员的飞书 `union_id`。创建的报价会以该业务员作为业务员归属。AIBJ 只使用 `union_id`，不会使用 `open_id` 作为身份键。

Token 绑定的本地用户必须是有效用户且拥有报价创建权限（通常为“业务员”角色），否则接口返回 `403 api_identity_not_allowed`。

配置示例（真实 Token 只放在服务端密钥管理中，不提交到代码仓库）：

```json
[
  {"app":"jewelry-ai","token":"替换为至少32位随机值","unionId":"替换为绑定业务员的真实union_id"},
  {"app":"partner-b","token":"另一组不同的随机值","unionId":"替换为另一业务员的真实union_id"}
]
```

对方系统不应把 Token 放在浏览器代码、前端页面或 URL 查询参数中。Token 泄露后应立即替换对应应用的配置；其他应用 Token 不受影响。

应用名称和 Token 不得重复；不同应用可以绑定同一位业务员。示例中身份值不能直接使用，也不能填入另一种飞书人员标识。配置缺失或未配置有效凭据时，客户端不能调用成功。

Jewelry AI 内不同用户使用同一个应用 Token 提交时，报价均属于该 Token 绑定的业务员。请求没有「指定业务员」参数；不要通过额外增加人员字段期待改归属。若需要「谁提交就归谁」，须先确认人员映射、服务端身份校验及越权保护方案，再修改接口，当前尚未实现。

## 创建报价

`POST /api/public/quotes`

请求必须是 `multipart/form-data`，并且只包含一个 `products` 文本字段，内容为 JSON 数组。每个产品必须包含描述、材质、款式、客户和至少一张图片；最多 100 个产品。图片字段名由 `imageFields` 引用。请用 HTTP 客户端的文件上传功能生成请求及分隔符，不要手工只设置一个缺少分隔符的 Content-Type。

请求头：

```http
Authorization: Bearer <AIBJ_API_TOKEN>
Idempotency-Key: jewelry-ai-20261112-550e8400-e29b-41d4-a716-446655440000
Content-Type: multipart/form-data; boundary=<由HTTP客户端生成>
```

示例 Key 仅用于展示，实际每次新提交应生成自己的唯一值。`Idempotency-Key` 当前由服务端可选接收，但 Jewelry AI 应在每次提交时必传并持久保存；详见下文幂等与重试规则。

### 文字及结构限制

| 内容 | 必填 | 当前限制 |
| --- | --- | --- |
| 产品列表 `products` | 是 | 1—100 项；整个 JSON 文本最多 500,000 个 JavaScript 字符单位，同时受当前 multipart 单文本字段 1 MiB 字节上限限制 |
| 补充描述 `description` | 是 | 去除首尾空白后 1—2,000 个字符单位 |
| 材质 `material` | 是 | 去除首尾空白后 1—100 个字符单位 |
| 款式 `style` | 是 | 去除首尾空白后 1—100 个字符单位 |
| 客户名称 `customer` | 是 | 去除首尾空白后 1—200 个字符单位 |
| SKU `sku` | 否 | 去除首尾空白后最多 200 个字符单位；缺省为 `""` |
| 产品图片引用 `imageFields` | 是 | 每项为非空文件字段名，去除首尾空白后最多 120 个字符单位；产品至少引用一张实际上传图片 |
| CAD图引用 `cadImageFields` | 否 | 每个产品最多 10 项；字段名长度规则与产品图片一致，缺省为空数组 |

2026-12-02 报价CAD图规则（生效状态以发布记录为准）：旧版报价接口仅允许具备有效「设计开发」身份的凭据绑定人员提交非空 `cadImageFields`；否则返回 HTTP 403 `quote_cad_upload_forbidden`，不创建报价或附件。不带CAD图时原有报价创建权限不变。新版代建按经授权的项目负责人校验，见新版技术契约。

字符长度按 JavaScript 字符串长度计数，部分表情符号会占两个字符单位；文本字段字节数应按实际 UTF-8 编码计算，1 MiB 为 1,048,576 字节。较多中文内容可能先达到字节限制，需要拆批，不能只检查字符数。所有文字与文件字段名必须提交字符串，不自动把数字转成文字。未知扩展字段不构成已支持能力；本次接入仅依赖本文明确列出的字段。特别是公网入口尚未把「供应商备注」传入创建流程，不能因为内部新建报价已有备注功能就假定外部提交会保存。

当前公网入口不按固定选项校验材质和款式，也不要求客户名称预先存在于客户名单。调用方应使用双方约定的规范业务名称；通过创建校验只代表文字可保存，不保证任意材质、款式写法都能完成后续识别、计价或飞书同步。若要固定候选清单或动态读取选项，须另行约定，当前应用 Token 没有对应选项查询接口。

### 图片限制与对应规则

| 内容 | 当前限制或行为 |
| --- | --- |
| 单张文件大小 | 最多 16 MiB，即 16,777,216 字节 |
| 一次上传文件数 | 最多 100 张，产品图片和 CAD 图合计；包括上传但未引用的文件 |
| 一次上传图片总大小 | 最多 128 MiB，即 134,217,728 字节；创建时还会按各产品实际引用的图片累加校验，重复引用同一文件也会重复计入 |
| 每个产品图片数量 | 产品图片引用数组校验上限为 400 项；但一次请求仍只能上传 100 张文件。调用方应每图使用一个唯一字段名、只引用一次，不以重复引用绕过数量限制 |
| 图片下限 | 可识别尺寸的图片短边至少 32 像素；当前无法识别尺寸时改按文件至少 2,048 字节检查 |
| 类型检查 | 当前公网入口要求每个文件的 Content-Type 以 `image/` 开头，未实现严格的图片格式白名单或完整解码校验；这不能视为所有图片格式均有后续兼容保证 |
| 联调格式 | 建议先用 JPEG、PNG、WebP；其余格式需验证上传、预览、识别及同步后再纳入双方约定 |

128 MiB 是图片字节总量限制，未包含 JSON、请求头及 multipart 包装；不是整个 HTTP 请求固定 128 MiB 的承诺。接入方或其代理另有请求大小、超时限制时，以实际更严格的限制拆批。

每个文件字段名必须在一次请求内唯一，并与引用完全一致。产品内图片显示顺序采用 `imageFields` 的数组顺序，不依赖文件上传顺序。当前同名文件字段可能被后上传文件覆盖；产品图片引用不存在的文件时会被忽略，只有最终没有任何有效产品图片才整体拒绝；CAD 引用缺失则整体拒绝。因此 Jewelry AI 应在发送前逐项检查所有引用存在且唯一，不能把 HTTP 200 当成所有原图均已接收的证明。严格拒绝产品图片缺失引用属于待增强项。

`products` 示例：

```json
[
  {
    "description": "星星戒指",
    "material": "S925",
    "style": "戒指",
    "customer": "客户A",
    "sku": "SKU-001",
    "imageFields": ["image_1"]
  }
]
```

同一 multipart 请求中的图片字段示例：

```bash
curl -X POST "https://mongo.u622068.nyat.app:19092/api/public/quotes" \
  -H "Authorization: Bearer <AIBJ_API_TOKEN>" \
  -H "Idempotency-Key: jewelry-ai-20261112-550e8400-e29b-41d4-a716-446655440000" \
  -F 'products=[{"description":"星星戒指","material":"S925","style":"戒指","customer":"客户A","sku":"SKU-001","imageFields":["image_1"]}]' \
  -F 'image_1=@./star-ring.jpg;type=image/jpeg'
```

成功响应 `200`：

```json
{
  "app": "jewelry-ai",
  "records": [
    {
      "recordId": null,
      "localId": "本地报价UUID",
      "status": "识别中",
      "startedAt": null,
      "completedAt": null,
      "result": null,
      "quote": {"localId": "本地报价UUID"}
    }
  ]
}
```

以上 `quote` 仅展示关键字段，实际为报价当前资料；示例中的识别状态和空值不是固定返回值。

| 响应字段 | 业务含义 |
| --- | --- |
| `app` | 服务端凭据配置中的应用名称 |
| `records` | 本次创建或幂等重试取回的报价资料列表 |
| `localId` | AIBJ 本地报价唯一编号，应持久保存，用于后续核对 |
| `recordId` | 飞书同步后的记录编号；尚未同步时可为空，不用于代替本地编号 |
| `status` | 当前识别状态，不代表报价审批或飞书同步状态 |
| `startedAt`、`completedAt`、`result` | 当前识别时间和结果，尚无资料时可为空 |
| `quote` | 当前报价资料；不是已承诺稳定的对外最终报价或同步结果协议 |

**HTTP 200 只表示本地报价创建已提交，或已取回原幂等请求创建的报价。它不代表识别完成、报价计算完成、审核通过或飞书同步完成。** 报价写入本地后进入既有异步同步流程；部分符合现有资料匹配规则的报价也可能直接取得已有结果，调用方不能固定判断所有新单状态必为「识别中」。

当前可在 AIBJ 内部按本地报价编号核对；应用 Token 只用于上述创建入口，不自动取得内部列表、详情或实时事件接口权限。按 `localId` 查询识别进展、最终报价、同步结果，或结果回调均尚未提供，不能自行拼出接口地址作为已支持能力。

## 批量提交、结果对应与 500 个 SKU 拆批

单次请求采用整批创建事务：必填或图片校验未通过时不创建整批；事务内任一产品写入失败时回滚整批报价写入。不提供逐产品部分成功响应。这里的整批事务只覆盖单次创建，不覆盖后续异步识别、飞书同步，也不覆盖多次请求组合的整批业务。

正常情况下，服务端按请求产品顺序创建，再按创建编号顺序组装 `records`。但当前响应组装会跳过回读不到的报价，因此**不能承诺所有情况下返回数量与请求严格一致**。响应没有顶层 SKU，也不支持原样回传调用方的 `clientProductId`；不要把自带的该字段视为已保存或可回传。

Jewelry AI 应保存本次有序产品清单与原平台产品标识。若批量结果数量不一致或无法确认逐项对应，保留整批「待核对」，提供 `requestId`、原请求 Key 和已有本地编号排查，不猜配、不为疑似缺项另换 Key 创建。对方2026-11-13反馈已采用每个 SKU 单独请求并使用独立 Key 的方案；单 SKU 响应也须核对恰好一条有效本地编号，空结果、多结果或无法对应均保留「结果待核对」，不能另换 Key 补建。接口稳定回传调用方产品标识仍属于待确认增强项。

对方当前反馈采用每个 SKU 单独请求，500 个 SKU 对应 500 次请求，每次都遵守图片数、图片大小及 JSON 长度限制；并发量及超时参数须通过真实联调确定。本节以下多产品拆批示例仅说明 AIBJ 接口能力，不表示对方已采用或必须改回批量产品请求：

- 每个产品一张图片且其余限制均满足时，每批最多 100 个，500 个至少 5 批。
- 每个产品三张图片时，每批最多 33 个，500 个至少 16 批；有 CAD 图或大图片时应再减小批次。
- 每批保存独立 Key、产品列表、图片文件名、类型与原始字节；每批成功后即保存对应本地编号，另一批失败不重新提交已成功批次。
- 如选择每个产品独立请求，则 500 个产品对应 500 次请求；并发量及超时参数须通过真实联调确定，当前没有承诺可用吞吐量。

## 幂等机制与异常重试

### Key 范围、保存时间与内容比较

`Idempotency-Key` 只允许 `A-Z a-z 0-9 - . _ :`，去除首尾空白后长度 1—200。建议使用应用前缀加随机 UUID。**当前 Key 在整个创建服务中全局唯一，内部新建报价也共用该范围，并非按应用各自隔离。** 原文「相同应用、相同 Key」不足以描述实际范围，以本节为准。

服务端保存 Key、绑定业务员、请求内容指纹和已创建报价编号；检查的是业务员与内容，不单独检查应用名。同一业务员、相同 Key 与相同内容会复用原报价；不同业务员或不同内容复用该 Key 会返回冲突。不同应用即使绑定同一业务员，也应各用独立前缀并生成全局唯一值。

当前没有配置自动过期时间，也未发现幂等记录的定时清理流程；在记录仍保留且业务员绑定未变化的前提下，成功请求可用原 Key 取回原编号。不能自行假定 24 小时或 7 天后 Key 可复用，也不将当前行为解释为永不清理的服务承诺；正式保留期限及变更通知规则仍待双方约定。更换 Token 字符串且保持同一业务员不改变此匹配方式；改绑业务员后不能按原身份继续重放。

当前内容比较基于解析、去除首尾空白后的产品资料及其顺序，并包含每个产品的图片顺序、图片原文件名、文件 Content-Type 和文件字节摘要；可选 CAD 图也参与比较。multipart 每次生成的分隔符、JSON 缩进及对象属性排列不参与比较。因而 HTTP 客户端自动换分隔符可以安全重试；重新编码或压缩图片、改文件名、改 Content-Type、调整产品或图片顺序均可能变成不同内容而冲突。调用方须保留首次请求实际发送的资料和文件，不在重试时重新生成图片。

重试会再次校验当前凭据、权限和提交资料；成功命中时复用原编号，再读取当前报价资料，不保证响应正文与首次逐字相同，也不会重建已被后续删除或改变的原记录。

### 异常处理

| 情况 | 调用方处理 |
| --- | --- |
| 网络断开、超时、5xx，或无法确认是否提交 | 将该批标为结果待确认；保留原内容与原 Key，退避后重试。数据库可能已经提交，不能换新 Key |
| `409 quote_creation_idempotency_in_progress` | 相同请求尚未完成；等待后以原 Key 和原内容重试，不并行重复提交 |
| `409 quote_creation_idempotency_key_reused` | 暂停自动重试，核对产品、图片、原 Key 及绑定业务员；不能直接换 Key 来掩盖冲突 |
| 400、413、415 的明确校验失败 | 整批未创建。修正后以新的一次提交保存资料和新 Key；仍需保留失败记录用于核对 |
| 401、403，或身份配置类 503 | 修复凭据、权限或绑定配置后再试；不要向终端用户暴露 Token，不靠重复请求恢复权限 |
| HTTP 200 但记录数或对应关系异常 | 原批次保留待核对；先用原 Key 重试或由 AIBJ 核对，不按短缺数量另建报价 |

当前接口未提供批次取消、逐项错误明细或按 Key 独立查询结果的入口。前端应区分「提交中」「已创建」「创建结果待确认」「创建失败」和未来可能接入的「识别完成」，避免把超时显示成确定未创建。

## 错误码

| HTTP | `error` | 含义 |
| --- | --- | --- |
| 401 | `invalid_bearer_token` | 缺少、格式错误或无效的 AIBJ Token |
| 403 | `api_identity_not_allowed` | Token 绑定用户没有新建报价权限 |
| 400 | `multipart_required` | 请求不是 multipart/form-data |
| 400 | `invalid_products` / `invalid_products_json` | 产品列表缺失或格式错误 |
| 400 | `product_fields_required` | 产品必填字段或图片缺失 |
| 400 | `quote_creation_idempotency_key_invalid` | 请求头中的 Key 格式不合法 |
| 400 | `product_cad_images_invalid` | CAD 图片引用缺失或不合法 |
| 400 | `product_image_invalid` / `product_image_type_invalid` / `product_images_required` | 产品图片资料、类型或数量不合法 |
| 400 | `image_too_small` | 图片短边或无法读取尺寸时的文件字节数不满足下限 |
| 400 | `image_too_many` | 图片数量超限 |
| 413 | `image_too_large` / `image_total_too_large` | 单张或总图片大小超限 |
| 415 | `image_type_invalid` | 上传内容不是图片 |
| 409 | `quote_creation_idempotency_key_reused` | 幂等 Key 被不同请求复用 |
| 409 | `quote_creation_idempotency_in_progress` | 相同请求仍在处理中，可稍后重试 |
| 503 | `api_identity_unavailable` | Token 绑定的 union_id 不是有效本地用户 |
| 503 | `public_api_configuration_invalid` | 服务端应用凭据配置格式错误或应用名、Token 重复 |
| 503 | `database_not_configured` | 服务端未配置数据库连接；实际数据库连接故障也可能返回 500 |
| 500 | `local_quote_create_failed` / `internal_server_error` | 创建或后续回读发生服务端错误；不能据此认定数据库一定未提交 |

所有错误响应都可能包含 `requestId`，排查问题时请提供该值，不要提供 Bearer Token。

`invalid_products_json` 同时覆盖 JSON 解析失败、文字超长及产品数组等结构不合法，不一定仅指 JSON 语法。超量 multipart 文本字段或格式损坏也可能由框架返回其他 4xx 错误；调用方应保留 HTTP 状态、错误正文及请求编号，不只识别表中少数错误。

## 联调准备与待确认事项

| 事项 | 当前已知 | 后续动作 |
| --- | --- | --- |
| 地址与凭据 | 正式地址已补充，入口可达；本轮未配置专用 Token | 确认应用名称及绑定业务员，在双方后端私密配置中完成凭据交付后进行真实创建联调 |
| 人员归属 | 已确认采用固定绑定方案 | 具体业务员待确认；若改为按提交人归属，先另行确认方案及服务端校验 |
| 上传与文字限制 | 当前数值和边界已写明 | Jewelry AI 在提交前执行对应校验，规范名称及图片格式用样本联调 |
| 产品结果对应 | AIBJ 没有调用方标识回传；对方反馈已实施单 SKU 独立请求 | 联调核对单次恰好返回一条有效编号；空、多条及不确定结果不补建。稳定标识回传及严格图片引用校验仍为待确认增强项 |
| 批量失败 | AIBJ 单请求整批事务；对方按单 SKU 分别请求 | 验证500个 SKU 的逐项状态、中途失败恢复及新旧入口防重复，禁止重建已成功项 |
| 幂等记录 | 当前无自动过期，Key 全局唯一 | 约定正式保存期限及 Key 策略；用原 Key 验证超时重试、改图冲突与分隔符变化 |
| 后续结果 | 200 只代表已创建；应用 Token 无状态查询或回调 | 若只需要新建并保存编号，使用现有 POST；需要识别、最终报价或同步结果时另行确定查询或回调协议 |

2026-11-12反馈中的「拟从 Browser Agent 改为后端直接提交」已由2026-11-13对方报告的「接入代码完成，尚未部署」更新；旧浏览器导入与 Excel 历史记录继续保留。对方此前称已安装 HTTPX，无须新增调用依赖。本轮无法读取对方仓库，代码完成及各项验证均按反馈记录，不能代替部署、迁移执行或真实创建联调。

真实联调至少验证：单产品及多产品创建、三图和 CAD 对应、超限拒绝、一个产品不合法时整批不创建、原 Key 重试不重复、改图片或文件名冲突、仅更换 multipart 分隔符可重试、500 个 SKU 分批及中途失败恢复、返回异常时不猜配，以及创建成功但识别或同步未完成时的页面状态。测试资料与清理方式须在实际联调前明确。
