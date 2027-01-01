export const inquiryCopy = {
  nowSays: (price: string) => `This listing now says ${price}.`,
  askAgain: 'Withdraw and ask again to get it.',
  cannotAskAgain: 'You no longer meet its requirements, so you couldn’t ask again.',
  buyerStanding: 'The buyer’s standing now',
  buyerStandingUnknown: 'Couldn’t read the buyer’s standing.',
  earlyExitFee: (fee: string) =>
    `If you end it early, you pay the provider a ${fee} early-exit fee.`,
};
