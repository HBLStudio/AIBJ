/** Local active followers, plus the current administrator or enabled design developer. */
export function productionHandlerEligibilitySql(actorParameter: string) {
  return `u.is_active = true AND u.feishu_union_id IS NOT NULL AND u.feishu_union_id NOT LIKE 'ou_%' AND (
    EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
      WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'order_follower')
    OR (u.feishu_union_id = ${actorParameter} AND EXISTS (
      SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
      WHERE ra.user_id = u.id AND ra.is_active = true
        AND (r.code = 'super_admin' OR (r.code = 'design_dev' AND u.gray_enabled = true))))
  )`
}
