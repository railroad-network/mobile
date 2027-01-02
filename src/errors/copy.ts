import {dayAndTime, deadlineLabel, formatCommons} from '../ledger/format';
import type {ClockRefusal} from '../network/stationTime';
import type {StationRefusal} from '../network/stationHttp';
import type {RecordUnverifiedReason} from '../wallet/verifiedRecord';
import type {Outcome} from './failure';
import type {STATION_REASONS} from './stationReasons';

export const COULD_NOT = {
  load: 'Couldn’t load this.',
  'split-key': 'Couldn’t split your key.',
  'create-wallet': 'Couldn’t create your wallet.',
  'restore-wallet': 'Couldn’t restore your wallet.',
  'open-wallet': 'Couldn’t open the wallet on this phone.',
  search: 'Couldn’t search the network.',
  pay: 'Couldn’t send.',
  confirm: 'Couldn’t confirm.',
  vouch: 'Couldn’t vouch.',
  'raise-dispute': 'Couldn’t raise the dispute.',
  respond: 'Couldn’t file your response.',
  verdict: 'Couldn’t cast your verdict.',
  escalate: 'Couldn’t escalate.',
  'community-ballot': 'Couldn’t cast your ballot.',
  'case-ballot': 'Couldn’t cast your ballot.',
  reseat: 'Couldn’t ask for a new jury.',
  cosign: 'Couldn’t co-sign.',
  vote: 'Couldn’t vote.',
  'sign-charter': 'Couldn’t sign the charter.',
  propose: 'Couldn’t send your proposal.',
  'declare-emergency': 'Couldn’t ask for the emergency.',
  'sign-emergency': 'Couldn’t sign the request.',
  'end-emergency': 'Couldn’t ask to end it.',
  'publish-listing': 'Couldn’t publish the listing.',
  'edit-listing': 'Couldn’t save your changes.',
  'close-listing': 'Couldn’t close the listing.',
  inquire: 'Couldn’t send your inquiry.',
  message: 'Couldn’t send your message.',
  accept: 'Couldn’t accept.',
  decline: 'Couldn’t decline.',
  'create-contract': 'Couldn’t set up the contract.',
  'end-contract': 'Couldn’t end the contract.',
  'take-back': 'Couldn’t take back your yes.',
} as const;

export type Action = keyof typeof COULD_NOT;

export type ReasonCode = (typeof STATION_REASONS)['reasons'][number]['reason'];

type Params = Readonly<Record<string, unknown>>;

type Sentence = string | ((params: Params, retryAt?: number) => string | undefined);

function moment(params: Params, name: string): string | undefined {
  const at = params[name];
  return Number.isSafeInteger(at) ? deadlineLabel(at as number) : undefined;
}

function commons(params: Params, name: string): string | undefined {
  const centi = params[name];
  return Number.isSafeInteger(centi)
    ? formatCommons(centi as number)
    : undefined;
}

export const MESSAGE_TOO_LONG = 'Your message is too long. Shorten it.';
export const DISPUTE_TEXT_TOO_LONG =
  'Your text is too long. Shorten it and send it again.';
export const SEARCH_TOO_LONG = 'Your search is too long. Use fewer words.';

export const STATION_SENTENCES: Record<ReasonCode, Sentence | 'general'> = {
  'station.internal': 'Your station had a problem. Tell whoever runs it.',
  'station.read_only':
    'This station only shows records. Connect to your community’s main station to send this.',
  'station.listing_not_on_offer': 'This listing is no longer on offer.',
  'station.money_only':
    'Your station paired this phone for its money only: you can see your balance and payments and pay out what you hold.',
  // The time the station names is in its sealed reply, and said from there.
  'station.clock_skew': 'general',
  'station.member_ended':
    'A membership this needs has ended, so it can’t be done. Ask whoever runs your station.',
  'station.confirmation_needs_standing':
    'Confirming a payment this large needs Member standing. Build your standing first.',
  'station.charter_already_published':
    'The charter already has enough signatures.',
  'station.own_ledger_only': 'You can only see your own balance and payments.',
  'station.write_allowance_exhausted': (_, retryAt) => {
    const when = retryAt === undefined ? 'later' : `after ${deadlineLabel(retryAt)}`;
    return `You have sent your station as much as it takes from one member for now. Try again ${when}. You can still confirm, dispute and vote.`;
  },
  'ledger.bad_nonce': 'This arrived out of order. Try again.',
  'ledger.expired':
    'This request has expired. Ask the sender to make it again.',
  'ledger.tier_not_supported': 'This amount is too large for one payment.',
  'ledger.debt_floor_exceeded': params => {
    const projected = commons(params, 'projected_centi');
    const floor = commons(params, 'floor_centi');
    return projected === undefined || floor === undefined
      ? undefined
      : `This would take your balance to ${projected}, below the lowest allowed, ${floor}.`;
  },
  'ledger.not_enrolled':
    'You’re not enrolled in this community, so you can only spend what you hold. Ask whoever runs your station.',
  'ledger.already_confirmed': 'This has already been accepted.',
  'ledger.no_longer_open':
    'This payment is no longer waiting for an answer. It was settled, cancelled or disputed.',
  'ledger.payment_not_taken_back':
    'You can’t take back a payment. Ask the other person to say no, or wait for it to expire.',
  'ledger.not_confirmed': 'This payment can’t be disputed now.',
  'ledger.not_disputed': 'This dispute is no longer open.',
  'ledger.dispute_window_closed':
    'The time to dispute this payment has passed.',
  'ledger.dispute_reason_too_long': DISPUTE_TEXT_TOO_LONG,
  'ledger.already_responded': 'You’ve already responded to this dispute.',
  'ledger.invalid_certificate_cap': 'general',
  'ledger.too_many_certificates': 'general',
  'dispute.not_disputed':
    'There’s no open dispute here for you. It may be over, or your part in it may have ended.',
  'dispute.not_seated':
    'You haven’t been called to this case, or its jury is already complete.',
  'dispute.window_closed': 'The time for this has passed.',
  'dispute.already_voted': 'You’ve already voted.',
  'dispute.not_escalatable': 'This dispute can’t be escalated right now.',
  'dispute.ruled_for_you':
    'The jury ruled your way, so only the other side can appeal.',
  'dispute.too_few_voters':
    'Too few members can vote to change anything, so no vote was opened.',
  'dispute.already_escalated':
    'This dispute has already gone to the community.',
  'dispute.voter_not_established':
    'Only members who were established when this went to the community can vote.',
  'dispute.not_reseatable': 'This case can’t get a new jury right now.',
  'dispute.subject_cannot_reseat':
    'You can’t ask for a new jury on your own case.',
  'dispute.requester_not_established':
    'Only established members can ask for a new jury.',
  'marketplace.search_text_too_long': SEARCH_TOO_LONG,
  'marketplace.listing.title_too_long': 'The title is too long. Shorten it.',
  'marketplace.listing.description_too_long':
    'The description is too long. Shorten it.',
  'marketplace.lifecycle.already_created':
    'You’ve already published this listing.',
  'marketplace.lifecycle.already_closed': 'This listing is already closed.',
  'marketplace.inquiry.message_too_long': MESSAGE_TOO_LONG,
  'marketplace.inquiry.already_opened': 'You’ve already sent this inquiry.',
  'marketplace.inquiry.already_closed': 'This conversation is already closed.',
  'marketplace.inquiry.agreed_not_buyers_offer':
    'The buyer’s offer has changed. Check it and try again.',
  'marketplace.inquiry.already_signed_up':
    'The buyer has already signed up, so this yes can’t be taken back.',
  'marketplace.contract.agreement_lapsed':
    'The time to sign up has passed. Ask the seller again.',
  'marketplace.contract.amount_out_of_range': params => {
    const max = commons(params, 'max_centi');
    return max === undefined
      ? undefined
      : `A recurring service can charge at most ${max} each time. Agree a lower price.`;
  },
  'marketplace.contract.already_contracted':
    'This agreement already has a contract.',
  'marketplace.contract.already_terminated': 'This contract is already ending.',
  'governance.proposal.author_not_established':
    'Only members who can vote here can start a proposal.',
  'governance.proposal.already_proposed': 'This has already been proposed.',
  'governance.proposal.too_many_open': ({open}) =>
    Number.isSafeInteger(open)
      ? `You already have ${open} proposals open. Wait for one to close.`
      : undefined,
  'governance.proposal.title_too_long': 'The title is too long. Shorten it.',
  'governance.proposal.body_too_long': 'The text is too long. Shorten it.',
  'governance.proposal.scope_too_long': '“Applies to” is too long. Shorten it.',
  'governance.proposal.amendment_out_of_date':
    'The charter has changed since this was written. Start again from the new one.',
  'governance.proposal.charter_frozen': 'The charter can’t be changed during an emergency.',
  'governance.proposal.no_emergency':
    'No emergency is in force, so this can’t be decided faster. You can send it again once one is.',
  'governance.proposal.measure_too_long': params => {
    const at = moment(params, 'max_at');
    return at === undefined ? undefined : `This measure lasts too long. Choose an end no later than ${at}.`;
  },
  'governance.proposal.measure_ends_before_vote': params => {
    const at = moment(params, 'voting_ends_at');
    return at === undefined
      ? undefined
      : `This measure would end before its vote does. Choose an end after ${at}.`;
  },
  'governance.proposal.author_cannot_cosign': 'Others must co-sign your proposal.',
  'governance.emergency.already_cosigned': 'You’ve already signed this.',
  'governance.emergency.already_activated': 'The emergency is already in force.',
  'governance.emergency.declaration_expired':
    'Too few people signed in 7 days. Someone can ask again.',
  'governance.emergency.declaration_dead':
    'This can’t take effect. Emergencies have run too long lately.',
  'governance.emergency.too_many_waiting': ({open}) =>
    Number.isSafeInteger(open) ? `You already have ${open} requests waiting.` : undefined,
  'governance.proposal.window_closed':
    'Co-signing on this proposal has closed.',
  'governance.proposal.cosigner_not_established':
    'Only members who were established when this proposal opened can co-sign.',
  'governance.proposal.already_cosigned':
    'You’ve already co-signed this proposal.',
  'governance.vote.outside_voting_window':
    'Voting on this proposal has closed.',
  'governance.vote.voter_not_established':
    'Only members who were established when the voter list for this proposal was fixed can vote.',
  'governance.vote.already_voted': 'You’ve already voted on this proposal.',
  'governance.charter.non_founder_signer':
    'Only the declared founders can sign this charter.',
  'governance.charter.bad_signature':
    'The charter you signed doesn’t match the station’s. Open it again and sign.',
  'governance.charter.already_signed': 'You’ve already signed this charter.',
};

export const refusedSentence = (action: Action) =>
  `${COULD_NOT[action]} Your station refused it.`;

export const READ_ONLY_LOAD_SENTENCE =
  'This station only shows records, so it can’t show this. Connect to your community’s main station.';
export const UNREACHABLE_SENTENCE =
  'Couldn’t reach your station. Connect to it and try again.';
export const TOO_LARGE_SENTENCE =
  'The station’s reply was too large for this phone to accept.';

/** Both clocks, and which one to put right. */
function clockSentence({phoneTime, stationTime, wrong}: ClockRefusal): string {
  // Years are said against the station's own, since the phone's may be anything.
  const at = (time: number) => dayAndTime(time, stationTime * 1000);
  const phone = at(phoneTime);
  const station = at(stationTime);
  switch (wrong) {
    case 'phone':
      return `This phone’s clock is slow. It says ${phone} and your station says ${station}. Set the date and time on this phone.`;
    case 'station':
      return `Your station’s clock looks wrong. It says ${station} and this phone says ${phone}. Ask whoever runs your station.`;
    case undefined:
      return `This phone says ${phone} and your station says ${station}. Check the date and time on this phone. If they’re right, ask whoever runs your station.`;
  }
}

export function refusalSentence(
  status: number,
  refusal: StationRefusal | null,
  clock?: ClockRefusal,
): string {
  const notAccepted = 'The station didn’t accept this request. Try again.';
  switch (refusal) {
    case 'clock-skew':
      if (clock !== undefined) {
        return clockSentence(clock);
      }
      return 'One of the two clocks is wrong: this phone’s and the station’s are more than five minutes apart. Check the date and time on this phone. If they’re right, ask whoever runs your station.';
    case 'not-paired':
      return 'The station didn’t recognise this phone. If it keeps happening, ask the station’s operator whether this phone is still paired.';
    case 'app-outdated':
      return 'This app is too old for this station. Ask the station’s operator for the newer version.';
    case 'busy':
      return 'The station is busy or restarting. Try again in a moment.';
    case 'replayed':
    case 'no-session':
      return notAccepted;
    case null:
      return status === 401
        ? notAccepted
        : `The station refused the request (code ${status}).`;
  }
}

export function offlineSentence(hasBalance: boolean): string {
  const send = 'Connect to your station to send.';
  return hasBalance ? `Showing your last synced balance. ${send}` : send;
}

/** What the member just signed. Their note, if any, goes on a line of its own. */
export function signedSentence(
  isRequest: boolean,
  magnitude: string,
  counterparty: string,
): string {
  return isRequest
    ? `You signed to pay ${magnitude} to ${counterparty}.`
    : `You signed for a payment from ${counterparty}.`;
}

export const BUSY_SENTENCE = 'The station is busy or restarting.';

export const untrustedReplySentence = (action: Action) =>
  `${COULD_NOT[action]} Your station’s reply couldn’t be checked. Try again.`;

export type AppProblem =
  | 'locked'
  | 'no-answer'
  | 'own-address'
  | 'station-too-old'
  | 'charter-changed'
  | 'charter-mismatch'
  | 'changed'
  | 'closed-since'
  | 'wallet-gone'
  | 'emergency-refused'
  | 'unexpected';

export const WALLET_GONE_SENTENCE =
  'The wallet this came from is no longer on this phone.';

export function appSentence(problem: AppProblem, action: Action): string {
  switch (problem) {
    case 'locked':
      return 'Unlock your wallet and pair a station.';
    case 'own-address':
      return action === 'vouch'
        ? 'That’s your own address — you can’t vouch for yourself.'
        : 'That’s your own address — you can’t pay yourself.';
    case 'station-too-old':
      return action === 'vouch'
        ? 'Your station is too old to accept vouches — update it first.'
        : 'Your station is too old to accept listings — update it first.';
    case 'charter-changed':
      return 'The charter changed on the station — read the new version before signing.';
    case 'charter-mismatch':
      return 'The charter on your device didn’t match the station’s. It may have changed — reopen this screen and try again.';
    case 'changed':
      return 'Your earlier try may have gone through, so check for it first. This one is different and was not sent. Press again to send it.';
    case 'closed-since':
      return 'Your earlier try went through, and has since been closed. This one was not sent. Press again to send a new one.';
    case 'wallet-gone':
      return `${WALLET_GONE_SENTENCE} It was not sent.`;
    case 'emergency-refused':
      return 'This can’t take effect. Emergencies have run too long lately.';
    case 'no-answer':
    case 'unexpected':
      return `${COULD_NOT[action]} Something went wrong on this phone.`;
  }
}

export const UNREACHABLE_RECORD_SENTENCE =
  'The app couldn’t reach your station to check this. It will keep trying.';

export function recordSentence(
  problem: RecordUnverifiedReason | undefined,
): string {
  switch (problem) {
    case 'not-addressed-to-you':
      return 'This proposal is addressed to someone else, so the app won’t confirm it.';
    case 'expired':
      return 'This proposal has expired, so the app won’t confirm it.';
    default:
      return 'Your station didn’t send a signed copy that matches what it’s asking you to sign, so the app won’t sign it. Ask your operator to update the station.';
  }
}

export function noAnswerSentence(action: Action): string {
  switch (action) {
    case 'pay':
      return 'Your station didn’t confirm this, so it may have gone through. Checking again can’t send it twice.';
    case 'confirm':
      return 'Your station didn’t confirm this, so your confirmation may have gone through. Checking again can’t confirm it twice.';
    default:
      return 'Your station didn’t confirm this, so it may have gone through. Check before you try again.';
  }
}

export function mayHaveSentence(action: Action): string {
  switch (action) {
    case 'pay':
      return 'This may already have gone through.';
    case 'confirm':
      return 'Your confirmation may already have gone through.';
    default:
      return 'This may already have gone through. Check before you try again.';
  }
}

export const EARLIER_UNANSWERED_SENTENCE =
  'Your earlier payment may still go through. Your station didn’t confirm it, so this one was not sent.';
export const EARLIER_MAY_GO_THROUGH =
  'Your earlier payment may still go through';
/** Follows the reason a try failed, when one before it was never answered. */
export const EARLIER_TRY_SENTENCE =
  'Your earlier try may have gone through, so check for it first.';
export const OTHER_STATION_SENTENCE =
  'That payment went to your other station and may still go through there. Press again only to send one through this station too.';
export const STILL_SENDING_SENTENCE =
  'Another payment is still being sent. Try again once it has finished.';

export function earlierPaymentSentence(
  amountCenti: number,
  counterparty: string,
): string {
  const what = amountCenti > 0 ? 'request' : 'payment';
  const amount = formatCommons(Math.abs(amountCenti));
  return `Your earlier ${what} of ${amount} to ${counterparty} did reach your station. This one was not sent. Send it again if you still mean to.`;
}

export function unseenPayment(
  amountCenti: number,
  counterparty: string,
): {title: string; sentence: string} {
  const what = amountCenti > 0 ? 'request' : 'payment';
  const amount = formatCommons(Math.abs(amountCenti));
  return {
    title: `Your ${what} went through`,
    sentence: `Your ${what} of ${amount} to ${counterparty} reached your station after the app locked. There’s no need to send it again.`,
  };
}

const PAYMENT_TITLES: Record<Outcome, string> = {
  'not-sent': 'Payment not sent',
  refused: 'Payment refused',
  unknown: 'This may have gone through',
  'earlier-unknown': 'Your earlier payment may go through',
  'earlier-payment': 'Your earlier payment went through',
  'other-station': 'Sent to your other station',
  'still-sending': 'Another payment is still sending',
};

export function failureTitle(outcome: Outcome, action: Action): string {
  if (action === 'pay') {
    return PAYMENT_TITLES[outcome];
  }
  if (outcome === 'unknown' || outcome === 'earlier-unknown') {
    return PAYMENT_TITLES.unknown;
  }
  switch (action) {
    case 'confirm':
      return outcome === 'refused' ? 'Confirmation refused' : 'Not confirmed';
    case 'vouch':
      return 'Vouch not sent';
    default:
      return 'That didn’t go through';
  }
}

export const DETAILS_LABELS = {
  show: 'Details',
  hide: 'Hide details',
  code: 'Code',
  number: 'Number',
  text: 'What was reported',
} as const;
