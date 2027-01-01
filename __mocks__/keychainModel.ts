/**
 * A model of react-native-keychain 10.0.0 on Android, for tests of what happens
 * to a stored entry when a write is refused or the process dies part-way. The
 * rules it follows are the library's and the Android keystore's:
 *   - one keystore key per service; a write or read whose gate differs from the
 *     key's deletes the key and makes a new one before anything else;
 *   - a new gated key needs a secure lock screen;
 *   - a delete removes the key and then the entry, two separate steps.
 *
 * `killAt` counts durable steps. When it is reached the process is dead: that
 * call and every later one rejects until `boot()`.
 */
interface Entry {
  username: string;
  password: string;
  keyId: number;
  storage: string;
}

const AES_GCM = 'KeystoreAESGCM';
const HARDWARE = 1;

export function createKeychainModel() {
  const entries = new Map<string, Entry>();
  const keys = new Map<string, {auth: boolean; id: number}>();
  let nextId = 1;
  let authenticated = false;

  const model = {
    prompt: 'succeed' as 'succeed' | 'cancel',
    prompts: 0,
    screenLock: true,
    secureHardware: true,
    /** Writes are accepted, and what they stored is never released. */
    writesUnreadable: false,
    /** Services whose delete is refused before it touches anything. */
    resetRefused: new Set<string>(),
    killAt: Infinity,
    dead: false,
    steps: [] as string[],
    reset(): void {
      entries.clear();
      keys.clear();
      model.boot();
      model.prompt = 'succeed';
      model.screenLock = true;
      model.secureHardware = true;
      model.writesUnreadable = false;
      model.resetRefused.clear();
    },
    /** A later launch: nothing is dead, and the last authentication has lapsed. */
    boot(): void {
      model.dead = false;
      model.killAt = Infinity;
      model.steps = [];
      model.prompts = 0;
      authenticated = false;
    },
    services: (): string[] => [...entries.keys()].sort(),
    /** The member removes the phone's screen lock: every gated key goes. */
    removeScreenLock(): void {
      model.screenLock = false;
      authenticated = false;
      for (const [alias, key] of keys) {
        if (key.auth) keys.delete(alias);
      }
    },
  };

  function alive(): void {
    if (model.dead) throw new Error('KILLED');
  }

  function durable(what: string, change: () => void): void {
    alive();
    if (model.steps.length >= model.killAt) {
      model.dead = true;
      throw new Error(`KILLED before ${what}`);
    }
    change();
    model.steps.push(what);
  }

  function keyFor(alias: string, auth: boolean, level?: number) {
    const existing = keys.get(alias);
    if (existing && existing.auth === auth) return existing;
    if (existing) durable(`delete key ${alias}`, () => keys.delete(alias));
    if (auth && !model.screenLock) {
      throw new Error('Wrapped error: Secure lock screen must be enabled');
    }
    const key = {auth, id: nextId++};
    durable(`make key ${alias}`, () => keys.set(alias, key));
    if (level === HARDWARE && !model.secureHardware) {
      throw new Error('Cannot generate keys with required security guarantees');
    }
    return key;
  }

  function authorize(key: {auth: boolean}): void {
    if (!key.auth || authenticated) return;
    model.prompts += 1;
    if (model.prompt === 'cancel') throw new Error('code: 13, msg: Cancel');
    authenticated = true;
  }

  return {
    ACCESSIBLE: {WHEN_UNLOCKED: 'a', WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'b'},
    ACCESS_CONTROL: {BIOMETRY_ANY: 'BiometryAny'},
    SECURITY_LEVEL: {SECURE_SOFTWARE: 0, SECURE_HARDWARE: HARDWARE, ANY: 2},
    STORAGE_TYPE: {AES_GCM, AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth'},
    BIOMETRY_TYPE: {FINGERPRINT: 'Fingerprint'},

    async setGenericPassword(
      username: string,
      password: string,
      options: {service: string; storage?: string; securityLevel?: number; accessControl?: string},
    ) {
      alive();
      // Android names the gate in `storage`; iOS asks for it with `accessControl`.
      const storage =
        options.storage ?? (options.accessControl ? AES_GCM : 'KeystoreAESGCM_NoAuth');
      const key = keyFor(options.service, storage === AES_GCM, options.securityLevel);
      authorize(key);
      durable(`write entry ${options.service}`, () =>
        entries.set(options.service, {
          username,
          password,
          keyId: model.writesUnreadable ? -1 : key.id,
          storage,
        }),
      );
      return {service: options.service, storage};
    },

    async getGenericPassword(options: {service: string}) {
      alive();
      const entry = entries.get(options.service);
      if (!entry) return false;
      const key = keyFor(options.service, entry.storage === AES_GCM);
      authorize(key);
      if (key.id !== entry.keyId) {
        throw new Error('Decryption failed: Authentication tag verification failed.');
      }
      return {service: options.service, ...entry};
    },

    async resetGenericPassword(options: {service: string}) {
      alive();
      if (model.resetRefused.has(options.service)) {
        throw new Error('the keystore refused the delete');
      }
      if (entries.has(options.service)) {
        durable(`delete key ${options.service}`, () => keys.delete(options.service));
        durable(`delete entry ${options.service}`, () => entries.delete(options.service));
      }
      return true;
    },

    hasGenericPassword: jest.fn(async (options: {service: string}) => {
      alive();
      return entries.has(options.service);
    }),

    async getSupportedBiometryType() {
      return 'Fingerprint';
    },

    __model: model,
  };
}

export type KeychainModel = ReturnType<typeof createKeychainModel>['__model'];
