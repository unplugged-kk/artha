import { createRequire } from "node:module";
import { join } from "node:path";
import type { globSync } from "glob";

it("discovers entities through TypeORM's glob dependency", () => {
  const requireFromTypeorm = createRequire(require.resolve("typeorm"));
  const { sync } = requireFromTypeorm("glob") as { sync: typeof globSync };
  const files = sync(join(__dirname, "**/*.entity{.ts,.js}"));

  expect(files).toContain(
    join(__dirname, "accounts/entities/account.entity.ts"),
  );
});

it("includes entity files when collecting coverage", async () => {
  const requireFromIstanbul = createRequire(
    require.resolve("babel-plugin-istanbul/package.json"),
  );
  const TestExclude = requireFromIstanbul("test-exclude") as new (options: {
    cwd: string;
    include: string[];
    extension: string[];
  }) => { globSync(): string[]; glob(): Promise<string[]> };
  const matcher = new TestExclude({
    cwd: join(__dirname, ".."),
    include: ["src/**/*.ts"],
    extension: [".ts"],
  });
  const entity = "src/accounts/entities/account.entity.ts";

  expect(matcher.globSync()).toContain(entity);
  expect(await matcher.glob()).toContain(entity);
});
