import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { DefaultTheme, NavigationContainer, type Theme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
import { View } from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { Icon, type IconName } from '../components/Icon';
import { CameraScreen } from '../screens/CameraScreen';
import { ChangePasswordScreen } from '../screens/ChangePasswordScreen';
import { AddDeviceScreen, CloudDevicesScreen } from '../screens/CloudDevicesScreen';
import { ConnectScreen } from '../screens/ConnectScreen';
import { CropScreen } from '../screens/CropScreen';
import { DocumentDetailScreen } from '../screens/DocumentDetailScreen';
import { DocumentsScreen } from '../screens/DocumentsScreen';
import { EnhanceScreen } from '../screens/EnhanceScreen';
import { ExportScreen } from '../screens/ExportScreen';
import { ExportSuccessScreen } from '../screens/ExportSuccessScreen';
import { HomeScreen } from '../screens/HomeScreen';
import { ImportReviewScreen } from '../screens/ImportReviewScreen';
import { PagesScreen } from '../screens/PagesScreen';
import { PdfCompressScreen } from '../screens/PdfCompressScreen';
import { PdfSignScreen } from '../screens/PdfSignScreen';
import { SignatureCaptureScreen } from '../screens/SignatureCaptureScreen';
import { SignatureEditorScreen } from '../screens/SignatureEditorScreen';
import { SignaturesScreen } from '../screens/SignaturesScreen';
import { PdfMergeScreen } from '../screens/PdfMergeScreen';
import { PdfPagesScreen } from '../screens/PdfPagesScreen';
import { PdfPickerScreen } from '../screens/PdfPickerScreen';
import { PdfPreviewScreen } from '../screens/PdfPreviewScreen';
import { PdfViewerScreen } from '../screens/PdfViewerScreen';
import { QrGeneratorScreen } from '../screens/QrGeneratorScreen';
import { QrHistoryScreen } from '../screens/QrHistoryScreen';
import { QrScannerScreen } from '../screens/QrScannerScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { ToolsScreen } from '../screens/ToolsScreen';
import { fonts, immersive, paper } from '../theme';
import type { RootStackParamList, TabParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

const theme: Theme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: paper.accent,
    background: paper.canvas,
    card: paper.surface,
    text: paper.textPrimary,
    border: paper.border,
    notification: paper.accent,
  },
};

const TAB_ICON: Record<keyof TabParamList, IconName> = {
  Home: 'scan',
  Documents: 'pages',
  Tools: 'tools',
  Settings: 'settings',
};

/** Stable icon renderers (not defined during render). */
const tabIcon = (name: keyof TabParamList) => TAB_ICON_RENDERERS[name];
const TAB_ICON_RENDERERS = Object.fromEntries(
  (Object.keys(TAB_ICON) as (keyof TabParamList)[]).map(name => [
    name,
    ({ color }: { color: string }) => <Icon name={TAB_ICON[name]} color={color} />,
  ]),
) as Record<keyof TabParamList, (p: { color: string }) => React.ReactNode>;

function Tabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: paper.accent,
        tabBarInactiveTintColor: paper.textSecondary,
        tabBarStyle: {
          backgroundColor: paper.surface,
          borderTopColor: paper.border,
          height: 64,
        },
        tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 12 },
        tabBarIcon: tabIcon(route.name),
        sceneStyle: { backgroundColor: paper.canvas },
      })}
    >
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Documents" component={DocumentsScreen} />
      <Tab.Screen name="Tools" component={ToolsScreen} />
      <Tab.Screen name="Settings" component={SettingsScreen} />
    </Tab.Navigator>
  );
}

/**
 * Tabs for browsing; full-screen stacks for the scanner flow (DESIGN_SPEC v2 §7.1).
 * Sign-in is required: until the phone has an account session (kept on the phone, so it works offline),
 * only the sign-in screen exists. Signing out, or the server ending the session, returns here.
 */
export function RootNavigator() {
  const cloud = useCloud();
  if (!cloud.ready) {
    // Saved session still loading: show nothing rather than flashing the app or the sign-in screen.
    return <View style={{ flex: 1, backgroundColor: paper.canvas }} />;
  }
  const signedIn = !!cloud.connection && cloud.status !== 'revoked';
  if (!signedIn) {
    return (
      <NavigationContainer theme={theme}>
        <Stack.Navigator
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: paper.canvas } }}
        >
          <Stack.Screen name="Connect" component={ConnectScreen} />
        </Stack.Navigator>
      </NavigationContainer>
    );
  }
  return (
    <NavigationContainer theme={theme}>
      <Stack.Navigator
        initialRouteName="Tabs"
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
          animationDuration: 280,
          contentStyle: { backgroundColor: paper.canvas },
        }}
      >
        <Stack.Screen name="Tabs" component={Tabs} />
        <Stack.Screen
          name="Camera"
          component={CameraScreen}
          options={{ animation: 'fade', contentStyle: { backgroundColor: immersive.bg } }}
        />
        <Stack.Screen name="ImportReview" component={ImportReviewScreen} />
        <Stack.Screen
          name="Crop"
          component={CropScreen}
          options={{ animation: 'fade', contentStyle: { backgroundColor: immersive.bg } }}
        />
        <Stack.Screen name="Enhance" component={EnhanceScreen} />
        <Stack.Screen name="Pages" component={PagesScreen} />
        <Stack.Screen name="PdfPreview" component={PdfPreviewScreen} />
        <Stack.Screen
          name="Export"
          component={ExportScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="ExportSuccess"
          component={ExportSuccessScreen}
          options={{ animation: 'fade', gestureEnabled: false }}
        />
        <Stack.Screen name="DocumentDetail" component={DocumentDetailScreen} />
        <Stack.Screen
          name="PdfViewer"
          component={PdfViewerScreen}
          options={{ animation: 'fade', contentStyle: { backgroundColor: immersive.bg } }}
        />
        <Stack.Screen name="PdfMerge" component={PdfMergeScreen} />
        <Stack.Screen name="PdfPages" component={PdfPagesScreen} />
        <Stack.Screen name="PdfCompress" component={PdfCompressScreen} />
        <Stack.Screen name="PdfPicker" component={PdfPickerScreen} />
        <Stack.Screen name="PdfSign" component={PdfSignScreen} />
        <Stack.Screen name="Signatures" component={SignaturesScreen} />
        <Stack.Screen
          name="SignatureCapture"
          component={SignatureCaptureScreen}
          options={{ animation: 'fade', contentStyle: { backgroundColor: immersive.bg } }}
        />
        <Stack.Screen name="SignatureEditor" component={SignatureEditorScreen} />
        <Stack.Screen
          name="Connect"
          component={ConnectScreen}
          options={{ animation: 'slide_from_bottom' }}
        />
        <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} />
        <Stack.Screen name="CloudDevices" component={CloudDevicesScreen} />
        <Stack.Screen name="AddDevice" component={AddDeviceScreen} />
        <Stack.Screen
          name="QrScanner"
          component={QrScannerScreen}
          options={{ animation: 'fade', contentStyle: { backgroundColor: immersive.bg } }}
        />
        <Stack.Screen name="QrGenerator" component={QrGeneratorScreen} />
        <Stack.Screen name="QrHistory" component={QrHistoryScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
