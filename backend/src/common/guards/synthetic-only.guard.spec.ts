import { ForbiddenException } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { AiProviderFactory } from "../../ai/ai-provider.factory";
import type { AiProviderConfig } from "../../ai/entities/ai-provider-config.entity";
import { BackupController } from "../../backup/backup.controller";
import { ImportController } from "../../import/import.controller";
import { MnyImportController } from "../../import/mny/mny-import.controller";
import { SmsIntakeController } from "../../import/sms/sms-intake.controller";
import { XlsxImportController } from "../../import/xlsx-import.controller";
import { McpHttpController } from "../../mcp/mcp-http.controller";
import type { EncryptionService } from "../encryption/encryption.service";
import { SyntheticOnlyGuard } from "./synthetic-only.guard";

afterEach(() => jest.restoreAllMocks());

it.each([
  ImportController,
  MnyImportController,
  SmsIntakeController,
  XlsxImportController,
  McpHttpController,
  BackupController.prototype.mintRestoreUploadTicket,
  BackupController.prototype.restoreBackup,
])("binds the synthetic-only guard to %p", (target) => {
  expect(Reflect.getMetadata(GUARDS_METADATA, target)).toContain(SyntheticOnlyGuard);
});

it("fails closed when the synthetic-only configuration is enabled", () => {
  jest.replaceProperty(process, "env", { ...process.env, SYNTHETIC_ONLY: "true" });
  expect(() => new SyntheticOnlyGuard().canActivate()).toThrow(ForbiddenException);
  const decrypt = jest.fn();
  const factory = new AiProviderFactory({ decrypt } as unknown as EncryptionService);
  expect(() => factory.createProvider({ provider: "openai", apiKeyEnc: "fixture" } as AiProviderConfig)).toThrow(ForbiddenException);
  expect(decrypt).not.toHaveBeenCalled();
});

it("does not change routing when the synthetic-only configuration is off", () => {
  jest.replaceProperty(process, "env", { ...process.env, SYNTHETIC_ONLY: "false" });
  expect(new SyntheticOnlyGuard().canActivate()).toBe(true);
});
