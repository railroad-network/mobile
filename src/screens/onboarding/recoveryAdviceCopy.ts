export const recoveryAdviceCopy = {
  question: 'Could somebody else open your old phone or laptop?',
  stolen:
    'If it was stolen, or lost and somebody may have found it, ask whoever runs your station to unpair it now, before anything else.',
  countsAsYes:
    'The answer is yes if they may know or guess your passphrase, if the app or wallet was open when it was taken, if “Sync while the app is closed” was on and they could get past its lock or break into it, or if you’re not sure.',
  nobody: 'No, nobody else can open it',
  somebody: 'Yes, or I’m not sure',
  doNot: 'Don’t bring this identity back',
  whyNot: 'They would have the same key as you, and your station would accept both.',
  whatToDo:
    'Ask whoever runs your station to unpair the old one and to retire your old key. Then create a new wallet, pair it, and ask an established member to vouch for you.',
  whatStays:
    'Your balance and any debt stay with the old key, so tell people to stop paying your old address. If you held recovery pieces for other people, ask them to set up their recovery again.',
  back: 'Back to the question',
  afterRecovery: [
    'Pair this phone with your station. Your balance and history come back once you’re paired.',
    'If your old phone or laptop turns up, erase the wallet on it: your station knows your key, not the device, so it would accept the old one again.',
    'Before you erase it, ask the people whose recovery pieces you hold there to set up their recovery again, and help anyone who is recovering now. Those pieces don’t come with you. From a laptop, also send anything it signed and never sent, or ask whoever runs your station.',
    'On a phone, open this app’s Settings, then Factory reset. If you can’t unlock the app, uninstall it, or on an iPhone erase the whole phone. If you can’t unlock the phone, erase the whole phone. For a laptop, ask whoever runs your station.',
    'Keep this wallet on one device at a time. To pay while you’re offline, keep it on a laptop instead. Whoever runs your station can help you move it there.',
  ].join('\n\n'),
};

export const forgottenPassphrase =
  'Nobody can look up a forgotten passphrase. To get your identity back you would need your recovery circle, or a wallet export whose passphrase you remember.';
