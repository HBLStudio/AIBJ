import { family, pieces } from "./quote-detail-model";

export function cleanInfo(group: string, value: string, material: string) {
  const aliases: Record<string, string[]> =
    group === "链条明细"
      ? {
          链条名称: ["链条名称"],
          链条规格: ["链条规格", "链条规格(mm)"],
          ...(family(material) === "铜"
            ? { 不足米长度: ["不足米长度", "不足米长度(cm)"] }
            : {}),
        }
      : group === "链条电镀费"
        ? {
            链条名称: ["链条名称"],
            链条规格: ["链条规格", "链条规格(mm)"],
            电镀要求: ["电镀要求"],
            库存SKU: ["库存SKU", "SKU"],
          }
        : group === "倒模电镀费"
          ? {
              规格: ["规格(mm&g)", "规格", "规格(mm)", "倒模规格"],
              电镀要求: ["电镀要求"],
            }
          : group === "焊接费"
            ? { 焊接类型: ["焊接类型"] }
            : group === "利润"
              ? {}
              : group === "其他费"
                ? { 类型: ["类型", "其他类型", "费用类型"] }
                : group === "石位链工费"
                  ? {
                      石头材质: ["石头材质"],
                      石头形状: ["石头形状"],
                      石头等级: ["石头等级", "等级"],
                      品质要求: ["品质要求"],
                      石头尺寸: [
                        "石头尺寸",
                        "石头尺寸(mm)",
                        "石头规格",
                        "规格",
                      ],
                      "长度(inch)": ["长度", "长度(inch)", "长度inch"],
                      石头粒数: [
                        "石头粒数",
                        "石头粒数(pcs)",
                        "石头粒数pcs",
                        "粒数",
                      ],
                      参考数据备注: ["备注", "参考数据备注"],
                    }
                  : group === "镶工费"
                    ? {
                        石头材质: ["石头材质"],
                        石头形状: ["石头形状"],
                        石头等级: ["石头等级", "等级"],
                        石头规格: ["石头规格(mm)", "石头规格", "规格", "石头尺寸"],
                        镶石方式: ["镶石方式"],
                      }
                  : group === "胚底费"
                    ? { 规格: ["规格(g)", "规格", "胚底规格"] }
                  : group === "珍珠费"
                    ? {
                        新库存SKU: ["新库存SKU", "库存SKU", "SKU"],
                        商品名: ["商品名", "珍珠商品名"],
                      }
                  : group === "版费"
                    ? { 规格: ["规格(g&pcs)", "规格", "版费规格"] }
                    : group === "执抛费"
                      ? {
                          品质要求: ["品质要求"],
                          规格: ["规格(mm&g)", "规格", "规格(mm)", "执抛规格"],
                        }
                    : group === "配件明细"
                      ? {
                          配件SKU: ["配件SKU"],
                          配件规格: ["配件规格", "配件规格(mm)"],
                          ...(family(material) === "金"
                            ? { 颜色: ["颜色"] }
                            : {}),
                        }
                      : {
                          石头材质: ["石头材质"],
                          石头形状: ["石头形状"],
                          石头规格: ["石头规格", "规格"],
                          石头等级: ["石头等级", "等级"],
                          石头颜色: ["石头颜色", "颜色"],
                        };
  const matched: Array<[string, string]> = pieces(value).flatMap((piece) => {
    const match = Object.entries(aliases).find(([, names]) =>
      names.some(
        (name) => piece.startsWith(`${name}：`) || piece.startsWith(`${name}:`),
      ),
    );
    return match
      ? [
          [
            match[0],
            piece
              .slice(
                piece.indexOf("：") >= 0
                  ? piece.indexOf("：") + 1
                  : piece.indexOf(":") + 1,
              )
              .trim(),
          ] as [string, string],
        ]
      : [];
  });
  const values = new Map(matched);
  return Object.keys(aliases)
    .flatMap((label) => {
      const value = values.get(label);
      return value ? [`${label}：${value}`] : [];
    })
    .join("；");
}
