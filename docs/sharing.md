# Share one note between agents

**Status: design for [#39](https://github.com/HatcherLabs/HatchAI/issues/39). HatchAI cannot share notes between agents yet.** This page records the behavior agreed in the issue so the implementation has cases to test.

An owner can let one agent read one confirmed note from another agent. The share is a reference to an exact version. The recipient keeps no copy.

The examples use three temporary profiles. A holds the synthetic project note "Atlas Tuesday". B is the recipient. C is another agent of the same owner.

## Review before sharing

The preview shows the exact text and version, the source agent A, the recipient B, the project and the purpose. The owner chooses **Accept** or **Cancel**. Cancel changes nothing.

The preview also says that ending a share stops later reads. It cannot take back text B has already seen.

Accept applies to what the preview showed. If the note changed while the preview was open, show the current text and ask again.

## When B can read

B reads the note only while all of these are true:

- The owner accepted this version for B, this project and this purpose.
- That version is still confirmed and current in A.
- A is available.
- The approval was given in this installation, after any restore.

C never reads it. B reads it from A each time, so nothing appears in B's own memory.

## Acceptance cases

| Case | Expected result |
|---|---|
| Owner accepts "Atlas Tuesday" | B reads "Atlas Tuesday". C reads nothing. |
| Tuesday becomes Wednesday while the preview is open | Accept is refused. The new preview shows Wednesday. |
| Tuesday becomes Wednesday, then Tuesday again, with the first preview still open | Accept is refused, even though the text matches. The version changed, so the owner needs a fresh preview and click. |
| The note is edited after approval | B stops reading, including while the edit awaits confirmation. The owner reviews the new version to share it. |
| The note expires or is forgotten | B stops reading. |
| Owner withdraws the share | B stops reading. Sharing again needs a fresh preview. |
| A is archived or unavailable | B reads nothing. |
| Backup, withdraw, then restore that backup | B reads nothing until the owner approves again. |
| A preview opened before a restore is accepted after it | Accept is refused. |

## Restore

A restored note can keep its ID, version and text, so comparing those three is not enough. Restoring must drop existing approvals and make open previews invalid, as it already does for [device links](agents.md#backup-and-recovery). This is separate from the pause on a restored journal. Resuming the agent must not bring a share back.

## What never moves

Sharing a note moves no connector access, devices, model settings, tools or permissions. The configuration of A, B and C stays the same before, during and after the share.

## Tests for the implementation

Test the real sharing path once it exists, so a failure in HatchAI fails the test. Use three temporary profiles and the real `snapshot` and `restore`. Start with one successful read by B. Without it, a test in which nobody can read would pass. In every case, also check that C reads nothing and that the three configurations are unchanged.

## Left open

- Where approvals and the installation marker are stored.
- Whether archiving and reopening A resumes the share or needs fresh approval.
- What B's conversation shows after a share ends.
