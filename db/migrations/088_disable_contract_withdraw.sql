UPDATE permission_policies
   SET is_published = false
 WHERE workspace = 'contract'
   AND action_key = 'contract.withdraw'
   AND effect = 'allow'
   AND is_published = true;
