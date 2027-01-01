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
    'If your old phone or laptop turns up, erase the wallet on it: your station knows your key, not the device, so it would accept the old one again. On a phone that is Settings, then Factory reset. If you can’t unlock the app, erase the whole phone.',
    'Recovery pieces you held for other people don’t come with you, and erasing the old phone destroys its copies. Ask those people to set up their recovery again.',
    'Keep this wallet on one device at a time. To pay while you’re offline, keep it on a laptop instead. Whoever runs your station can help you move it there.',
  ].join('\n\n'),
};
