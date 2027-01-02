/**
 * Wallet home (T1.2.4) — the screen the member sees on every app open: who they
 * are, their balance, the two things they do most (send / request), and their
 * recent activity.
 *
 * Data comes from the ledger hooks (`ledger/useLedger`), which read from the
 * paired station over the authenticated channel (T1.3.4). When no station is
 * paired the screen prompts the member to pair one; pull-to-refresh, offline,
 * and empty states are all wired.
 * Marketplace, reputation, vouching, governance, and the confirmations inbox
 * that the design system's Home also shows are out of scope here (later
 * milestones / T1.2.6).
 */
import {useCallback, useState, useSyncExternalStore} from 'react';
import {Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useFocusEffect} from '@react-navigation/native';

import {
  Amount,
  Badge,
  Banner,
  Button,
  ConnectivityStatus,
  Heading,
  Identicon,
  Text,
} from '../../components';
import {
  dismissUnseenPayments,
  isExpired,
  paymentRole,
  shortAddress,
  stateBadge,
  subscribeUnseenPayments,
  unseenPayments,
  useActivity,
  formatCommons,
  useBalance,
  waitingAmounts,
  useConnectivity,
  useUpdatesTooLarge,
  useIdentity,
  useInbox,
  useMyCases,
  useRefreshCases,
  useRefreshLedger,
  type Transaction,
} from '../../ledger';
import {useActiveStation} from '../../network/useStation';
import {ActivityText, activityLabel} from './ActivityText';
import {BlockedNotice} from './BlockedNotice';
import {casesCopy} from './caseCopy';
import {CaseRows, CasesError, predatesCases} from './CaseList';
import {ChooseStationBanner} from './ChooseStationBanner';
import {EmergencyBanners} from './EmergencyBanners';
import {offlineSentence, unseenPayment} from '../../errors/copy';
import {loadRecoveryConfig} from '../../wallet/recoveryConfig';
import {useVouchNicknames} from '../../wallet/useVouchNicknames';
import type {VouchNicknames} from '../../wallet/vouchNicknames';
import {useTheme, type Theme} from '../../theme';
import type {MainTabScreenProps} from '../../navigation/types';

/** How many recent transactions the home shows before "See all". */
const RECENT_LIMIT = 5;

function UnseenPayments() {
  const theme = useTheme();
  const payments = useSyncExternalStore(subscribeUnseenPayments, unseenPayments);
  if (payments.length === 0) {
    return null;
  }
  return (
    <View style={{paddingHorizontal: theme.spacing.lg, gap: theme.spacing.md}}>
      {payments.map(({row}) => {
        const {title, sentence} = unseenPayment(row.amountCenti, row.counterparty);
        return (
          <Banner key={row.id} variant="success" title={title}>
            {sentence}
          </Banner>
        );
      })}
      <Button variant="ghost" size="sm" onPress={dismissUnseenPayments}>
        Got it
      </Button>
    </View>
  );
}

function WaitingForYou({
  history,
  navigation,
}: {
  history: Transaction[];
  navigation: MainTabScreenProps<'Home'>['navigation'];
}) {
  const theme = useTheme();
  const {data, error, isError} = useMyCases();
  const refresh = useRefreshCases();
  useFocusEffect(refresh);

  const heading = (count: number) => (
    <View style={[styles.sectionHead, {paddingHorizontal: theme.spacing.lg}]}>
      <Heading level="headingSmall">{casesCopy.waiting}</Heading>
      {count > 0 && (
        <Badge variant="warning" size="sm">
          {casesCopy.count(count)}
        </Badge>
      )}
    </View>
  );

  if (isError) {
    return predatesCases(error) ? null : (
      <View style={{gap: theme.spacing.sm}}>
        {heading(0)}
        <View style={{paddingHorizontal: theme.spacing.lg}}>
          <CasesError error={error} />
        </View>
      </View>
    );
  }
  if (data === undefined || data.cards.length + data.more === 0) {
    return null;
  }
  const asking = data.cards.filter(card => card.your_move !== null);
  return (
    <View>
      {asking.length > 0 && (
        <>
          {heading(asking.length)}
          <CaseRows cards={asking} history={history} navigation={navigation} />
        </>
      )}
      {data.more > 0 && (
        <Text
          variant="caption"
          color={theme.colors.textSecondary}
          style={{paddingHorizontal: theme.spacing.lg}}>
          {casesCopy.more(data.more)}
        </Text>
      )}
      {(data.cards.length > asking.length || data.more > 0) && (
        <Button variant="ghost" size="sm" onPress={() => navigation.navigate('Cases')}>
          {casesCopy.yourCases}
        </Button>
      )}
    </View>
  );
}

export function Home({navigation}: MainTabScreenProps<'Home'>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const identity = useIdentity();
  const balance = useBalance();
  const activity = useActivity();
  const waiting = waitingAmounts(activity.data ?? [], Math.floor(Date.now() / 1000));
  const inbox = useInbox();
  const connectivity = useConnectivity();
  const updatesTooLarge = useUpdatesTooLarge();
  const refreshLedger = useRefreshLedger();
  const refreshCases = useRefreshCases();
  const nicknames = useVouchNicknames();
  const {station, isLoading: stationLoading, needsChoice} = useActiveStation();
  // No station paired yet: the reads have nothing to talk to. Prompt to pair
  // rather than leave the balance an unexplained dash.
  const noStation = !stationLoading && station === null;

  // Nudge to set up social recovery until it exists. `null` = not set up;
  // `undefined` = not checked yet (don't flash the banner before the first read).
  // Re-checked every time Home regains focus, so completing setup clears it and a
  // fresh load re-surfaces it. Dismissal is session-scoped (see below).
  const [recoverySetUp, setRecoverySetUp] = useState<boolean | undefined>(undefined);
  const [recoveryDismissed, setRecoveryDismissed] = useState(false);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadRecoveryConfig()
        .then(c => active && setRecoverySetUp(c !== null))
        .catch(() => active && setRecoverySetUp(false));
      return () => {
        active = false;
      };
    }, []),
  );
  // Show once we know it isn't set up and the user hasn't dismissed it this
  // session. "Set up later" only hides it until the next fresh Home load (app
  // relaunch), never permanently — it returns until recovery actually exists.
  const showRecoveryNudge = recoverySetUp === false && !recoveryDismissed;

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    // The spinner does not wait for the cases: a station can be slow with them.
    refreshCases();
    try {
      await refreshLedger();
    } finally {
      setRefreshing(false);
    }
  }, [refreshLedger, refreshCases]);

  const name =
    identity.data?.nickname ??
    (identity.data ? shortAddress(identity.data.address) : '…');
  const items = activity.data ?? [];
  const recent = items.slice(0, RECENT_LIMIT);
  const inboxItems = inbox.data ?? [];

  const hero = heroColors(theme);

  return (
    <View style={[styles.fill, {backgroundColor: theme.colors.bg}]}>
      {/* Header — identity + connectivity */}
      <View
        style={[
          styles.header,
          {paddingTop: insets.top + theme.spacing.sm, paddingHorizontal: theme.spacing.lg},
        ]}>
        <Identicon seed={identity.data?.address ?? name} size={44} />
        <View style={styles.headerText}>
          <Text variant="mono" color={theme.colors.text} numberOfLines={1} style={styles.name}>
            {name}
          </Text>
          {identity.data?.community !== undefined && (
            <Text variant="caption" color={theme.colors.textSecondary} numberOfLines={1}>
              {identity.data.community}
            </Text>
          )}
        </View>
        <ConnectivityStatus
          level={connectivity.level}
          showLabel={connectivity.isOffline || connectivity.isConnecting}
        />
      </View>

      <ScrollView
        style={styles.fill}
        contentContainerStyle={{
          paddingBottom: insets.bottom + theme.spacing.xl,
          gap: theme.spacing.md,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.textMuted}
          />
        }>
        <EmergencyBanners
          style={{paddingHorizontal: theme.spacing.lg}}
          onOpen={() => navigation.navigate('Emergencies')}
        />
        <UnseenPayments />
        {needsChoice ? (
          <View style={{paddingHorizontal: theme.spacing.lg}}>
            <ChooseStationBanner onChoose={() => navigation.navigate('PairedStations')} />
          </View>
        ) : noStation ? (
          <View style={{paddingHorizontal: theme.spacing.lg}}>
            <Banner
              variant="info"
              title="Connect to a station"
              action={
                <Button
                  variant="primary"
                  size="sm"
                  onPress={() => navigation.navigate('Join', {origin: 'settings'})}>
                  Find a station
                </Button>
              }>
              Pair with a Railroad station on your network to see your balance and send Commons.
            </Banner>
          </View>
        ) : connectivity.isOffline ? (
          <View style={{paddingHorizontal: theme.spacing.lg}}>
            <Banner variant="warning" title="You’re offline">
              {offlineSentence(balance.data !== undefined)}
            </Banner>
          </View>
        ) : (
          updatesTooLarge && (
            <View style={{paddingHorizontal: theme.spacing.lg}}>
              <Banner variant="warning" title="Live updates have stopped">
                Your station has more waiting than this phone can accept in one
                reply. Pull down to refresh your balance and activity.
              </Banner>
            </View>
          )
        )}

        {/* Bootstrap grace — a young community running under relaxed rules until
            enough members are established: any member may confirm a Tier-2 payment
            (T1.8.6), and the founders stand in as the electorate for governance and
            disputes (T1.11.2 / ADR-0015). */}
        {identity.data?.bootstrap?.inGrace === true && (
          <View style={{paddingHorizontal: theme.spacing.lg}}>
            <Banner variant="warning" title="New community — in bootstrap grace">
              Until {identity.data.bootstrap.threshold} members build up standing, this community
              runs under bootstrap rules: anyone here can confirm larger (Tier 2) payments, and its
              founders stand in as the voters and jurors for governance and disputes. Both tighten
              once {identity.data.bootstrap.threshold} members are established.
            </Banner>
          </View>
        )}

        {/* Protect the account — nudge social-recovery setup until it exists
            (T1.11.1). Dismissible per session; returns on a fresh load. */}
        {showRecoveryNudge && (
          <View style={{paddingHorizontal: theme.spacing.lg}}>
            <Banner
              variant="warning"
              title="Protect your account"
              action={
                <View style={styles.nudgeActions}>
                  <Button
                    variant="primary"
                    size="sm"
                    onPress={() => navigation.navigate('Recovery', {origin: 'settings'})}>
                    Set up recovery
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onPress={() => setRecoveryDismissed(true)}>
                    Set up later
                  </Button>
                </View>
              }>
              Set up social recovery so trusted people can help you back into your
              account if you lose this phone. Without it, you would need a wallet
              export you saved, and its passphrase.
            </Banner>
          </View>
        )}

        {/* Balance hero */}
        <View style={{paddingHorizontal: theme.spacing.lg}}>
          <View style={[styles.balCard, {backgroundColor: hero.bg}]}>
            <Text variant="label" color={theme.colors.accent} style={styles.balLabel}>
              YOUR BALANCE
            </Text>
            <View style={styles.balAmount}>
              {balance.data ? (
                <Amount
                  centi={balance.data.centi}
                  size="xl"
                  colored={false}
                  color={hero.fg}
                  signed={balance.data.centi < 0}
                />
              ) : (
                <Text variant="displayLarge" color={hero.fg}>
                  —
                </Text>
              )}
            </View>
            {balance.data && balance.data.centi < 0 && (
              <Text variant="caption" color={hero.fgMuted} style={styles.balSub}>
                Minus means you have paid out more than you have been paid. It goes up again when
                someone pays you.
              </Text>
            )}
            {waiting.outCenti > 0 && (
              <Text variant="body" color={hero.fg}>
                Waiting to go out: {formatCommons(waiting.outCenti)}
              </Text>
            )}
            {waiting.inCenti > 0 && (
              <Text variant="body" color={hero.fg}>
                Waiting to come in: {formatCommons(waiting.inCenti)}
              </Text>
            )}
            {waiting.outCenti > 0 && balance.data && (
              <Text variant="caption" color={hero.fgMuted}>
                Balance after what’s waiting to go out:{' '}
                {formatCommons(balance.data.centi - waiting.outCenti)}
              </Text>
            )}
          </View>
        </View>

        {/* Quick actions */}
        <View style={[styles.actions, {paddingHorizontal: theme.spacing.lg}]}>
          <View style={styles.actionItem}>
            <Button variant="primary" size="lg" fullWidth onPress={() => navigation.navigate('Send')}>
              Send
            </Button>
          </View>
          <View style={styles.actionItem}>
            <Button variant="secondary" size="lg" fullWidth onPress={() => navigation.navigate('Receive')}>
              Request
            </Button>
          </View>
        </View>

        <BlockedNotice paymentWaits={inboxItems.some(tx => !isExpired(tx))} />

        <WaitingForYou history={items} navigation={navigation} />

        {/* Inbox — incoming proposals awaiting confirmation (T1.2.6) */}
        {inboxItems.length > 0 && (
          <View>
            <View style={[styles.sectionHead, {paddingHorizontal: theme.spacing.lg}]}>
              <Heading level="headingSmall">To confirm</Heading>
              <Badge variant="warning" size="sm">
                {`${inboxItems.length} waiting`}
              </Badge>
            </View>
            {inboxItems.map(tx => (
              <InboxRow
                key={tx.id}
                tx={tx}
                nicknames={nicknames}
                onPress={() => navigation.navigate('ConfirmReceived', {id: tx.id})}
              />
            ))}
          </View>
        )}

        {/* Recent activity */}
        <View style={[styles.sectionHead, {paddingHorizontal: theme.spacing.lg}]}>
          <Heading level="headingSmall">Recent activity</Heading>
          {items.length > 0 && (
            <Text
              variant="label"
              color={theme.colors.textLink}
              onPress={() => navigation.navigate('History')}
              accessibilityRole="button"
              accessibilityLabel="See all activity">
              See all
            </Text>
          )}
        </View>

        {activity.isLoading ? (
          <View style={{paddingHorizontal: theme.spacing.lg}}>
            <Text variant="body" color={theme.colors.textMuted}>
              Loading your activity…
            </Text>
          </View>
        ) : recent.length === 0 ? (
          <EmptyActivity />
        ) : (
          <View>
            {recent.map(tx => (
              <ActivityRow
                key={tx.id}
                tx={tx}
                nicknames={nicknames}
                onPress={() => navigation.navigate('TransactionDetail', {id: tx.id})}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

type RowProps = {tx: Transaction; nicknames: VouchNicknames; onPress: () => void};

function ActivityRow({tx, nicknames, onPress}: RowProps) {
  const theme = useTheme();
  const badge = stateBadge(tx.state);
  // NativeWind drops a function-form `style` on Pressable, so track the pressed
  // state ourselves and pass a plain array style (see the Button primitive).
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={activityLabel(tx, nicknames, badge.label)}
      style={[
        styles.row,
        {
          paddingHorizontal: theme.spacing.lg,
          borderTopColor: theme.colors.border,
          backgroundColor: pressed ? theme.colors.surfaceSunken : 'transparent',
        },
      ]}>
      <Identicon seed={tx.counterpartyAddress} size={40} radius={11} />
      <View style={styles.rowMain}>
        <ActivityText tx={tx} nicknames={nicknames} />
      </View>
      <View style={styles.rowRight}>
        <Amount centi={tx.amountCenti} size="sm" />
        <Badge variant={badge.variant} size="sm" dot>
          {badge.label}
        </Badge>
      </View>
    </Pressable>
  );
}

function InboxRow({tx, nicknames, onPress}: RowProps) {
  const theme = useTheme();
  const expired = isExpired(tx);
  // A payment request is kept in the inbox — confirming it is how the member
  // pays — but it reads as a request and asks "Pay?" rather than "Confirm".
  const isRequest = paymentRole(tx) === 'requesting_from_you';
  const action = isRequest ? 'Pay?' : 'Confirm';
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={activityLabel(
        tx,
        nicknames,
        expired ? 'expired' : isRequest ? 'payment request' : 'confirm',
      )}
      style={[
        styles.row,
        {
          paddingHorizontal: theme.spacing.lg,
          borderTopColor: theme.colors.border,
          backgroundColor: pressed ? theme.colors.surfaceSunken : 'transparent',
        },
      ]}>
      <Identicon seed={tx.counterpartyAddress} size={40} radius={11} />
      <View style={styles.rowMain}>
        <ActivityText tx={tx} nicknames={nicknames} />
      </View>
      <View style={styles.rowRight}>
        <Amount centi={tx.amountCenti} size="sm" />
        <Badge variant={expired ? 'neutral' : 'warning'} size="sm" dot>
          {expired ? 'Expired' : action}
        </Badge>
      </View>
    </Pressable>
  );
}

function EmptyActivity() {
  const theme = useTheme();
  return (
    <View style={[styles.empty, {paddingHorizontal: theme.spacing.xl}]}>
      <Heading level="headingSmall" style={styles.emptyTitle}>
        No transactions yet
      </Heading>
      <Text variant="body" color={theme.colors.textSecondary} style={styles.emptyText}>
        Send or receive Commons to get started.
      </Text>
    </View>
  );
}

/** The balance hero is a dark "ink" card in light mode, a raised card in dark. */
function heroColors(theme: Theme): {bg: string; fg: string; fgMuted: string} {
  if (theme.scheme === 'light') {
    return {bg: theme.colors.text, fg: theme.colors.textInverse, fgMuted: 'rgba(251, 248, 242, 0.66)'};
  }
  return {bg: theme.colors.surfaceRaised, fg: theme.colors.text, fgMuted: theme.colors.textSecondary};
}

const styles = StyleSheet.create({
  fill: {flex: 1},
  header: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 16},
  headerText: {flex: 1, minWidth: 0},
  name: {fontWeight: '600', fontSize: 16},
  balCard: {borderRadius: 20, padding: 22},
  balLabel: {letterSpacing: 1, fontWeight: '700'},
  balAmount: {marginTop: 10, marginBottom: 6},
  balSub: {lineHeight: 17},
  actions: {flexDirection: 'row', gap: 12},
  actionItem: {flex: 1},
  nudgeActions: {flexDirection: 'row', alignItems: 'center', gap: 8},
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  row: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1},
  rowMain: {flex: 1, minWidth: 0},
  rowRight: {alignItems: 'flex-end', gap: 4},
  empty: {alignItems: 'center', paddingVertical: 40},
  emptyTitle: {marginBottom: 6},
  emptyText: {textAlign: 'center'},
});
