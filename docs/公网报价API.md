# 公网报价 API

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
  {"app":"partner-a","token":"替换为至少32位随机值","unionId":"ou_xxx"},
  {"app":"partner-b","token":"另一组不同的随机值","unionId":"ou_yyy"}
]
```

对方系统不应把 Token 放在浏览器代码、前端页面或 URL 查询参数中。Token 泄露后应立即替换对应应用的配置；其他应用 Token 不受影响。

## 创建报价

`POST /api/public/quotes`

请求必须是 `multipart/form-data`，并包含一个 `products` 文本字段。每个产品必须包含描述、材质、款式、客户和至少一张图片；最多 100 个产品。图片字段名由 `imageFields` 引用。

请求头：

```http
Authorization: Bearer <AIBJ_API_TOKEN>
Idempotency-Key: partner-a-20261102-0001
Content-Type: multipart/form-data
```

`Idempotency-Key` 建议必填。相同应用、相同 Key 和相同请求内容重试会返回同一批报价；同一 Key 配合不同内容会返回 `409 quote_creation_idempotency_key_reused`。Key 仅允许 `A-Z a-z 0-9 - . _ :`，最多 200 个字符。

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
curl -X POST "https://你的公网域名/api/public/quotes" \
  -H "Authorization: Bearer <AIBJ_API_TOKEN>" \
  -H "Idempotency-Key: partner-a-20261102-0001" \
  -F 'products=[{"description":"星星戒指","material":"S925","style":"戒指","customer":"客户A","sku":"SKU-001","imageFields":["image_1"]}]' \
  -F 'image_1=@./star-ring.jpg;type=image/jpeg'
```

成功响应 `200`：

```json
{
  "app": "partner-a",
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

报价先写入 AIBJ 本地 PostgreSQL，并进入既有飞书同步队列；外部接口成功只表示本地写入成功，不代表飞书已经同步完成。可使用返回的 `localId` 在 AIBJ 内部追踪记录。

## 错误码

| HTTP | `error` | 含义 |
| --- | --- | --- |
| 401 | `invalid_bearer_token` | 缺少、格式错误或无效的 AIBJ Token |
| 403 | `api_identity_not_allowed` | Token 绑定用户没有新建报价权限 |
| 400 | `multipart_required` | 请求不是 multipart/form-data |
| 400 | `invalid_products` / `invalid_products_json` | 产品列表缺失或格式错误 |
| 400 | `product_fields_required` | 产品必填字段或图片缺失 |
| 400 | `image_too_many` | 图片数量超限 |
| 413 | `image_too_large` / `image_total_too_large` | 单张或总图片大小超限 |
| 415 | `image_type_invalid` | 上传内容不是图片 |
| 409 | `quote_creation_idempotency_key_reused` | 幂等 Key 被不同请求复用 |
| 409 | `quote_creation_idempotency_in_progress` | 相同请求仍在处理中，可稍后重试 |
| 503 | `api_identity_unavailable` | Token 绑定的 union_id 不是有效本地用户 |
| 503 | `database_not_configured` | 服务端数据库不可用或未配置 |

所有错误响应都可能包含 `requestId`，排查问题时请提供该值，不要提供 Bearer Token。
