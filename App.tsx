import React from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CloudProvider } from './src/app/CloudProvider';
import { LibraryProvider } from './src/app/LibraryProvider';
import { PreferencesProvider } from './src/app/PreferencesProvider';
import { SessionProvider } from './src/app/SessionProvider';
import { SnackbarProvider } from './src/components/Snackbar';
import { RootNavigator } from './src/navigation/RootNavigator';

export default function App() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <PreferencesProvider>
          <LibraryProvider>
            <CloudProvider>
              <SessionProvider>
                <SnackbarProvider>
                  <RootNavigator />
                </SnackbarProvider>
              </SessionProvider>
            </CloudProvider>
          </LibraryProvider>
        </PreferencesProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
