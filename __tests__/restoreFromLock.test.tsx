/**
 * @format
 *
 * A phone that will no longer release the stored wallet has a way back from the
 * lock screen. Drives the whole app over a model of the Android keychain.
 */
import React from 'react';
import {Alert, AppState, Platform, ScrollView, type AppStateStatus} from 'react-native';
import {QueryClient} from '@tanstack/react-query';
import * as Keychain from 'react-native-keychain';
import ReactTestRenderer, {act} from 'react-test-renderer';

import {installSealingFfi} from '../__mocks__/sealingFfi';
import type {KeychainModel} from '../__mocks__/keychainModel';
import App from '../src/App';
import {bytesToBase64} from '../src/crypto/base64';
import {getRrnCryptoFfi} from '../src/crypto/ffi';
import {
  clearAttempts,
  confirmOnce,
  hasUnansweredPayment,
  isConfirmationUnanswered,
} from '../src/ledger/attempts';
import {getOutbox} from '../src/ledger/outbox';
import {StationClientError, type StationClient} from '../src/network/StationClient';
import type {VerifiedProposal} from '../src/wallet/verifiedRecord';
import {recoveryAdviceCopy} from '../src/screens/onboarding/recoveryAdviceCopy';
import {loadHeldShards, saveHeldShard} from '../src/wallet/heldShards';
import {saveRecoveryConfig} from '../src/wallet/recoveryConfig';
import {clearDrafts} from '../src/ledger/drafts';
import {saveProfile} from '../src/wallet/profile';
import {createWallet, loadWallet, saveWalletToBytes, Wallet} from '../src/wallet/Wallet';

jest.mock('react-native-keychain', () =>
  require('../__mocks__/keychainModel').createKeychainModel(),
);
// Without native insets the real provider renders nothing.
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

// A station that keeps what it admits and answers a repeat as the real one does.
const mockStation = {
  stationAddress: 'rrn1station',
  payments: new Set<string>(),
  confirmations: new Set<string>(),
  submitted: [] as string[],
  loseReplies: 0,
  /** Replies wait for this. */
  reply: Promise.resolve(),

  async submitSignedRecord(method: string, _field: string, payload: Uint8Array) {
    const bytes = String.fromCharCode(...payload);
    this.submitted.push(bytes);
    const {id} = JSON.parse(bytes);
    const held = method === 'submit_proposal' ? this.payments : this.confirmations;
    if (held.has(id)) {
      throw new StationClientError('method-error', 'already held', -32602);
    }
    held.add(id);
    await this.reply;
    if (this.loseReplies > 0) {
      this.loseReplies--;
      throw new StationClientError('unreachable', 'Aborted');
    }
    return {};
  },

  async signedRecord(id: string) {
    if (!this.payments.has(id)) {
      throw new StationClientError('method-error', 'no servable record', -32602);
    }
    return {};
  },

  async transactions() {
    return {
      transactions: [...this.confirmations].map(id => ({
        id,
        counterparty_address: 'rrn1neighbour',
        direction: 'in',
        amount_centi: 100,
        state: 'confirmed',
        timestamp: 1,
      })),
    };
  },

  nextNonce: async () => ({nonce: mockStation.payments.size + 1}),
  balance: async () => ({balance_centi: 0}),
  whoami: async () => ({community: 'Elm'}),
};
let mockPaired: typeof mockStation | null;
jest.mock('../src/network/useStation', () => ({
  ...jest.requireActual('../src/network/useStation'),
  useStationClient: () => mockPaired,
}));

let mockSignatures: number;
const mockEncode = (value: unknown) =>
  Uint8Array.from(JSON.stringify(value), c => c.charCodeAt(0));
jest.mock('../src/wallet/proposal', () => ({
  createSendProposal: async (
    wallet: {address: string},
    receiver: string,
    amountCenti: number,
    memo: string | undefined,
    envelope: {nonce: number; proposedAt: number; expiresAt: number},
  ) => {
    const id = `tx-${++mockSignatures}`;
    return {
      id,
      memo,
      ...envelope,
      payloadBytes: mockEncode({id, signer: wallet.address, receiver, amountCenti}),
      signature: new Uint8Array(),
    };
  },
}));
jest.mock('../src/wallet/confirmation', () => ({
  createConfirmation: async (wallet: {address: string}, id: string) => ({
    payloadBytes: mockEncode({id, signer: wallet.address, signing: ++mockSignatures}),
    signature: new Uint8Array(),
  }),
}));

const phone = (Keychain as unknown as {__model: KeychainModel}).__model;
const PASS = 'correct horse battery';
const EXPORT_PASS = 'an export from before';
const NEW_PASS = 'staple gun forever';
const OFFER = 'Restore this wallet';

type Renderer = ReactTestRenderer.ReactTestRenderer;
let app: Renderer;
let appStateListeners: ((state: AppStateStatus) => void)[];

beforeEach(() => {
  clearDrafts();
  jest.useFakeTimers();
  Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
  phone.reset();
  installSealingFfi();
  mockPaired = null;
  mockSignatures = 0;
  mockStation.payments.clear();
  mockStation.confirmations.clear();
  mockStation.submitted = [];
  mockStation.loseReplies = 0;
  mockStation.reply = Promise.resolve();
  appStateListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    appStateListeners.push(listener);
    return {
      remove: () => appStateListeners.splice(appStateListeners.indexOf(listener), 1),
    } as never;
  });
});

afterEach(async () => {
  await act(async () => app.unmount());
  jest.useRealTimers();
});

const settle = (ms = 10) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

/** The topmost control with this label: screens under it stay mounted. */
function control(label: string, handler: 'onPress' | 'onChangeText') {
  const found = app.root.findAll(
    n => n.props.accessibilityLabel === label && typeof n.props[handler] === 'function',
  );
  if (found.length === 0) {
    throw new Error(`no ${label}`);
  }
  return found[found.length - 1];
}

const offered = (label: string) =>
  app.root.findAll(n => n.props.accessibilityLabel === label).length > 0;

async function press(label: string) {
  // Not awaited: a send does not resolve until the station has answered.
  await act(async () => {
    control(label, 'onPress').props.onPress();
  });
  await settle();
}

async function type(label: string, value: string) {
  await act(async () => control(label, 'onChangeText').props.onChangeText(value));
}

const shown = () => JSON.stringify(app.toJSON());

/** The native scroll view on top: a new one starts at its top. */
const scroller = () => app.root.findAllByType(ScrollView).at(-1)!.instance;

const leaveAndReturn = () =>
  act(async () => {
    [...appStateListeners].forEach(listener => listener('background'));
    [...appStateListeners].forEach(listener => listener('active'));
  });

async function launch() {
  await act(async () => {
    app = ReactTestRenderer.create(<App />);
  });
  await settle();
}

async function unlock(passphrase = PASS) {
  await type('Passphrase', passphrase);
  await press('Unlock');
}

/** A wallet with its recovery set up, a piece held for a friend, and a nickname. */
async function memberPhone(options: {locked: boolean}) {
  const wallet = await createWallet(PASS, undefined, {requireBiometric: options.locked});
  await saveRecoveryConfig({
    originalAddress: wallet.address,
    threshold: 2,
    total: 3,
    holders: [],
    createdAt: 1,
  });
  await saveHeldShard({
    originalAddress: 'rrn1friend',
    holderAddress: wallet.address,
    threshold: 2,
    total: 3,
    payload: 'c2VhbGVk',
    receivedAt: 1,
  });
  await saveProfile({nickname: 'Ada Stored'});
  phone.boot();
  return {
    address: wallet.address,
    export: bytesToBase64(await saveWalletToBytes(wallet, EXPORT_PASS)),
  };
}

async function exportOfAnotherIdentity() {
  const other = Wallet.fromContents(getRrnCryptoFfi().WalletContents.createNew());
  return bytesToBase64(await saveWalletToBytes(other, EXPORT_PASS));
}

async function restoreUpToNotNow(exported: string) {
  await press(OFFER);
  await press('Recover from an exported wallet');
  await type('Wallet export', exported);
  await type('Export passphrase', EXPORT_PASS);
  await press('Continue');
  await type('Passphrase', NEW_PASS);
  await type('Confirm passphrase', NEW_PASS);
  await press('Continue');
  await press('Not now');
}

async function replaceAnyway() {
  await press('Replace it anyway');
  await press(recoveryAdviceCopy.nobody);
}

async function restoreUpToSave(exported: string) {
  await restoreUpToNotNow(exported);
  await settle(5000);
}

const lockedOut = async () => {
  await launch();
  await unlock();
};

test('on a new phone, a new wallet is asked about once someone came to recover', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await launch();
  await act(async () =>
    app.root
      .findAll(
        n => n.props.children === 'Recover an existing identity' && Boolean(n.props.onPress),
      )[0]
      .props.onPress(),
  );
  await settle();
  await press('Back');

  await press('Create my wallet');
  expect(offered('Confirm passphrase')).toBe(false);
  const [, message, buttons] = alert.mock.calls[0];
  expect(message).toContain('balance');

  await act(async () => buttons?.find(b => b.text === 'Make a new wallet')?.onPress?.());
  await settle();
  expect(offered('Confirm passphrase')).toBe(true);
  alert.mockRestore();
});

test('a wallet the phone will not release is restored, and held pieces stay', async () => {
  const member = await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();

  expect(shown()).toContain('your passphrase was not checked');
  await restoreUpToSave(member.export);

  expect(offered('Unlock')).toBe(false);
  phone.boot();
  expect((await loadWallet(NEW_PASS))?.address).toBe(member.address);
  expect(Object.keys(await loadHeldShards())).toEqual(['rrn1friend']);
});

test('nothing stored is shown on the way to a restore', async () => {
  await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  await press(OFFER);

  expect(shown()).toContain('wallet export');
  expect(shown()).toContain('recovery circle');
  expect(shown()).not.toContain('Ada Stored');
  expect(shown()).not.toContain('rrn1friend');
  expect(offered('Create a new wallet instead')).toBe(false);
});

test('leaving half way changes nothing', async () => {
  const member = await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  const before = phone.services();

  await press(OFFER);
  await press('Recover from an exported wallet');
  await type('Wallet export', member.export);
  await type('Export passphrase', EXPORT_PASS);
  await press('Continue');

  expect(phone.services()).toEqual(before);
});

test('a wrong passphrase offers no restore', async () => {
  await memberPhone({locked: false});
  await launch();
  await unlock('not the passphrase');

  expect(shown()).toContain('That passphrase didn’t unlock your wallet.');
  expect(offered(OFFER)).toBe(false);
});

test('a cancelled fingerprint offers no restore and can be tried again', async () => {
  await memberPhone({locked: true});
  phone.prompt = 'cancel';
  await lockedOut();

  expect(offered(OFFER)).toBe(false);
  expect(shown()).not.toContain('your passphrase was not checked');

  phone.prompt = 'succeed';
  await press('Unlock');
  expect(offered('Unlock')).toBe(false);
});

test('another identity is named before anything is replaced', async () => {
  await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  const before = phone.services();

  await restoreUpToSave(await exportOfAnotherIdentity());

  expect(shown()).toContain('This is a different identity');
  expect(shown()).not.toContain('Ada Stored');
  expect(phone.services()).toEqual(before);

  await press('Keep the stored wallet');
  expect(offered('Unlock')).toBe(true);
  expect(phone.services()).toEqual(before);
});

test('another identity replaces the wallet only once the member says so', async () => {
  const member = await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  await restoreUpToSave(await exportOfAnotherIdentity());

  await replaceAnyway();
  await settle(5000);

  expect(offered('Unlock')).toBe(false);
  phone.boot();
  expect((await loadWallet(NEW_PASS))?.address).not.toBe(member.address);
  expect(Object.keys(await loadHeldShards())).toEqual(['rrn1friend']);
});

test('replacing with another identity asks who can open its old phone first', async () => {
  await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  const before = phone.services();
  await restoreUpToSave(await exportOfAnotherIdentity());

  const before2 = scroller();
  await press('Replace it anyway');
  await settle(5000);
  expect(shown()).toContain(recoveryAdviceCopy.question);
  // "No" goes straight on, so this is the only place it can be said, and it
  // must not open scrolled past it.
  expect(shown()).toContain(recoveryAdviceCopy.stolen);
  expect(scroller()).not.toBe(before2);
  expect(phone.services()).toEqual(before);

  expect(offered(recoveryAdviceCopy.notSure)).toBe(true);
  await press(recoveryAdviceCopy.somebody);
  expect(shown()).toContain(recoveryAdviceCopy.doNot);
  expect(offered('Replace it anyway')).toBe(false);
  expect(offered(recoveryAdviceCopy.nobody)).toBe(false);

  await press('Keep the stored wallet');
  expect(offered('Unlock')).toBe(true);
  expect(phone.services()).toEqual(before);
});

test('a phone that stores nothing naming its owner is asked about too', async () => {
  const wallet = await createWallet(PASS, undefined, {requireBiometric: true});
  phone.boot();
  phone.removeScreenLock();
  await lockedOut();
  const before = phone.services();
  await restoreUpToSave(await exportOfAnotherIdentity());

  expect(shown()).toContain(recoveryAdviceCopy.question);
  expect(shown()).not.toContain('This is a different identity');
  expect(phone.services()).toEqual(before);

  await press(recoveryAdviceCopy.nobody);
  await settle(5000);
  expect(offered('Unlock')).toBe(false);
  phone.boot();
  expect((await loadWallet(NEW_PASS))?.address).not.toBe(wallet.address);
});

test('leaving the app while it restores ends at the lock screen', async () => {
  const member = await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  await restoreUpToNotNow(member.export);

  await leaveAndReturn();
  await settle(5000);

  expect(offered('Unlock')).toBe(true);
  expect(offered('Confirm passphrase')).toBe(false);
  expect(shown()).not.toContain('Ada Stored');
  phone.boot();
  await unlock(NEW_PASS);
  expect(offered('Unlock')).toBe(false);
});

test('nothing the replaced wallet fetched is kept', async () => {
  const cleared = jest.spyOn(QueryClient.prototype, 'clear');
  await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();

  await press(OFFER);

  expect(cleared).toHaveBeenCalled();
  cleared.mockRestore();
});

test('leaving the app before saying to replace does not lock the restored wallet', async () => {
  await memberPhone({locked: true});
  phone.removeScreenLock();
  await lockedOut();
  await restoreUpToSave(await exportOfAnotherIdentity());

  await leaveAndReturn();
  await replaceAnyway();
  await settle(5000);

  expect(offered('Unlock')).toBe(false);
});

describe('what the replaced wallet had not heard back about', () => {
  const NEIGHBOUR = 'rrn1neighbour';
  const AGAIN = 'This is the same payment as your earlier try';

  const textOf = (node: ReactTestRenderer.ReactTestInstance): string =>
    node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
  // The signed-in tree does not serialise, so look through it.
  const says = (text: string) => app.root.findAll(n => textOf(n).includes(text)).length > 0;

  async function openSendTab() {
    const tabs = app.root.findAll(
      n => typeof n.props.onPress === 'function' && textOf(n) === 'Send',
    );
    await act(async () => tabs[tabs.length - 1].props.onPress({preventDefault: () => {}}));
    await settle();
  }

  async function pay() {
    await openSendTab();
    await type('Pay to', NEIGHBOUR);
    await press('Continue');
    await type('Amount', '5');
    await press('Review payment');
    // A payment left in doubt comes back after a lock as one to check.
    await press(offered('Check again') ? 'Check again' : 'Sign & propose');
  }

  /** Leaves the app, loses the screen lock, and restores from the lock screen. */
  async function lockAndRestore(exported: string, otherIdentity: boolean) {
    await leaveAndReturn();
    await settle();
    phone.boot();
    phone.removeScreenLock();
    await unlock();
    await restoreUpToSave(exported);
    if (otherIdentity) {
      await replaceAnyway();
      await settle(5000);
    }
    expect(offered('Unlock')).toBe(false);
  }

  async function member() {
    const phoneOwner = await memberPhone({locked: true});
    mockPaired = mockStation;
    await launch();
    await unlock();
    return phoneOwner;
  }

  function holdReplies() {
    let release!: () => void;
    mockStation.reply = new Promise<void>(resolve => {
      release = resolve;
    });
    return async () => {
      await act(async () => release());
      await settle();
    };
  }

  const KEPT = 'What you were typing is kept until you unlock.';
  const held = (label: string) => control(label, 'onChangeText').props.value;

  async function startPayment() {
    await openSendTab();
    await type('Pay to', NEIGHBOUR);
    await press('Continue');
    await type('Amount', '5');
    await type('What’s this for?', 'Seed');
  }

  test('a half-written payment is there after the app locks and is unlocked', async () => {
    await member();
    await startPayment();

    await leaveAndReturn();
    await settle();
    expect(shown()).toContain(KEPT);
    await unlock();
    await openSendTab();

    expect(held('Pay to')).toBe(NEIGHBOUR);
    await press('Continue');
    expect(held('What’s this for?')).toBe('Seed');
  });

  test('another identity finds nothing of what the first was typing', async () => {
    await member();
    await startPayment();

    await lockAndRestore(await exportOfAnotherIdentity(), true);
    await openSendTab();

    expect(held('Pay to')).toBe('');
  });

  test('the same identity presents the same payment again', async () => {
    const owner = await member();
    mockStation.loseReplies = 1;
    await pay();

    await lockAndRestore(owner.export, false);
    await pay();

    expect(mockStation.submitted[1]).toBe(mockStation.submitted[0]);
    expect(mockSignatures).toBe(1);
    expect(says(AGAIN)).toBe(true);
  });

  test('another identity presents nothing of the first', async () => {
    await member();
    mockStation.loseReplies = 1;
    await pay();

    await lockAndRestore(await exportOfAnotherIdentity(), true);
    expect(hasUnansweredPayment()).toBe(false);
    await pay();

    expect(mockSignatures).toBe(2);
    expect(mockStation.submitted[1]).not.toBe(mockStation.submitted[0]);
    expect(says(AGAIN)).toBe(false);
  });

  test('a payment still in flight is shared with the same identity', async () => {
    const owner = await member();
    const answer = holdReplies();
    await pay();

    await lockAndRestore(owner.export, false);
    await pay();
    await answer();

    expect(mockSignatures).toBe(1);
    expect(mockStation.submitted).toHaveLength(1);
    expect(says('Payment proposed')).toBe(true);
  });

  test('a payment answered after another identity took over leaves nothing', async () => {
    await member();
    const answer = holdReplies();
    await pay();

    await lockAndRestore(await exportOfAnotherIdentity(), true);
    await answer();

    expect(getOutbox(mockStation.stationAddress)).toEqual([]);
    expect(hasUnansweredPayment()).toBe(false);
  });

  const client = mockStation as unknown as StationClient;
  const proposalTo = (receiver: string) =>
    ({id: 'p1', receiver, expiresAt: Number.MAX_SAFE_INTEGER}) as VerifiedProposal;
  const confirm = async (passphrase: string, receiver: string) => {
    phone.boot();
    const wallet = (await loadWallet(passphrase))!;
    return confirmOnce(client, wallet, proposalTo(receiver));
  };

  test('the same identity presents the same confirmation again', async () => {
    const owner = await member();
    mockStation.loseReplies = 1;
    expect(await confirm(PASS, owner.address)).toMatchObject({failure: {outcome: 'unknown'}});

    await lockAndRestore(owner.export, false);

    expect(isConfirmationUnanswered('p1')).toBe(true);
    expect(await confirm(NEW_PASS, owner.address)).toMatchObject({ok: true});
    expect(mockStation.submitted[1]).toBe(mockStation.submitted[0]);
    expect(mockSignatures).toBe(1);
  });

  test('another identity presents no confirmation of the first', async () => {
    const owner = await member();
    mockStation.loseReplies = 1;
    await confirm(PASS, owner.address);

    await lockAndRestore(await exportOfAnotherIdentity(), true);

    expect(isConfirmationUnanswered('p1')).toBe(false);
    await expect(confirm(NEW_PASS, owner.address)).rejects.toThrow();
    expect(mockStation.submitted).toHaveLength(1);
  });

  test('a dropped confirmation that is turned away leaves a newer one in place', async () => {
    const owner = await member();
    let turnAway!: () => void;
    mockStation.reply = new Promise<void>((_, reject) => {
      turnAway = () => reject(new StationClientError('unauthenticated', 'Not paired', undefined, null, 403));
    });
    const dropped = confirm(PASS, owner.address).catch(() => {});
    await settle();
    expect(mockStation.submitted).toHaveLength(1);

    clearAttempts();
    mockStation.confirmations.clear();
    mockStation.reply = Promise.resolve();
    mockStation.loseReplies = 1;
    await confirm(PASS, owner.address);
    await act(async () => turnAway());
    await dropped;

    expect(isConfirmationUnanswered('p1')).toBe(true);
  });

  test('a confirmation answered after another identity took over leaves nothing', async () => {
    const owner = await member();
    const answer = holdReplies();
    mockStation.loseReplies = 1;
    const first = confirm(PASS, owner.address);
    await settle();

    await lockAndRestore(await exportOfAnotherIdentity(), true);
    await answer();

    expect(await first).toMatchObject({
      failure: {outcome: 'unknown', cause: {problem: 'wallet-gone'}},
    });
    expect(isConfirmationUnanswered('p1')).toBe(false);
  });
});
