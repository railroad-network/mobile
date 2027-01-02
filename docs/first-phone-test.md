# First test on real phones

One pass through the app on real hardware, before a pilot. It is written for
somebody who did not build the app. Nothing here has been run on a phone yet:
what each step should show was worked out from the app and station code. Where
the phone does something else, that is a finding, so write it down.

Use play money and a station you will delete afterwards. Never put a real
community's wallet, station or passphrase into this test.

## You need

- Three Android phones (arm64, about 2017 or newer), called **A**, **B** and
  **C** below. Make **C** a Samsung or a Motorola. With two phones, skip the
  steps marked **(needs C)**.
- A Linux or macOS computer that holds no other station, for the **station**.
  The person at it is the **operator**. One person can be the operator and hold
  the phones.
- One Wi-Fi network for the computer and the phones. Phones on a guest network
  often cannot see each other.
- The app's APK from the project owner: a release build, signed. A debug build
  does not run on its own.
- For restore by recovery circle only: a fourth phone.

## Before the day (not counted in the two hours)

1. Operator: build and install the station from the `main` branch of the
   [station repository](https://github.com/railroad-network/station), following
   Part 1 of its
   [setup guide](https://github.com/railroad-network/station/blob/main/docs/community-setup.md).
2. Operator: after `station init`, change the two numbers in the `[settlement]`
   section of `config.toml` so payments settle during the test. Do not add a
   second section. The station warns at start that the windows are short; that
   is expected on a test station and must never be done on a real one.

   ```toml
   [settlement]
   tier1_window_seconds = 900    # 15 minutes
   tier2_window_seconds = 1200
   ```

3. Operator: `station run`, and in another shell check `rrn whoami` prints an
   `rrn1…` address. Keep the computer awake.
4. Write down: the station commit, the app's version (Settings shows it), and
   each phone's model and Android version.

## The two hours

The times are a guess for a person doing this the first time.

| Part | Time | Can be skipped the first time |
| --- | --- | --- |
| 1. Install and create wallets | 10 min | |
| 2. Pair | 10 min | |
| 3. Sign the founding charter | 10 min | replacing it |
| 4. Back up | 5 min | recovery circle |
| 5. Pay, confirm, settle | 15 min | request, station off |
| 6. Contest and judge | 15 min | appeal |
| 7. Propose and vote | 10 min | |
| 8. Emergencies | not written | |
| 9. Market | 15 min | vouching |
| 10. Lose and restore a phone | 15 min | screen-lock removal |
| 11. Notifications with the app closed | 10 min, plus up to 45 min waiting | |

Start 11.1 and 11.2 before part 9, so the waiting happens while you work.

If anything fails, on that phone open **Settings → Diagnostics**, copy the
report, and keep it with your note. Read it before you send it on.

## 1. Install and create wallets

1.1. On each phone, open the APK. Allow "install unknown apps" for the app you
opened it from, and tap **Install**.
**See:** the app opens on a welcome screen with **Create my wallet**.
**Fail:** it will not install, or closes on opening.

1.2. Tap **Create my wallet**. Enter a passphrase of at least 12 characters
twice and write it down. On the next screen turn the fingerprint lock on for
**C** and leave it off on **A** and **B**.
**See:** after a few seconds, your address (`rrn1…`).
**Fail:** it hangs for more than a minute, or shows "Something went wrong".

1.3. On the last screen tap **Join your community**.

## 2. Pair

2.1. On the phone, pick the station in the list. If none appears within half a
minute, tap **Add by address** and type the computer's IP address and port
7500.
**See:** the station. **Fail:** neither way reaches it. Note whether only the
list failed.

2.2. Enter your wallet passphrase.
**See:** "Check the code" with a code like `XXXXX-XXXXX`.

2.3. Operator: `station pair-mobile`. Read both codes aloud. Only if they
match: `station pair-mobile <phone's address> --code <code on the phone>`.
Then on the phone tap **Codes match — pair**.
**See:** "You're all set". Home shows a balance of 0.00.
**Fail:** the codes differ, or the phone refuses after the operator confirmed.

2.4. Do this for all three phones, then `station list-mobiles`.
**See:** three addresses.

2.5. On **A**, switch to another app and back.
**See:** the lock screen, and after your passphrase, the app again.

## 3. Sign the founding charter

3.1. Operator, with each address from `station list-mobiles` and the station's
own from `rrn whoami`:

```sh
rrn governance charter-begin \
  --community-id first-test \
  --principle "Mutual aid before profit" \
  --right "Any member may contest a transaction" \
  --founder <station address> \
  --founder <A> --founder <B> --founder <C>
```

The station signs as one founder, which gives the jury in part 6 a second
member. Two more signatures publish the charter.

3.2. On **A**: **Community → Charter & proposals → Sign the founding charter**.
Compare the long hash on screen with `rrn governance charter-status`, then sign.
**See:** the principle and right you typed, the time it was written, the same
hash, and after signing "Your signature is in".
**Fail:** the hash differs, or the text is not what was typed.

3.3. *(Skip the first time.)* Before a second phone signs, operator: run the
same command again with a changed principle and `--replace`. On **A**:
**See:** "The charter changed while you were reading it"; **Read the new
version** asks for your signature again. Sign it.

3.4. Sign on **B**.
**See:** "Charter ratified" on **B**, and on **A** and **C** within half a
minute of opening the screen.

## 4. Back up

4.1. On **C**: **Settings → Export wallet**, enter the passphrase, **Export**,
**Copy to clipboard**. Paste the text into a note on a computer and save it.
**See:** a warning that anyone with the file and passphrase is you.
**Fail:** nothing to copy, or the paste is empty.

4.2. *(Skip unless you have a fourth phone.)* Create and pair it. On **C**:
**Settings → Social recovery**, add the three other phones by scanning their
address (on each: Home → **Request**), and hand each its piece. Each holder:
**Settings → Shards you hold → Scan a shard → Keep this piece**.
**See:** three pieces held, and **C** says recovery is set up.

## 5. Pay, confirm, settle

5.1. On **B**: Home → **Request** shows B's address code.
On **A**: **Send**, **Scan a QR code** of B's, **Continue**, amount `3.00`, a
note, **Review payment**.
**See:** B's whole address, the note, and what your balance will be after.

5.2. Before signing, switch to another app, come back and unlock, and open
**Send**.
**See:** the lock screen says your typing is kept; Send still holds the
address, amount and note. **Fail:** it is gone.

5.3. **Sign & propose**.
**See:** "Payment proposed". **A**'s Home shows 3.00 **waiting to go out**.

5.4. On **B**: Home → **To confirm**, open it.
**See:** 3.00 from A's address and A's note. Tap **All good — I received this**.
On both phones, open the payment: a countdown of about 15 minutes, and
**Verified** on the sender's line only.
**Fail:** the amount, name or note differ from what A typed.

5.5. Carry on, and look again after 15 minutes.
**See:** A's balance −3.00, B's +3.00, nothing waiting.
**Fail:** still counting down after 20 minutes, or the two do not add to zero
with C.

5.6. *(Skip the first time.)* Stop the station. On **A**, try to send 1.00.
**See:** it says the station cannot be reached and nothing is sent. Start the
station and press again: the payment goes once.

5.7. *(Skip the first time.)* On **A**, try to send 30.00.
**See:** it is refused, naming the lowest balance allowed (−20.00 by default).

## 6. Contest and judge

6.1. **A** sends **B** 2.00 and **B** confirms it. Within 15 minutes, on **A**
open it and tap **Something wrong? Raise a dispute**. Type a reason.
**See:** above the box, "You are disputing the signed payment of 2.00 to" B's
address. Raise it. The payment now says disputed and does not settle.

6.2. On **B**, open the payment, **View dispute**, write a response, **File
response**.
**See:** both sides' words, each attributed to the right person.

6.3. **(needs C)** On **C**'s Home, wait up to a minute (pull down).
**See:** a case waiting for you. Open it: the amount, both addresses, the note,
both statements, and **no name of any other juror**. Pick **Let the payment
stand**, then cast it.
**Fail:** C is not asked, or the amounts or words are wrong.

6.4. **(needs C)** Operator: `rrn dispute list`, then
`rrn dispute rule <id> reject`.
**See:** on **A** and **B**, "Ruled · appeal open".
**Fail:** the station refuses the ruling, or nothing changes. Keep the output
of `rrn dispute show <id>`.

6.5. *(Skip the first time.)* On **A** tap **Appeal to the community**.
**See:** a vote opens; **C** can cast a ballot. It runs for five days, so you
will not see it end.

## 7. Propose and vote

7.1. On **A**: **Community → Charter & proposals → Start a proposal**. Fill
**Title** and **Text**, **Review**, **Sign and send**.
**See:** the proposal, saying how many co-signers it needs.

7.2. On **B** and **C**, open it and **Co-sign this proposal**. If it still
asks for more, operator: `rrn governance list` for the id, then
`rrn governance cosign <id>`.
**See:** it opens for voting.

7.3. On **A**, **B** and **C**, cast a vote.
**See:** "Vote cast", and no second vote offered. The vote closes days later.
**Fail:** a phone cannot vote, or can vote twice.

## 8. Emergencies

*Left for the emergency screens. Their steps go here.*

## 9. Market

9.1. On **B**: **Community → Sell something**. Offer a good for `2.00`,
publish. On **A**, start a listing of your own with **Sell something**, type a
title, switch apps, unlock, and open **Sell something** again.
**See:** B's listing under B's **My listings**; on A the title is still there.
Go back to the first step, press **Cancel**, and start again: it is empty.

9.2. On **A**: **Browse the marketplace**, open B's listing, **Inquire**, write
a message, **Send inquiry**.
**See:** the conversation.

9.3. On **B**: **Community → Inquiries**.
**See:** the conversation marked **New**; after opening it, not marked.
Reply from B.
**See:** on A the same, the other way round.

9.4. On **B**, tap **Accept 2.00**. On **A**, tap **Send 2.00 payment**. On
**B**, confirm it as in 5.4.
**See:** "Payment sent" on A, and the listing's title on the payment.
**Fail:** either phone offers to pay or accept again.

9.5. *(Skip the first time.)* On **A**, **Community → Vouch for someone**, scan
B's address, sign.
**See:** it says the vouch does not count yet, and why.

## 10. Lose and restore a phone

10.1. On **C**: note the balance. Set **Settings → Local nickname** to `test`
and **Save**. Then **Settings → Factory reset**, type `test`, and **Erase this
wallet**.
**See:** the welcome screen.

10.2. Tap **Recover an existing identity**.
**See:** "Could somebody else open your old phone or laptop?" Tap **Yes, or
I'm not sure**: no way to recover is offered. Go back and answer **No**.

10.3. **From an exported wallet**: paste the note from 4.1 and its passphrase,
then set a new passphrase, fingerprint on. Pair again as in part 2.
**See:** the same address as before, and after pairing the same balance and
history. **Fail:** another address, or history missing.

10.4. *(Skip unless you did 4.2.)* Reset again and choose **From my recovery
circle**; collect three holders' answers.
**See:** the same address.

10.5. *(Do on C, the Samsung or Motorola, if time allows.)* With **Require
biometrics to unlock** on, remove the phone's screen lock in Android's
settings and open the app. Try the passphrase.
**See:** either it opens, or "Your phone did not release the wallet" with
**Restore this wallet**. Restore with the export. Before replacing anything it
asks about the other phone. Write down which happened.
**Fail:** no way back in, or the app closes.

## 11. Notifications with the app closed

11.1. On **C**: **Settings → Notifications**, turn on **Sync while the app is
closed**, and allow notifications when asked. In Android's settings for the
app, set **Battery** to **Unrestricted** (the wording varies).

11.2. Close the app on **C** by swiping it from the recent apps. Then on **A**
send **C** 1.00, and send an inquiry about a listing of **C**'s (make one first
if needed).

11.3. Wait, up to 45 minutes. Do not open the app.
**See:** a notification for the payment and one for the inquiry. Each names the
other person by a short address and shows **no note and no message text**. On
the lock screen, a phone set to hide sensitive content hides the details.
**Fail:** nothing after 45 minutes (write down the phone model), the same
notification twice, or words somebody typed on the lock screen.

11.4. Open the app on **C** and deal with both.
**See:** the payment under **To confirm**, the conversation marked **New**.
Nothing is announced for C's own reply.

11.5. *(Skip the first time.)* Block the app's notifications in Android's
settings and open the app.
**See:** **Settings → Notifications** says the phone is blocking them, and its
button leads to the fix.

## Afterwards

Stop the station and delete its data directory. Factory reset each phone.
Send the owner the notes, with the commits and phone models.
