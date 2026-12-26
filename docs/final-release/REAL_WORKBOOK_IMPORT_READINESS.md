# Real workbook import readiness

**Status: BLOCKED - NO-GO.** The owner's real workbook remains exclusively on the Mac. It was not sought, copied, uploaded or imported as part of this VPS work. Owner approval is required before any real-data import, even if technical gates eventually pass.

## Synthetic evidence and limits

On the earlier candidate `15520e7997086acd13c041beff38e09313f111ac`, a synthetic mixed-account XLSX passed API upload, discovery, mapping, preview and posting. One Chromium journey on a development stack also reviewed and posted it, then skipped the same content with a different filename. Independent SQL checked synthetic balances and transfer legs. Details and artifacts: `E2E_RESULTS.md`. This is not evidence for the current branch's production images, all workbook shapes, error-batch atomicity, mobile or Kiri Desktop.

A synthetic encrypted backup restored to a separate local application/database target, including an attachment. Off-host and production-image recovery remain unverified. The current golden fixture records two financial discrepancies, not their resolution; independent reproduction and correction are release gates.

## Gates before owner approval

- Review and publish a clean, tested source revision with matching production images and migration compatibility.
- Verify the Mac's actual Kiri Desktop runtime, local storage and restart persistence.
- Verify synthetic upload, sheet discovery, mapping, changed-row and duplicate review, preview and explicit confirmation, failed-batch atomicity, and independently reconciled posting in that production configuration.
- Verify encrypted, separately keyed off-host backup and an independent restore, including attachments and relationships.
- Verify private access, authorization, configured RLS and security. Resolve material financial defects and review remaining blockers with the owner.
- Obtain the owner's explicit approval for the first real-data import. The workbook must remain on the Mac and must never be sent to the VPS.
