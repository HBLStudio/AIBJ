# Jewelry AI 项目负责人正式建单技术契约

日期：2026-11-26。适用方：AIBJ 服务端和 Jewelry AI 接入开发。本文是接口技术材料，代码名与接口键用于精确接入。

交付状态：AIBJ 本地实现，未提交、未发布；正式人员授权未配置。隔离验收证据见同日会话记录。本文不表示公网已经具备新版能力。

## 入口与鉴权

| 用途 | 方法与路径 |
| --- | --- |
| 新建单个 SKU 报价 | `POST /api/public/v2/quotes` |
| 新建单个 SKU 不锈钢工费 | `POST /api/public/v2/labor-fee-confirmations/design-dev-orders` |
| 按原 Key 只读核对报价 | `GET /api/public/v2/creation-receipts/quote` |
| 按原 Key 只读核对工费 | `GET /api/public/v2/creation-receipts/labor` |

四个入口都要求服务端 `Authorization: Bearer <专用凭据>` 和 `Idempotency-Key`。应用名由凭据确定，仅 `jewelry-ai` 在本契约授权范围内。Key 必填，去首尾空格后为1至200个英文字母、数字或 `-._:`。应用、业务类型和 Key 共同确定新版请求；新版声明独立保存，不占用旧入口的请求声明。

创建仍采用 multipart。报价保留 `products` 单项 JSON 数组，工费保留 `orders` 单项 JSON 数组。另增加且只允许一个 `context` 文本字段：

```json
{
  "contractVersion": "project-owner-v1",
  "ownerUnionId": "on_verified_project_owner",
  "recordScope": "regular",
  "sourceProjectId": "source-project-example"
}
```

四项全部必填，不接受额外键。人员键须为经核实的飞书 `union_id`，不能提交姓名、`open_id`、内部用户编号或身份摘要；负责人姓名从 AIBJ 已启用人员资料读取。项目编号去首尾空格后1至200字符，仅供溯源，不代表代建授权。上下文文本不超过4,000字符。重复文本字段、未知 multipart 文本字段均拒绝。

旧路径保留原契约；旧报价路径遇到 `context` 明确返回 `versioned_creation_endpoint_required`，旧工费路径同样拒绝未知文本字段。**这只能保证新代码安装后的行为。仅运行旧版本的服务可能仍忽略字段，因此客户端必须固定使用新版路径；遇到404时暂停，禁止降级旧路径。**

## 产品与文件

报价沿用 `description`、`material`、`style`、`customer`、`sku`、`supplierNote`、`imageFields`、`cadImageFields`；每次只允许一项，未知键拒绝。描述、材质、款式、客户、SKU和至少一张产品图必填；其他字段沿用原报价长度与保存规则。

2026-12-02 报价CAD图规则（生效状态以发布记录为准）：新版报价传入非空 `cadImageFields` 时，已获代建授权的项目负责人须在 AIBJ 具有有效的「设计开发」身份。按实际保存为业务员的负责人校验，不按应用凭据绑定人、服务操作人或工费报价员判断。不符合时返回 HTTP 403 `quote_cad_upload_forbidden`，整单不写入，不替换为产品图。未传CAD图的报价沿用原权限；该调整不改变直接新建工费的既有规则。

工费沿用 `origin`、`sku`、`orderType`、`material`、`style`、`productionRequirements`、`customerName`、`businessNote`、`supplierRemark`、`supplier`、`orderQuantity`、`unitPrice`、`gramWeight`、`imageFields`、`cadImageFields`。`origin` 仅支持 `design_dev`，材质仅支持不锈钢；订单类型必填样品或大货；SKU和至少一张产品图必填；数量和单价使用非负数字文本，空值保持原规则，`"0"` 有效。供应商非空时必须在原供应商名册中。

Jewelry AI 沿用既有 ST／HT 到不锈钢工费、其他 SKU 到 S925 报价的选择规则；AIBJ 两个入口不会相互跳转或自动改材质，不扩展旧映射。报价客户、款式等既有必填项仍须由来源提供。

产品和 CAD 引用的文件字段须存在、互不重复；不接受同名重复文件或未引用的多余文件。每请求最多20个文件，单图16 MiB，总计128 MiB，文件须满足既有真实图片校验。CAD可空，产品图不可空。文件名称、类型和内容摘要进入业务指纹，改变图片会改变请求内容。

## 授权与人员来源

保留原 `PUBLIC_QUOTE_API_TOKENS`，新增服务端 `PUBLIC_PROJECT_OWNER_GRANTS`。缺省为空，所有代建请求拒绝，不自动允许全员。配置示意，以下均是假身份占位符，不能直接用于正式配置：

```json
[
  {
    "app": "jewelry-ai",
    "owners": [
      {
        "ownerUnionId": "on_verified_project_owner",
        "laborQuoterUnionId": "on_verified_labor_quoter"
      }
    ]
  }
]
```

同一负责人不能重复配置；工费必须另行配置报价员，不回退接口绑定人员。负责人和工费报价员均须存在且启用。应用绑定账户保留原创建资格检查：报价需要现有业务员建单资格；工费需要设计开发或超管身份和工费建单许可。配置的工费报价员也须具备现有设计开发或超管资格及对应建单许可。负责人无需因此新增报价、审核或其他角色。

业务员保存为项目负责人；工费报价员保存为配置的报价员；采购员继续来自供应商名册；审核人继续由实际流程决定。接口绑定账户只作为 AIBJ 可验证的应用操作身份留痕，不自动填入业务岗位。AIBJ 当前契约不接收 Jewelry AI 点击提交者的人类身份；Jewelry AI 必须自行保留该操作者审计，不能把 AIBJ 服务操作账户解释为实际点击者。

保存事务内在人员锁保护下复核人员和当前许可，声明 Key 前、重放时和提交前均复核；只读回查同样校验当前应用与目标人员授权。正式名单应通过私密渠道逐人核实后配置，本次没有修改真实凭据、人员角色或授权名单。

## 正式范围与历史保护

仅本契约的受信新建根登记正式来源。数据库从独立登记生成并保留来源证明，普通业务正文不能自行携带证明取得豁免；复制正文也不会复制正式资格。报价业务员关联、工费所关联的生产报价及后续明确关联的生产和涨价工费继承来源。

负责人真实为黄彬琳时，此入口新业务仍为正式。该规则只覆盖有可信新建来源的记录；已保存或关联继承的测试标记始终优先，不能转正旧测试。列表、详情、通知及同步草稿使用一致范围；草稿须与锁定的实时来源核对后才认可正式证明。

没有批量更正历史归属、清除历史测试标记、删除或重新创建旧记录。历史错误需另行只读盘点、明确清单和授权。

## 幂等与回执

指纹包含应用、契约版本、项目负责人、正式范围、来源项目、标准化业务内容及文件信息。相同应用、类型和 Key 的完整同请求只返回原记录；更换负责人、项目、业务或图片冲突。非法范围在写入前400拒绝。两条类型的 Key 相互独立，旧入口与新入口也独立；这些独立性不能被客户端用来重建未知结果。

POST 和 GET 的回执均读取实际持久化业务员、正式来源及范围；不回显请求冒充保存结果。报价保留 `localId`、`recordId`、识别信息和 `quote`。工费保留 `orderId`、`entityType`、SKU、材质、状态与图片数量，并返回实际 `quoterUnionId`。公共新增字段如下：

```json
{
  "app": "jewelry-ai",
  "contractVersion": "project-owner-v1",
  "created": 1,
  "records": [
    {
      "localId": "<报价本地编号>",
      "ownerUnionId": "on_verified_project_owner",
      "recordScope": "regular",
      "sourceProjectId": "source-project-example"
    }
  ],
  "requestId": "<排查编号>"
}
```

工费使用 `orderId`，不改成 `localId`。`created` 为返回的记录数量，重放和只读回查也为1，不能用它判断本次是否新增。只读回查不声明 Key、不创建记录；未找到返回404，且只覆盖新版登记。旧版未知请求不能靠新版404认定未建单。

同一人正常同步的兼容人员格式可读取；实际业务员被改派、资料删除、来源或正式范围不再一致时不返回正常成功。数据库提交确认丢失时保留已写文件，不能因为客户端看到错误就删除已提交附件。

## 错误与结果未知

| HTTP | 错误码／情形 | 接入动作 |
| --- | --- | --- |
| 400 | `invalid_creation_context`、`record_scope_not_allowed` | 修正上下文，未新增业务 |
| 400 | `creation_idempotency_key_invalid` | 补齐合法原 Key |
| 400 | `invalid_products_json`、`invalid_orders_json`、`invalid_order_fields`、`unsupported_order_fields`、`product_fields_required`、`image_references_invalid` 等 | 修正产品、工费或文件引用 |
| 401 | `invalid_bearer_token` | 核对服务端凭据 |
| 403 | `owner_identity_not_allowed` | 无目标人员代建授权，禁止默认换人 |
| 403 | `labor_quoter_not_configured`、`api_identity_not_allowed`、`labor_api_identity_not_allowed` | 核对独立报价员配置及既有创建许可 |
| 422 | `owner_identity_unavailable` | 已授权人员不存在或停用；不回退默认账户 |
| 409 | `creation_idempotency_key_reused` | 原 Key 内容冲突，不换 Key 掩盖 |
| 409 | GET 的 `creation_receipt_mismatch`、`creation_receipt_unavailable` | 保存结果与原登记已不一致，保留待核对 |
| 404 | `creation_receipt_not_found` | 新版只读无登记，不调用创建冒充查询 |
| 413／415 | 图片过大／类型不合法 | 修正文件后按首次发送状态办理 |
| 503 | `database_not_configured`、`public_api_configuration_invalid`、`api_identity_unavailable` | 暂停，核对服务或配置 |
| 500 | `public_creation_result_unconfirmed` | 可能已经提交；保留原 Key、正文、文件与路径，先只读核对，禁止另建 |

创建提交后的回查若遇到权限变化、资料变化或读取故障，统一为500结果待确认，不能用403／422等表示“已明确拒绝且零新增”。客户端遇到超时、网络中断、服务器错误或成功回执字段不符，都应视为结果未知。GET 仍按当前权限返回正常拒绝；权限恢复后才可继续核对。

## Jewelry AI 接入清单与上线边界

1. 按开发项目负责人建立经核实的飞书身份映射；缺失、停用或冲突时阻止排队。
2. 不可变快照保存负责人、正式范围、项目编号、新版路径、契约版本、业务与文件和原 Key。
3. 排队、领取及首次发送前核对负责人；尚未发送的旧快照暂停处理，已外发快照不替换、不换 Key。
4. 新版路由未就绪时暂停，不回退旧路径；回执同时核对应用、版本、编号、负责人和正式范围。
5. 旧版成功、未知、未发送请求分别处理，不自动迁移或重建；旧历史资料另列清单。
6. 发布前核实实际负责人名单、独立工费报价员和服务账户许可；本次仅交付配置方式，没有自动授权真实人员。
7. AIBJ 按用户后续明确发布要求执行既有发布SOP。正式环境先只读核对活动版本及配置，真实业务验收使用后续正常提交业务，不制造验收订单。

Jewelry AI 源码不在当前仓库，本轮没有替该平台实现映射、排队或发送控制，也未完成双方公网联调。

## 本地验收与运行前提

新版入口依赖 `db/migrations/133_public_project_owner_creations.sql` 及此前完整迁移，不能只替换路由文件或先打开应用授权。正式安装和切流仍遵守既有发布SOP，本轮没有在正式库安装该迁移。

可复现专项命令：`node scripts/verify-public-project-isolated.mjs`。最终运行退出0，完整迁移、真实创建和只读核对专项15项通过、0失败、0跳过；临时集群停止及清理通过。该命令使用随机端口、独立数据库和不含正式飞书凭据的子进程环境，不加载正式 `.env`。

专项涵盖实际归属、本人负责人正式范围、独立报价员、严格拒绝、并发与重放、当前授权复核、提交确认丢失及附件保护、正常人员同步格式、来源保护、派生与涨价、实际列表详情及通知范围。通知范围验收不向真实人员发送消息；隔离通过不代表公网已发布或真实业务已验收。

完整回归覆盖后台、共享模块与任务程序497文件：3440通过、320专项条件跳过、0失败、0取消。第5批两条图片取消测试在并行批次中超时，原40文件逐个复核后通过，没有修改产品或放宽限时；原并行限时问题未宣称修复，日志保留。命令、结果和限时记录见 `docs/会话与决策记录.md` 的2026-11-26本轮条目及 `output/public-project-final-verification.json`。类型、相关源码代码检查及业务说明术语检查通过。

提交号与发布版本暂无，因为本轮尚未提交或发布。
