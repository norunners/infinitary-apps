package com.getinfinitary.app

import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowWindowManagerImpl
import java.util.concurrent.Executor
import java.util.function.Consumer

/**
 * Windows with the system's window blur on, as an Android 12 or later phone has by default. Robolectric's own windows
 * answer that blur is off, and tell a listener so the moment it is added, so without this no test can see the frost hold.
 */
@Implements(className = "android.view.WindowManagerImpl", isInAndroidSdk = false)
class BlurOnWindows : ShadowWindowManagerImpl() {
    @Implementation(minSdk = 31) protected fun isCrossWindowBlurEnabled(): Boolean = true

    @Implementation(minSdk = 31)
    protected fun addCrossWindowBlurEnabledListener(executor: Executor, listener: Consumer<Boolean>) {
        executor.execute { listener.accept(true) }
    }

    @Implementation(minSdk = 31) protected fun removeCrossWindowBlurEnabledListener(listener: Consumer<Boolean>) {}
}
