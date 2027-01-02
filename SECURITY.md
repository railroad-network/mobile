# Security Policy

## Supported Versions

**None.** Railroad Network mobile is pre-release, research-stage software. The
client is feature-complete for a single-community pilot and has had an internal
AI-assisted security review (see
[Audit status](README.md#audit-status)), but no independent professional
audit. No release has been published. A signed APK, once there is one, is for
pilots with play stakes, and nothing here should be used to hold, transfer, or
represent anything of real value.

## Reporting a Vulnerability

If you believe you've found a security vulnerability in this app, in the
[`station`](https://github.com/railroad-network/station) daemon it pairs with,
or in the documentation site, please **do not open a public GitHub issue, pull
request, or discussion**. Instead, email:

**security@railroad-network.org**

Please include:

- A description of the vulnerability and its potential impact
- Steps to reproduce, or a proof of concept if available
- The commit hash or app version you tested against, and the phone model if
  it matters

### What to expect

- We aim to acknowledge reports within **5 business days**.
- We will work with you to understand and confirm the issue, and will let you
  know our intended timeline for a fix.
- Please give us a reasonable amount of time to address the issue before any
  public disclosure.

### What is already public

Every audit report is published, and the threat model states plainly what is
*not* mitigated:

- [`docs/security/audit-2026-10.md`](docs/security/audit-2026-10.md): the
  October 2026 review of this client (one High finding, fixed 2026-10-12;
  some lower findings partly fixed), with a dated update as each fix lands.
- [`docs/security/audit-2026-08.md`](docs/security/audit-2026-08.md): the
  August 2026 review of this client.
- The station repo's
  [threat model](https://github.com/railroad-network/station/blob/main/docs/threat-model.md),
  whose **Mobile client** section and **Known limitations** cover the phone:
  no forward secrecy on the sealed channel, a TOFU pairing bond secured by a
  commit-then-reveal handshake and a 10-character code the operator checks, and
  the opt-in background-sync credential being a full-power signing wallet.
  Channel replies are bound to the request they answer.

A confirmation, juror verdict, escalation ballot, vote or co-sign is signed only
over a record the phone has verified. The phone fetches the signed bytes, the
Rust core recomputes the id and checks the author's signature, and the screen
shows the decoded fields. Raising a dispute, responding to one and opening an
escalation still commit to a transaction id whose meaning comes from the
station's reply, and so does asking for a new jury on an equivocation case whose
evidence the station keeps from the member (ADR-0044); for those four, a member
trusts their station operator at signing time. Each side's words in a dispute
are shown only after the core has checked their signature and payment and their
author is a party to it. Who raised the dispute, the jury's counts and the
community's vote are the station's word.

Which of two secure-store slots holds the wallet records whether the biometric
lock is on, and a change of lock writes the other slot and reads it back
before it removes the old copy. Removing the phone's screen lock while the
biometric lock is on still leaves that phone unable to open the wallet, and
the app says so where the lock is turned on. Such a phone's lock screen then
offers a restore from an export or the recovery circle, which needs no
passphrase for the old wallet: it replaces the stored wallet only once the new
one has been written and read back. It shows nothing stored, and stops where the
records on the phone name a different identity, but anyone holding the phone can
confirm past that and then see the nicknames and the list of held pieces that
stay behind. Two gaps remain on iOS. Rewriting
an entry deletes it before adding it, so during a passphrase change an app
that is killed, or a write the phone then refuses, can lose the stored wallet.
And iOS does not report whether a wallet stored by an earlier build was
locked: it stays where it is until a change, the Settings switch reads off for
it, and a passphrase change stores it without the lock.

Background sync is off by default. Turning it on keeps a second copy of the
signing key in the secure store that opens with neither the passphrase nor the
biometric lock, and the app says so beside the switch. iOS releases that copy
only while the phone is unlocked. Android has no such limit here, so there it
opens while the phone is locked too. The copy is removed when
background sync is turned off, on factory reset, when the last station is
unpaired, when a restore puts another identity on the phone, and by a
background wake that finds the switch off or no station. A factory reset deletes
it first and the wallet last, so a reset that stops early still shows the wallet
and can be repeated.

Thank you for helping keep Railroad Network and its users safe.
