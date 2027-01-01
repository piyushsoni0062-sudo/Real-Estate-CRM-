-- Lead visibility: roles with leads:view_all see every lead; others see only
-- leads assigned to / created by them.
INSERT IGNORE INTO `Permission` (`id`, `resource`, `action`)
VALUES (CONCAT('perm_leads_view_all_', SUBSTRING(REPLACE(UUID(), '-', ''), 1, 8)), 'leads', 'view_all');

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionId`)
SELECT r.`id`, p.`id`
FROM `Role` r
JOIN `Permission` p ON p.`resource` = 'leads' AND p.`action` = 'view_all'
WHERE r.`name` IN ('Admin', 'Manager', 'Marketing', 'Viewer');
