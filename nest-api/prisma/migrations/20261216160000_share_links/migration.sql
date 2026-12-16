-- Share links (TRE-170): one file, several files or a directory, handed to
-- somebody with no account, publicly or behind a bcrypt-hashed password, until
-- an expiry the issuer chose. The id is the random token in the URL.
--
-- Cascades from both the account and the host: a link to a host that no longer
-- exists grants nothing, and the audit rows of its uses outlive it anyway.

-- CreateTable
CREATE TABLE `ShareLinks` (
    `id` VARCHAR(32) NOT NULL,
    `userId` CHAR(36) NOT NULL,
    `hostId` CHAR(36) NOT NULL,
    `paths` JSON NOT NULL,
    `filename` VARCHAR(255) NOT NULL,
    `kind` VARCHAR(8) NOT NULL,
    `passwordHash` VARCHAR(255) NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `revokedAt` DATETIME(3) NULL,
    `downloads` INTEGER NOT NULL DEFAULT 0,
    `lastUsedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ShareLinks_userId_createdAt_idx`(`userId`, `createdAt` DESC),
    INDEX `ShareLinks_hostId_idx`(`hostId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ShareLinks` ADD CONSTRAINT `ShareLinks_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `Users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShareLinks` ADD CONSTRAINT `ShareLinks_hostId_fkey` FOREIGN KEY (`hostId`) REFERENCES `Hosts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
