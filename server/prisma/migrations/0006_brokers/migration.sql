-- AlterTable
ALTER TABLE `Lead` ADD COLUMN `brokerId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `Broker` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `mobile` VARCHAR(15) NOT NULL,
    `altMobile` VARCHAR(15) NULL,
    `email` VARCHAR(160) NULL,
    `firmName` VARCHAR(160) NULL,
    `city` VARCHAR(80) NULL,
    `area` VARCHAR(160) NULL,
    `reraNo` VARCHAR(60) NULL,
    `commission` VARCHAR(100) NULL,
    `source` VARCHAR(30) NOT NULL DEFAULT 'DIRECT',
    `broughtById` VARCHAR(191) NULL,
    `assignedToId` VARCHAR(191) NULL,
    `status` VARCHAR(30) NOT NULL DEFAULT 'NEW',
    `dealsIn` VARCHAR(300) NULL,
    `notes` TEXT NULL,
    `lastContactAt` DATETIME(3) NULL,
    `nextFollowUpAt` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NULL,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Broker_mobile_idx`(`mobile`),
    INDEX `Broker_status_idx`(`status`),
    INDEX `Broker_assignedToId_idx`(`assignedToId`),
    INDEX `Broker_broughtById_idx`(`broughtById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BrokerActivity` (
    `id` VARCHAR(191) NOT NULL,
    `brokerId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `type` VARCHAR(30) NOT NULL,
    `title` VARCHAR(300) NOT NULL,
    `body` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `BrokerActivity_brokerId_createdAt_idx`(`brokerId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BrokerFollowUp` (
    `id` VARCHAR(191) NOT NULL,
    `brokerId` VARCHAR(191) NOT NULL,
    `assignedToId` VARCHAR(191) NOT NULL,
    `dueAt` DATETIME(3) NOT NULL,
    `note` TEXT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    `outcome` TEXT NULL,
    `doneAt` DATETIME(3) NULL,
    `remindedAt` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `BrokerFollowUp_brokerId_idx`(`brokerId`),
    INDEX `BrokerFollowUp_status_dueAt_idx`(`status`, `dueAt`),
    INDEX `BrokerFollowUp_assignedToId_status_idx`(`assignedToId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_brokerId_fkey` FOREIGN KEY (`brokerId`) REFERENCES `Broker`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Broker` ADD CONSTRAINT `Broker_broughtById_fkey` FOREIGN KEY (`broughtById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Broker` ADD CONSTRAINT `Broker_assignedToId_fkey` FOREIGN KEY (`assignedToId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Broker` ADD CONSTRAINT `Broker_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BrokerActivity` ADD CONSTRAINT `BrokerActivity_brokerId_fkey` FOREIGN KEY (`brokerId`) REFERENCES `Broker`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BrokerActivity` ADD CONSTRAINT `BrokerActivity_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BrokerFollowUp` ADD CONSTRAINT `BrokerFollowUp_brokerId_fkey` FOREIGN KEY (`brokerId`) REFERENCES `Broker`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BrokerFollowUp` ADD CONSTRAINT `BrokerFollowUp_assignedToId_fkey` FOREIGN KEY (`assignedToId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- Lead source for leads that come through a broker.
INSERT IGNORE INTO `LeadSourceOption` (`id`, `name`, `color`, `isSystem`)
VALUES (CONCAT('src_broker_', SUBSTRING(REPLACE(UUID(), '-', ''), 1, 8)), 'Broker', '#B45309', false);
