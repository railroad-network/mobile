import {useEffect} from 'react';
import {StyleSheet, View} from 'react-native';
import {useQueryClient} from '@tanstack/react-query';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';

import {useTheme} from '../theme';
import {useWalletSession} from '../wallet/WalletSession';
import {OnboardingProvider} from '../screens/onboarding/OnboardingContext';
import {Welcome} from '../screens/onboarding/Welcome';
import {Passphrase} from '../screens/onboarding/Passphrase';
import {BiometricSetup} from '../screens/onboarding/BiometricSetup';
import {GenerateWallet} from '../screens/onboarding/GenerateWallet';
import {WalletReady} from '../screens/onboarding/WalletReady';
import {RecoverChoice} from '../screens/onboarding/RecoverChoice';
import {RecoverFromCircle} from '../screens/onboarding/RecoverFromCircle';
import {RecoverFromExport} from '../screens/onboarding/RecoverFromExport';
import {Home} from '../screens/main/Home';
import {Send} from '../screens/main/Send';
import {Community} from '../screens/main/Community';
import {Standing} from '../screens/main/Standing';
import {Marketplace} from '../screens/main/Marketplace';
import {ListingDetail} from '../screens/main/ListingDetail';
import {CreateListing} from '../screens/main/CreateListing';
import {MyListings} from '../screens/main/MyListings';
import {Inquiries} from '../screens/main/Inquiries';
import {Inquiry} from '../screens/main/Inquiry';
import {Contracts} from '../screens/main/Contracts';
import {Contract} from '../screens/main/Contract';
import {Vouch} from '../screens/main/Vouch';
import {VouchList} from '../screens/main/VouchList';
import {VouchDetail} from '../screens/main/VouchDetail';
import {Governance} from '../screens/main/Governance';
import {StartProposal} from '../screens/main/StartProposal';
import {Emergencies} from '../screens/main/Emergencies';
import {AskForEmergency} from '../screens/main/AskForEmergency';
import {SignCharter} from '../screens/main/SignCharter';
import {Cases} from '../screens/main/Cases';
import {DisputeDetail} from '../screens/main/DisputeDetail';
import {EquivocationCase} from '../screens/main/EquivocationCase';
import {EquivocationCases} from '../screens/main/EquivocationCases';
import {GovProposalDetail} from '../screens/main/GovProposalDetail';
import {History} from '../screens/main/History';
import {Settings} from '../screens/main/Settings';
import {HeldShards} from '../screens/main/HeldShards';
import {HelpRecover} from '../screens/main/HelpRecover';
import {TransactionDetail} from '../screens/main/TransactionDetail';
import {ConfirmReceived} from '../screens/main/ConfirmReceived';
import {Receive} from '../screens/main/Receive';
import {ChangePassphrase} from '../screens/main/ChangePassphrase';
import {ExportWallet} from '../screens/main/ExportWallet';
import {FactoryReset} from '../screens/main/FactoryReset';
import {Diagnostics} from '../screens/main/Diagnostics';
import {JoinNavigator} from '../screens/join/JoinNavigator';
import {PairedStations} from '../screens/main/PairedStations';
import {NotificationSettings} from '../screens/main/NotificationSettings';
import {Lock} from '../screens/main/Lock';
import {RecoveryNavigator} from '../screens/recovery/RecoveryNavigator';
import {
  HomeTabIcon,
  SendTabIcon,
  CommunityTabIcon,
  HistoryTabIcon,
  SettingsTabIcon,
} from '../components/icons/TabIcons';
import type {
  MainStackParamList,
  MainTabParamList,
  OnboardingStackParamList,
  RootStackParamList,
} from './types';

const RootStack = createNativeStackNavigator<RootStackParamList>();
const OnboardingStack = createNativeStackNavigator<OnboardingStackParamList>();
const MainStack = createNativeStackNavigator<MainStackParamList>();
const MainTab = createBottomTabNavigator<MainTabParamList>();

/**
 * Starts a flow that can put another identity on the phone with nothing cached:
 * not every cached read is keyed by address.
 */
function useEmptyQueryCache() {
  const queryClient = useQueryClient();
  useEffect(() => queryClient.clear(), [queryClient]);
}

/**
 * The create-wallet flow (T1.2.2). Wrapped in `OnboardingProvider` so the
 * screens can share transient state (passphrase, biometric choice, the new
 * address) without routing it through navigation params.
 */
function OnboardingNavigator() {
  useEmptyQueryCache();

  return (
    <OnboardingProvider>
      <OnboardingStack.Navigator screenOptions={{headerShown: false}}>
        <OnboardingStack.Screen name="Welcome" component={Welcome} />
        <OnboardingStack.Screen name="RecoverChoice" component={RecoverChoice} />
        <OnboardingStack.Screen
          name="RecoverFromCircle"
          component={RecoverFromCircle}
        />
        <OnboardingStack.Screen
          name="RecoverFromExport"
          component={RecoverFromExport}
        />
        <OnboardingStack.Screen name="Passphrase" component={Passphrase} />
        <OnboardingStack.Screen name="BiometricSetup" component={BiometricSetup} />
        <OnboardingStack.Screen
          name="GenerateWallet"
          component={GenerateWallet}
          options={{gestureEnabled: false}}
        />
        <OnboardingStack.Screen
          name="WalletReady"
          component={WalletReady}
          options={{gestureEnabled: false}}
        />
        <OnboardingStack.Screen
          name="Recovery"
          component={RecoveryNavigator}
          options={{gestureEnabled: false}}
        />
        <OnboardingStack.Screen name="Join" component={JoinNavigator} />
      </OnboardingStack.Navigator>
    </OnboardingProvider>
  );
}

/**
 * The onboarding recover screens, reached from the lock screen. They end by
 * putting the restored wallet in place of the stored one.
 */
function RestoreNavigator() {
  useEmptyQueryCache();

  return (
    <OnboardingProvider replacing>
      <OnboardingStack.Navigator screenOptions={{headerShown: false}}>
        <OnboardingStack.Screen name="RecoverChoice" component={RecoverChoice} />
        <OnboardingStack.Screen
          name="RecoverFromCircle"
          component={RecoverFromCircle}
        />
        <OnboardingStack.Screen
          name="RecoverFromExport"
          component={RecoverFromExport}
        />
        <OnboardingStack.Screen name="Passphrase" component={Passphrase} />
        <OnboardingStack.Screen name="BiometricSetup" component={BiometricSetup} />
        <OnboardingStack.Screen
          name="GenerateWallet"
          component={GenerateWallet}
          options={{gestureEnabled: false}}
        />
      </OnboardingStack.Navigator>
    </OnboardingProvider>
  );
}

/**
 * Bottom-tab main nav: Home / Send / Community / History / Settings (T1.2.1's
 * confirmed 4-tab scope, plus the Community tab added for M1.4's vouching flow).
 */
function MainTabs() {
  const theme = useTheme();

  return (
    <MainTab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.textMuted,
        tabBarStyle: {
          backgroundColor: theme.colors.surfaceRaised,
          borderTopColor: theme.colors.border,
        },
      }}>
      <MainTab.Screen
        name="Home"
        component={Home}
        options={{tabBarIcon: HomeTabIcon}}
      />
      <MainTab.Screen
        name="Send"
        component={Send}
        options={{tabBarIcon: SendTabIcon}}
      />
      <MainTab.Screen
        name="Community"
        component={Community}
        options={{tabBarIcon: CommunityTabIcon}}
      />
      <MainTab.Screen
        name="History"
        component={History}
        options={{tabBarIcon: HistoryTabIcon}}
      />
      <MainTab.Screen
        name="Settings"
        component={Settings}
        options={{tabBarIcon: SettingsTabIcon}}
      />
    </MainTab.Navigator>
  );
}

/**
 * The main app stack: the bottom tabs, with full-screen flows pushed over them.
 * Social-recovery setup (from Settings) lives here so it can cover the tab bar.
 */
function MainNavigator() {
  return (
    <MainStack.Navigator screenOptions={{headerShown: false}}>
      <MainStack.Screen name="Tabs" component={MainTabs} />
      <MainStack.Screen name="Recovery" component={RecoveryNavigator} />
      <MainStack.Screen name="HeldShards" component={HeldShards} />
      <MainStack.Screen name="HelpRecover" component={HelpRecover} />
      <MainStack.Screen name="TransactionDetail" component={TransactionDetail} />
      <MainStack.Screen name="ConfirmReceived" component={ConfirmReceived} />
      <MainStack.Screen name="Receive" component={Receive} />
      <MainStack.Screen name="ChangePassphrase" component={ChangePassphrase} />
      <MainStack.Screen name="ExportWallet" component={ExportWallet} />
      <MainStack.Screen name="FactoryReset" component={FactoryReset} />
      <MainStack.Screen name="Diagnostics" component={Diagnostics} />
      <MainStack.Screen name="Join" component={JoinNavigator} />
      <MainStack.Screen name="PairedStations" component={PairedStations} />
      <MainStack.Screen name="NotificationSettings" component={NotificationSettings} />
      <MainStack.Screen name="Standing" component={Standing} />
      <MainStack.Screen name="Marketplace" component={Marketplace} />
      <MainStack.Screen name="ListingDetail" component={ListingDetail} />
      <MainStack.Screen name="CreateListing" component={CreateListing} />
      <MainStack.Screen name="MyListings" component={MyListings} />
      <MainStack.Screen name="Inquiries" component={Inquiries} />
      <MainStack.Screen name="Inquiry" component={Inquiry} />
      <MainStack.Screen name="Contracts" component={Contracts} />
      <MainStack.Screen name="Contract" component={Contract} />
      <MainStack.Screen name="Vouch" component={Vouch} />
      <MainStack.Screen name="VouchList" component={VouchList} />
      <MainStack.Screen name="VouchDetail" component={VouchDetail} />
      <MainStack.Screen name="Governance" component={Governance} />
      <MainStack.Screen name="StartProposal" component={StartProposal} />
      <MainStack.Screen name="Emergencies" component={Emergencies} />
      <MainStack.Screen name="AskForEmergency" component={AskForEmergency} />
      <MainStack.Screen name="SignCharter" component={SignCharter} />
      <MainStack.Screen name="GovProposalDetail" component={GovProposalDetail} />
      <MainStack.Screen name="DisputeDetail" component={DisputeDetail} />
      <MainStack.Screen name="Cases" component={Cases} />
      <MainStack.Screen name="EquivocationCases" component={EquivocationCases} />
      <MainStack.Screen name="EquivocationCase" component={EquivocationCase} />
    </MainStack.Navigator>
  );
}

/**
 * Top-level routing, driven by {@link useWalletSession}:
 *   - no wallet on this device → onboarding;
 *   - a wallet exists but is not unlocked this session → the lock screen (the
 *     authenticated channel signs every request, so the app unlocks once and
 *     holds the wallet for the foreground session, per T1.3.4);
 *   - a wallet exists and is unlocked → the main app.
 *
 * A `null` existence flag (initial check in flight, or no native SecureStore as
 * under Jest) shows a blank canvas. Onboarding adopts the wallet it creates, so
 * a brand-new user lands unlocked in the main app without a lock-screen detour.
 */
export function RootNavigator() {
  const theme = useTheme();
  const {hasWallet: walletExists, wallet} = useWalletSession();

  if (walletExists === null) {
    return <View style={[styles.fill, {backgroundColor: theme.colors.bg}]} />;
  }

  return (
    <RootStack.Navigator screenOptions={{headerShown: false}}>
      {!walletExists ? (
        <RootStack.Screen name="Onboarding" component={OnboardingNavigator} />
      ) : wallet === null ? (
        <>
          <RootStack.Screen name="Lock" component={Lock} />
          <RootStack.Screen name="Restore" component={RestoreNavigator} />
        </>
      ) : (
        <RootStack.Screen name="Main" component={MainNavigator} />
      )}
    </RootStack.Navigator>
  );
}

const styles = StyleSheet.create({
  fill: {flex: 1},
});
