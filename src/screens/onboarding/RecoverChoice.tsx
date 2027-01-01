/**
 * Recover an existing identity onto this device (ADR-0016): the fork between the
 * two ways a member gets their key back after losing a phone.
 *
 *   - **From my recovery circle** — the member set up social recovery earlier and
 *     handed shards to people they trust. This device runs the reconstruction
 *     ceremony (`RecoverFromCircle`): it shows a request, the holders scan it and
 *     hand back responses, and any `RECOVERY_THRESHOLD` of them rebuild the key
 *     here — never on the station (ADR-0006).
 *   - **From an exported wallet** — the member kept a copy of their sealed
 *     `.rrnwallet` export (Settings → Export wallet). `RecoverFromExport` opens it
 *     with its passphrase.
 *
 * Both land in the same tail as a new wallet — set a passphrase for *this* device,
 * choose biometrics, then join/re-pair — so the recovered identity is sealed
 * afresh here and the old device's secret is never carried over.
 *
 * Both rebuild the same key, and a station pairs by key. So the member is first
 * asked whether somebody else can open the old phone, and where they can,
 * neither way is offered.
 *
 * The lock screen opens this too, for a wallet the phone will no longer release.
 * It then says what happened and offers no new identity.
 */
import {useState} from 'react';
import {Pressable, View} from 'react-native';

import {Button, Card, Heading, Text} from '../../components';
import {useTheme} from '../../theme';
import type {OnboardingScreenProps} from '../../navigation/types';
import {useOnboarding} from './OnboardingContext';
import {OnboardingScaffold} from './OnboardingScaffold';
import {recoveryAdviceCopy as copy} from './recoveryAdviceCopy';

export function RecoverChoice({
  navigation,
}: OnboardingScreenProps<'RecoverChoice'>) {
  const theme = useTheme();
  const {replacing, setRecoveredWallet} = useOnboarding();
  // A wallet this phone would not release has not left the member's hands.
  const [oldPhone, setOldPhone] = useState<'unasked' | 'safe' | 'exposed'>(
    replacing ? 'safe' : 'unasked',
  );

  // Bail out of recovery straight into fresh wallet creation, mirroring Welcome's
  // "Create my wallet": drop any identity an abandoned recovery attempt left in
  // the flow so the generate step seals a new keypair, not that one.
  function createNew() {
    setRecoveredWallet(null);
    navigation.navigate('Passphrase');
  }

  return (
    <OnboardingScaffold
      onBack={() => navigation.goBack()}
      footer={
        replacing ? undefined : (
          <Button variant="ghost" size="lg" fullWidth onPress={createNew}>
            Create a new wallet instead
          </Button>
        )
      }>
      <Heading level="headingMedium" style={{marginBottom: theme.spacing.sm}}>
        {replacing ? 'Restore this wallet' : 'Recover your identity'}
      </Heading>
      {oldPhone === 'unasked' && (
        <View style={{gap: theme.spacing.md}}>
          <Heading level="headingSmall">{copy.question}</Heading>
          <Text variant="body" color={theme.colors.textSecondary}>
            {copy.stolen}
          </Text>
          <Text variant="body" color={theme.colors.textSecondary}>
            {copy.countsAsYes}
          </Text>
          <Button variant="secondary" size="lg" fullWidth onPress={() => setOldPhone('safe')}>
            {copy.nobody}
          </Button>
          <Button variant="secondary" size="lg" fullWidth onPress={() => setOldPhone('exposed')}>
            {copy.somebody}
          </Button>
        </View>
      )}

      {oldPhone === 'exposed' && (
        <View style={{gap: theme.spacing.md}}>
          <Heading level="headingSmall">{copy.doNot}</Heading>
          {[copy.whyNot, copy.whatToDo, copy.whatStays].map(sentence => (
            <Text key={sentence} variant="body" color={theme.colors.textSecondary}>
              {sentence}
            </Text>
          ))}
          <Button variant="ghost" size="md" fullWidth onPress={() => setOldPhone('unasked')}>
            {copy.back}
          </Button>
        </View>
      )}

      {oldPhone === 'safe' && (
        <>
          <Text
            variant="body"
            color={theme.colors.textSecondary}
            style={{marginBottom: theme.spacing.xl}}>
            {replacing
              ? 'Your phone did not release the wallet stored on it. To bring your identity back you need a wallet export you saved, or enough people from your recovery circle. Nothing on this phone changes until the restored wallet is saved, and recovery pieces you hold for other people stay.'
              : 'Getting back into an identity you already have — from the people you trusted with recovery, or from a wallet export you saved.'}
          </Text>

          <View style={{gap: theme.spacing.md}}>
            <Pressable
              onPress={() => navigation.navigate('RecoverFromCircle')}
              accessibilityRole="button"
              accessibilityLabel="Recover from my recovery circle">
              <Card style={{gap: theme.spacing.xs}}>
                <Heading level="headingSmall">From my recovery circle</Heading>
                <Text variant="body" color={theme.colors.textSecondary}>
                  Rebuild your key with help from the people you gave recovery shards
                  to. You'll need enough of them with you in person, or able to read
                  a code back to you by voice.
                </Text>
              </Card>
            </Pressable>

            <Pressable
              onPress={() => navigation.navigate('RecoverFromExport')}
              accessibilityRole="button"
              accessibilityLabel="Recover from an exported wallet">
              <Card style={{gap: theme.spacing.xs}}>
                <Heading level="headingSmall">From an exported wallet</Heading>
                <Text variant="body" color={theme.colors.textSecondary}>
                  Paste a wallet export you saved earlier and unlock it with the
                  passphrase it was exported under.
                </Text>
              </Card>
            </Pressable>
          </View>
        </>
      )}
    </OnboardingScaffold>
  );
}
