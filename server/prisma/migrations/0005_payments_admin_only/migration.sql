-- Revenue figures and booking payments are for admins only: Super Admin always,
-- plus roles granted payments:manage.
INSERT IGNORE INTO `Permission` (`id`, `resource`, `action`)
VALUES (CONCAT('perm_payments_manage_', SUBSTRING(REPLACE(UUID(), '-', ''), 1, 8)), 'payments', 'manage');

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionId`)
SELECT r.`id`, p.`id`
FROM `Role` r
JOIN `Permission` p ON p.`resource` = 'payments' AND p.`action` = 'manage'
WHERE r.`name` = 'Admin';
