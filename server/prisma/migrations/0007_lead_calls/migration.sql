-- When a lead was last called and how many times, so the lead list can show
-- "called" leads the way a phone's call log does.
ALTER TABLE `Lead` ADD COLUMN `lastCalledAt` DATETIME(3) NULL,
    ADD COLUMN `callCount` INTEGER NOT NULL DEFAULT 0;

CREATE INDEX `Lead_lastCalledAt_idx` ON `Lead`(`lastCalledAt`);

-- Backfill from calls already logged on each lead's timeline.
UPDATE `Lead` l
JOIN (
  SELECT `leadId`, MAX(`createdAt`) AS lastAt, COUNT(*) AS n
  FROM `LeadActivity`
  WHERE `type` = 'CALL'
  GROUP BY `leadId`
) c ON c.`leadId` = l.`id`
SET l.`lastCalledAt` = c.lastAt, l.`callCount` = c.n;
