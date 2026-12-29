import {
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { IdentitiesService } from "./identities.service";
import {
  LEGACY_IDENTITY_ISSUER,
  UserIdentity,
} from "../entities/user-identity.entity";
import { User } from "../../users/entities/user.entity";

let mockManager: { getRepository: jest.Mock };
jest.mock("../../common/db/scoped-db", () => ({
  withScopedDb: jest.fn((_source: unknown, run: (m: typeof mockManager) => unknown) =>
    run(mockManager),
  ),
}));
jest.mock("../../i18n/translate", () => ({
  tr: (_key: string, fallback: string) => fallback,
}));

const serviceWith = (
  identityRepo: Record<string, jest.Mock>,
  userRepo: Record<string, jest.Mock>,
  localAuth = "true",
) => {
  mockManager = {
    getRepository: jest.fn((entity: unknown) =>
      entity === User ? userRepo : identityRepo,
    ),
  };
  return new IdentitiesService(
    {} as never,
    { get: jest.fn().mockReturnValue(localAuth) } as never,
  );
};

const repos = () => ({
  identityRepo: {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn((value: unknown) => Promise.resolve(value)),
    create: jest.fn((value: object) => ({ ...value })),
    exist: jest.fn(),
    delete: jest.fn(),
  },
  userRepo: {
    findOne: jest.fn(),
    findOneOrFail: jest.fn(),
    update: jest.fn(),
  },
});

describe("IdentitiesService", () => {
  it("lists safe identity fields in repository order", async () => {
    const { identityRepo, userRepo } = repos();
    const createdAt = new Date("2026-01-01");
    identityRepo.find.mockResolvedValue([
      { id: "i1", userId: "u", issuer: "issuer", subject: "sub", provider: "github", createdAt, lastLoginAt: null },
    ]);
    const service = serviceWith(identityRepo, userRepo);

    expect(await service.list("u")).toEqual([
      { id: "i1", provider: "github", createdAt, lastLoginAt: null },
    ]);
    expect(identityRepo.find).toHaveBeenCalledWith({
      where: { userId: "u" },
      order: { createdAt: "ASC" },
    });
  });

  it("refuses attach when the user is absent or inactive", async () => {
    const { identityRepo, userRepo } = repos();
    userRepo.findOne.mockResolvedValueOnce(null);
    const service = serviceWith(identityRepo, userRepo);
    await expect(service.attach("u", "iss", "sub")).rejects.toBeInstanceOf(
      NotFoundException,
    );

    userRepo.findOne.mockResolvedValueOnce({ id: "u", isActive: false });
    await expect(service.attach("u", "iss", "sub")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("updates a legacy identity already owned by this user", async () => {
    const { identityRepo, userRepo } = repos();
    const existing = {
      id: "i1",
      userId: "u",
      issuer: LEGACY_IDENTITY_ISSUER,
      subject: "sub",
    };
    userRepo.findOne.mockResolvedValue({ id: "u", isActive: true });
    identityRepo.findOne.mockResolvedValueOnce(existing);
    const service = serviceWith(identityRepo, userRepo);

    expect(await service.attach("u", "issuer", "sub")).toBe("already_linked");
    expect(existing.issuer).toBe("issuer");
    expect(identityRepo.save).toHaveBeenCalledWith(existing);

    const second = repos();
    second.identityRepo.findOne.mockResolvedValueOnce(null);
    second.identityRepo.findOne.mockResolvedValueOnce(null);
    second.userRepo.findOne.mockImplementation((where: { where: { id?: string } }) =>
      Promise.resolve(where.where.id ? { id: "u", isActive: true } : { id: "other" }),
    );
    second.identityRepo.exist.mockResolvedValue(true);
    const linked = serviceWith(second.identityRepo, second.userRepo);
    expect(await linked.attach("u", "issuer", "google-oauth2|123")).toBe(
      "linked",
    );
    expect(second.identityRepo.create).toHaveBeenCalledWith({
      userId: "u",
      issuer: "issuer",
      subject: "google-oauth2|123",
      provider: "google-oauth2",
    });
  });

  it("refuses identities owned by another user, including legacy-column owners", async () => {
    const { identityRepo, userRepo } = repos();
    userRepo.findOne.mockResolvedValue({ id: "u", isActive: true });
    identityRepo.findOne.mockResolvedValueOnce({ userId: "other" });
    const service = serviceWith(identityRepo, userRepo);
    expect(await service.attach("u", "issuer", "sub")).toBe("identity_in_use");

    const legacy = repos();
    legacy.identityRepo.findOne.mockResolvedValueOnce(null);
    legacy.identityRepo.findOne.mockResolvedValueOnce(null);
    legacy.userRepo.findOne.mockImplementation((where: { where: { id?: string } }) =>
      Promise.resolve(where.where.id ? { id: "u", isActive: true } : { id: "other" }),
    );
    legacy.identityRepo.exist.mockResolvedValue(false);
    const serviceLegacy = serviceWith(legacy.identityRepo, legacy.userRepo);
    expect(await serviceLegacy.attach("u", "issuer", "sub")).toBe(
      "identity_in_use",
    );
  });

  it("turns a unique-constraint race into identity_in_use and rethrows other errors", async () => {
    const { identityRepo, userRepo } = repos();
    const service = serviceWith(identityRepo, userRepo);
    const scoped = jest.requireMock("../../common/db/scoped-db").withScopedDb as jest.Mock;
    scoped.mockRejectedValueOnce(Object.assign(new Error("race"), { code: "23505" }));
    expect(await service.attach("u", "issuer", "sub")).toBe("identity_in_use");
    scoped.mockRejectedValueOnce(new Error("boom"));
    await expect(service.attach("u", "issuer", "sub")).rejects.toThrow("boom");
  });

  it("refuses removal of the only sign-in method and honors local-auth policy", async () => {
    const { identityRepo, userRepo } = repos();
    identityRepo.find.mockResolvedValue([{ id: "i1", userId: "u", subject: "sub" }]);
    userRepo.findOneOrFail.mockResolvedValue({ id: "u", passwordHash: null, oidcSubject: null });
    const service = serviceWith(identityRepo, userRepo);
    await expect(service.unlink("u", "i1")).rejects.toBeInstanceOf(ConflictException);

    userRepo.findOneOrFail.mockResolvedValue({ id: "u", passwordHash: "hash", oidcSubject: null });
    const disabled = serviceWith(identityRepo, userRepo, "false");
    await expect(disabled.unlink("u", "i1")).rejects.toBeInstanceOf(ConflictException);
    expect(identityRepo.delete).not.toHaveBeenCalled();
  });

  it("unlinks an identity and clears a matching legacy oidc subject", async () => {
    const { identityRepo, userRepo } = repos();
    identityRepo.find.mockResolvedValue([
      { id: "i1", userId: "u", subject: "sub" },
      { id: "i2", userId: "u", subject: "sub2" },
    ]);
    userRepo.findOneOrFail.mockResolvedValue({ id: "u", passwordHash: null, oidcSubject: "sub" });
    const service = serviceWith(identityRepo, userRepo);

    await service.unlink("u", "i1");
    expect(identityRepo.delete).toHaveBeenCalledWith({ id: "i1", userId: "u" });
    expect(userRepo.update).toHaveBeenCalledWith({ id: "u" }, { oidcSubject: null });

    userRepo.update.mockClear();
    userRepo.findOneOrFail.mockResolvedValue({ id: "u", passwordHash: null, oidcSubject: "other" });
    await service.unlink("u", "i2");
    expect(userRepo.update).not.toHaveBeenCalled();
  });

  it("rethrows non-conflict errors and rejects unknown identity IDs", async () => {
    const { identityRepo, userRepo } = repos();
    identityRepo.find.mockResolvedValue([]);
    const service = serviceWith(identityRepo, userRepo);
    await expect(service.unlink("u", "missing")).rejects.toBeInstanceOf(NotFoundException);
  });
});
