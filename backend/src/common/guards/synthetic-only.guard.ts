import { CanActivate, ForbiddenException, Injectable } from "@nestjs/common";
import { tr } from "../../i18n/translate";

export function assertSyntheticBoundary(): void {
  if (process.env.SYNTHETIC_ONLY === "true") {
    throw new ForbiddenException(
      tr(
        "errors.common.syntheticOnlyRestricted",
        "This action is disabled on the synthetic-only server.",
      ),
    );
  }
}

@Injectable()
export class SyntheticOnlyGuard implements CanActivate {
  canActivate(): boolean {
    assertSyntheticBoundary();
    return true;
  }
}
