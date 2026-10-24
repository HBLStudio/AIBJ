-- 纠正 102 导入时的录入错误：用户原表 2025-11 USD 为 7.1。
-- 仅更正系统导入的错误值；已生成生产单上的汇率/人民币售价快照不回算。
UPDATE currency_exchange_rates
   SET rate_to_rmb = 7.1
 WHERE currency = 'USD'
   AND effective_month = DATE '2025-11-01'
   AND rate_to_rmb = 7.0
   AND created_by IS NULL;
