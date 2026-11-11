/** Roles that can follow a production order after its assignment is submitted. */
export function hasProductionFollowerRole(roles: Iterable<string>) {
  const assigned = new Set(roles)
  return assigned.has('order_follower') || assigned.has('design_dev')
}
