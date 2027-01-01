/**
 * Where the wallet file is stored, and how it moves.
 *
 * The slot a file sits in records its biometric lock. A write whose gate differs
 * from the one already under a keychain service destroys what is there before the
 * new write is known to work, so a change of lock never writes over the only
 * copy: it writes the other slot, reads that back, and only then removes the old
 * one.
 *
 * A replacement that belongs in the slot already taken is first written to the
 * staged entry and read back there, so the phone has shown it will hold and
 * release the new file before the old one is touched.
 *
 * Two copies exist only after an interrupted change or a failed removal. A
 * passphrase change leaves no second copy under the old passphrase: it starts
 * only once a single copy is left.
 */
import {SecureStoreKeys, type SecureStoreKey} from '../crypto/constants';
import type {SecureStore} from '../crypto/SecureStore';

interface Slot {
  key: SecureStoreKey;
  /** `undefined` for the slot used before these two: only the OS knows. */
  locked?: boolean;
}

const PLAIN: Slot = {key: SecureStoreKeys.WALLET_FILE_PLAIN, locked: false};
const GATED: Slot = {key: SecureStoreKeys.WALLET_FILE_GATED, locked: true};
/** Read, moved out of and removed; never written. */
const OLD: Slot = {key: SecureStoreKeys.WALLET_FILE};

/**
 * The order copies are read in, and so which one is kept. A copy that needs no
 * prompt comes first, since removing the phone's screen lock cannot destroy it.
 * The gated slot comes last: a cancelled prompt ends the search before it.
 */
const SLOTS = [PLAIN, OLD, GATED];

/** The entries a stored wallet can be opened from. */
export const WALLET_FILE_SLOTS: readonly SecureStoreKey[] = SLOTS.map(slot => slot.key);

interface Copy {
  slot: Slot;
  bytes: Uint8Array;
  locked: boolean | undefined;
}

// A prompt that was dismissed, interrupted, timed out or locked out: Android's
// codes, and iOS's message for a dismissal.
const PROMPT_NOT_PASSED = /code: (3|5|7|9|10|13),|User canceled the operation/;

/** The phone, not the passphrase, refused. */
export class WalletRefusedError extends Error {
  constructor(message: string, readonly cause: unknown) {
    super(message);
    this.name = 'WalletRefusedError';
  }
}

/** The secure store gave up no copy, so the passphrase was never tried. */
export class WalletUnreadableError extends WalletRefusedError {
  /** The next try may well pass, so the stored file is not given up on. */
  readonly promptNotPassed: boolean;

  constructor(cause: unknown) {
    super('this phone did not release the stored wallet', cause);
    this.name = 'WalletUnreadableError';
    this.promptNotPassed = PROMPT_NOT_PASSED.test(String((cause as Error).message));
  }
}

async function occupied(store: SecureStore): Promise<Slot[]> {
  const present = await Promise.all(SLOTS.map(slot => store.has(slot.key)));
  return SLOTS.filter((_, i) => present[i]);
}

async function holds(slot: Slot, bytes: Uint8Array, store: SecureStore): Promise<boolean> {
  const stored = await store.load(slot.key);
  return (
    stored !== null &&
    stored.length === bytes.length &&
    stored.every((byte, i) => byte === bytes[i])
  );
}

function save(slot: Slot, bytes: Uint8Array, store: SecureStore): Promise<void> {
  return store.save(slot.key, bytes, {requireBiometric: slot.locked === true});
}

/** Writes a second copy and proves it reads back, or leaves only the first. */
async function writeBeside(slot: Slot, bytes: Uint8Array, store: SecureStore): Promise<void> {
  await save(slot, bytes, store);
  try {
    if (!(await holds(slot, bytes, store))) {
      throw new Error('the new copy of the wallet did not read back');
    }
  } catch (error) {
    await store.delete(slot.key).catch(() => {});
    throw error;
  }
}

/**
 * Writes `bytes` to the staged entry under this lock and reads them back,
 * discarding first whatever an interrupted replacement left there.
 */
async function stage(bytes: Uint8Array, locked: boolean, store: SecureStore): Promise<void> {
  const staged = {key: SecureStoreKeys.WALLET_FILE_STAGED, locked};
  await store.delete(staged.key);
  await writeBeside(staged, bytes, store);
}

async function removeOtherCopies(keep: Slot, store: SecureStore): Promise<void> {
  for (const slot of await occupied(store)) {
    if (slot !== keep) {
      await store.delete(slot.key);
    }
  }
  await store.delete(SecureStoreKeys.WALLET_FILE_STAGED);
}

/**
 * Moves a file out of the old slot into the one that records its lock. Only an
 * empty slot is written, and the old file goes only once that slot holds the same
 * bytes. Anything short of that leaves the old file to be opened where it is.
 */
async function moveOutOfOldSlot(copy: Copy, store: SecureStore): Promise<Copy> {
  if (copy.slot !== OLD || copy.locked === undefined) {
    return copy;
  }
  const slot = copy.locked ? GATED : PLAIN;
  try {
    if (!(await store.has(slot.key))) {
      await save(slot, copy.bytes, store);
    }
    if (!(await holds(slot, copy.bytes, store))) {
      return copy;
    }
  } catch {
    return copy;
  }
  await store.delete(OLD.key).catch(() => {});
  return {...copy, slot};
}

/**
 * The first copy that can be read and that `open` accepts, or `null` with none
 * stored. Each slot is read on its own, so one the OS cannot release does not
 * hide another; a prompt that is not passed ends the search. Rejects with what
 * `open` rejected with, or with {@link WalletUnreadableError} when nothing could
 * be read.
 */
async function findCopy<T>(
  store: SecureStore,
  open: (bytes: Uint8Array) => Promise<T>,
): Promise<{copy: Copy; value: T} | null> {
  let refusal: WalletUnreadableError | undefined;
  let rejection: {cause: unknown} | undefined;
  // Loading an empty slot answers `null` without a prompt, so no existence check
  // stands between a slot and its read.
  for (const slot of SLOTS) {
    let locked = slot.locked;
    let bytes: Uint8Array | null;
    try {
      bytes = await store.load(slot.key, gated => {
        locked = gated;
      });
    } catch (error) {
      refusal = new WalletUnreadableError(error);
      if (refusal.promptNotPassed) {
        break;
      }
      continue;
    }
    if (bytes === null) {
      continue;
    }
    const copy = await moveOutOfOldSlot({slot, bytes, locked}, store);
    try {
      return {copy, value: await open(copy.bytes)};
    } catch (cause) {
      rejection = {cause};
    }
  }
  if (rejection !== undefined) {
    throw rejection.cause;
  }
  if (refusal !== undefined) {
    throw refusal;
  }
  return null;
}

let queue: Promise<unknown> = Promise.resolve();

// One operation at a time: two interleaved changes could each remove the copy
// the other one kept.
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

/**
 * Whether a wallet file is stored. No prompt. One slot that holds a file is
 * enough; a failed check rejects only when no other slot does.
 */
export async function walletFileExists(store: SecureStore): Promise<boolean> {
  let failure: {cause: unknown} | undefined;
  for (const slot of SLOTS) {
    try {
      if (await store.has(slot.key)) {
        return true;
      }
    } catch (cause) {
      failure = {cause};
    }
  }
  if (failure !== undefined) {
    throw failure.cause;
  }
  return false;
}

/**
 * Whether the file opens only past the biometric gate: the gated slot holds the
 * sole copy. No prompt. A file still in the old slot reads as unlocked, because
 * only reading it would tell.
 */
export async function isWalletFileLocked(store: SecureStore): Promise<boolean> {
  const present = await occupied(store);
  return present.length === 1 && present[0] === GATED;
}

/** Opens the stored file with `open` and drops any other copy. */
export function openWalletFile<T>(
  store: SecureStore,
  open: (bytes: Uint8Array) => Promise<T>,
): Promise<T | null> {
  return inTurn(async () => {
    const found = await findCopy(store, open);
    if (found === null) {
      return null;
    }
    await removeOtherCopies(found.copy.slot, store).catch(() => {});
    return found.value;
  });
}

/**
 * Stores a new file, replacing any there is. The old one stays until the new one
 * has been written and read back.
 */
export function storeWalletFile(
  bytes: Uint8Array,
  locked: boolean,
  store: SecureStore,
): Promise<void> {
  return inTurn(async () => {
    const slot = locked ? GATED : PLAIN;
    const present = await occupied(store);
    if (present.length === 0) {
      await save(slot, bytes, store);
      return;
    }
    if (present.includes(slot)) {
      await stage(bytes, locked, store);
      // Nothing may fail this once the write lands: the old file is gone then,
      // and a read refused afterwards could not bring it back.
      await save(slot, bytes, store);
    } else {
      await writeBeside(slot, bytes, store);
    }
    await removeOtherCopies(slot, store).catch(() => {});
  });
}

/**
 * Puts the stored file behind the biometric gate, or takes it out. Returns
 * `false` with no file stored. A rejection leaves the file openable.
 */
export function setWalletFileLock(locked: boolean, store: SecureStore): Promise<boolean> {
  return inTurn(async () => {
    const found = await findCopy(store, async () => {});
    if (found === null) {
      return false;
    }
    const slot = locked ? GATED : PLAIN;
    if (found.copy.slot !== slot) {
      await writeBeside(slot, found.copy.bytes, store);
    }
    await removeOtherCopies(slot, store).catch(() => {});
    return true;
  });
}

/**
 * Replaces the stored file with `reseal`'s bytes, under the same lock where it is
 * known. Returns `false` with no file stored.
 */
export function resealWalletFile<T>(
  store: SecureStore,
  open: (bytes: Uint8Array) => Promise<T>,
  reseal: (opened: T) => Promise<Uint8Array>,
): Promise<boolean> {
  return inTurn(async () => {
    const found = await findCopy(store, open);
    if (found === null) {
      return false;
    }
    const bytes = await reseal(found.value);
    try {
      let {slot} = found.copy;
      if (slot === OLD) {
        // Where the OS does not say whether the old file was locked, no lock is added.
        slot = found.copy.locked ? GATED : PLAIN;
        await writeBeside(slot, found.copy.bytes, store);
      }
      // The old passphrase must not stay stored beside the new one, so a removal
      // that fails here stops the change.
      await removeOtherCopies(slot, store);
      await save(slot, bytes, store);
    } catch (error) {
      throw new WalletRefusedError('this phone did not save the stored wallet', error);
    }
    return true;
  });
}
