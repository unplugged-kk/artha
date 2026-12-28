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
