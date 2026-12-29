# Production image report

Status: **BLOCKED**. No production image has been built and browser-tested from a clean, reviewed `release/artha-private-v1` revision with matching immutable image digests. The current local candidate `e5c88944c93d2fae40ba05c853dd947b1769dc66` is unpushed; the working tree has further uncommitted quality and documentation changes.

The running synthetic stacks use development-target images from the older `15520e7997086acd13c041beff38e09313f111ac` baseline. Local frontend and backend production builds passed on a previous working tree, but they are not evidence of production containers from the current candidate. Schema replay passed separately; upgrade from representative older databases, RLS configuration, runtime role, startup security, image provenance, browser journeys and restart/recovery on production images remain unverified.

Do not substitute mutable tags, a dirty checkout or the running development stacks for source-matched, digest-pinned release artifacts. See `VPS_DEVELOPMENT_INVENTORY.md` and `LOCAL_KIRI_DEPLOYMENT.md`.
