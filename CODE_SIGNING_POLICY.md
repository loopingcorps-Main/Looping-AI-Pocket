# Code signing policy

Status: preparation for signing-provider onboarding. No signing-service endorsement, certificate or approval has been obtained. Source-only release candidate; Windows portable launcher signature and native acceptance remain pending.

## Proposed roles

- Authors/committers: project maintainer account(s), to be identified and confirmed by the owner before release.
- Reviewers: approved project member(s) who review changes before merging.
- Approvers: authorized project owner or designated release approver who reviews each signing request.
- All repository and signing-service participants must enable MFA and protect credentials. Signing requests must originate from an approved hosted build bound to the reviewed revision. Put tokens in a protected environment only after enrollment; never commit or share them.

Restrict artifact configuration to the project's own native launcher. Electron and upstream PE files are separate third-party components. Do not request third-party signatures until provider permission or upstream signed artifacts are established. The full package is still blocked without trusted runtime coverage. Preserve valid third-party signatures and check every final binary and timestamp, reverify ASAR integrity and run native tests.

No public claim of SignPath Foundation certificate provision may be made until that service accepts the project. Upon acceptance, update this page and download/release pages with the provider-required attribution, confirmed role memberships and privacy link.

[Privacy policy](PRIVACY.md) · [SignPath Foundation conditions](https://signpath.org/terms)

