/**
 * The lock screen: unlock the wallet to enter the app (T1.3.4).
 *
 * The authenticated station channel signs every request — including reads — so
 * the app holds the unlocked wallet for the foreground session rather than
 * prompting per action. This screen is that one prompt: it gates the main app
 * whenever a wallet exists but is not unlocked (fresh launch, or after the app
 * was backgrounded). On success the wallet is held in the {@link WalletSession}
 * and routing swaps to the main stack; the encrypted wallet at rest is untouched.
 * When the phone will not release the wallet at all, it also offers a restore.
 * Nothing stored is shown here or on the way there.
 *
 * Rendered on the dark "night" canvas — the same brand moment as onboarding
 * ("travel by night, follow the North Star"), independent of the OS theme.
 */
import {useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {Button, Field, Heading, StarMark, Text} from '../../components';
import {hasDrafts} from '../../ledger/drafts';
import {darkColors, NightTheme} from '../../theme';
import type {RootScreenProps} from '../../navigation/types';
import {useWalletSession, type UnlockResult} from '../../wallet/WalletSession';

const ERRORS: Partial<Record<UnlockResult, string>> = {
  'wrong-passphrase': 'That passphrase didn’t unlock your wallet.',
  unreadable:
    'Your phone did not release the wallet, so your passphrase was not checked. Try again first. If you removed only your fingerprint or face, add one again in the phone’s settings. If the screen lock was removed while the fingerprint lock was on, this phone can no longer open the wallet, and you can restore it.',
};

export function Lock({navigation}: RootScreenProps<'Lock'>) {
  const {unlock} = useWalletSession();
  const [passphrase, setPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [outcome, setOutcome] = useState<UnlockResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function attemptUnlock() {
    if (passphrase.length === 0 || busy) {
      return;
    }
    setBusy(true);
    setOutcome(null);
    const result = await unlock(passphrase);
    // On success this component unmounts (routing swaps to the main stack), so
    // there is nothing to reset.
    if (result === 'unlocked') {
      return;
    }
    if (result === 'wrong-passphrase') {
      setPassphrase('');
    }
    setOutcome(result);
    setBusy(false);
  }

  return (
    <NightTheme>
      <SafeAreaView style={styles.fill}>
        <View style={styles.body}>
          <View style={styles.mark}>
            <StarMark size={64} color={darkColors.accent} />
          </View>
          <Heading level="headingMedium" color={darkColors.text} style={styles.title}>
            Welcome back
          </Heading>
          <Text variant="body" color={darkColors.textSecondary} style={styles.subtitle}>
            Unlock your wallet to continue.
          </Text>
          {hasDrafts() && (
            <Text variant="caption" color={darkColors.textSecondary} style={styles.subtitle}>
              What you were typing is kept until you unlock.
            </Text>
          )}
          <Field
            label="Passphrase"
            value={passphrase}
            onChangeText={t => {
              setPassphrase(t);
              if (outcome !== null) setOutcome(null);
            }}
            error={outcome === null ? undefined : ERRORS[outcome]}
            hint={
              outcome === 'prompt-not-passed'
                ? 'The fingerprint or face check was not completed. Try again.'
                : undefined
            }
            secureTextEntry={!showPass}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="off"
            textContentType="none"
            importantForAutofill="no"
            onSubmitEditing={attemptUnlock}
            returnKeyType="go"
            autoFocus
            suffix={
              <Text
                variant="label"
                color={darkColors.accent}
                onPress={() => setShowPass(s => !s)}
                accessibilityRole="button"
                accessibilityLabel={showPass ? 'Hide passphrase' : 'Show passphrase'}>
                {showPass ? 'Hide' : 'Show'}
              </Text>
            }
          />
        </View>
        <View style={styles.footer}>
          <Button
            variant="accent"
            size="lg"
            fullWidth
            loading={busy}
            disabled={passphrase.length === 0}
            onPress={attemptUnlock}>
            Unlock
          </Button>
          {outcome === 'unreadable' && (
            <Text
              variant="label"
              color={darkColors.text}
              onPress={() => navigation.navigate('Restore')}
              accessibilityRole="button"
              accessibilityLabel="Restore this wallet"
              style={styles.restoreLink}>
              Restore this wallet
            </Text>
          )}
        </View>
      </SafeAreaView>
    </NightTheme>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: darkColors.bg,
  },
  body: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  mark: {
    marginBottom: 28,
  },
  title: {
    marginBottom: 8,
  },
  subtitle: {
    marginBottom: 28,
  },
  footer: {
    paddingHorizontal: 24,
    paddingBottom: 16,
  },
  restoreLink: {
    textAlign: 'center',
    paddingVertical: 14,
  },
});
