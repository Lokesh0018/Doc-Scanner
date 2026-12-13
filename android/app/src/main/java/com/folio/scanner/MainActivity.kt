package com.folio.scanner

import android.os.Bundle
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  override fun getMainComponentName(): String = "Folio"

  override fun onCreate(savedInstanceState: Bundle?) {
    // Native splash: shown only until the first frame. No artificial delay.
    installSplashScreen()
    // Pass null so react-native-screens does not try to restore fragments after process death;
    // the JS session state is restored by the app itself.
    super.onCreate(null)
  }

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    DefaultReactActivityDelegate(this, mainComponentName)
}
