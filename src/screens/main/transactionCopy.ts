export const transactionCopy = {
  verified: 'Verified',
  listing: 'Listing, from your station',
  checking: 'Checking…',
  notChecked: 'Not checked',
  confirmedByStation: 'Confirmed, says your station',
  awaiting: 'Awaiting',
  whatWasChecked:
    'This phone checks the sender’s signature on the payment. It can’t check the receiver’s confirmation.',
  noStationLog: 'This app can’t show the station’s log yet.',
  mismatch: 'What your station lists here doesn’t match the signed payment.',
  disputing: (amount: string, direction: 'to' | 'from', address: string) =>
    `You are disputing the signed payment of ${amount} ${direction} ${address}.`,
};
