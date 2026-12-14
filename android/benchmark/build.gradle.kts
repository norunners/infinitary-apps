plugins {
    alias(libs.plugins.android.test)
    alias(libs.plugins.baselineprofile)
}

// The app's Macrobenchmark journeys and the generator of its Baseline Profile (docs/android-build.md, "Frame timing").
// They run on a device or emulator joined to a disposable test home, whose join link and control address arrive as
// instrumentation arguments; without them each journey is skipped.
android {
    namespace = "com.getinfinitary.benchmark"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        minSdk = 29
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // The journeys run on emulators, which Macrobenchmark refuses by default; their timings compare two runs on the
        // same emulator, never a phone's frame budget (docs/android-build.md, "Frame timing").
        testInstrumentationRunnerArguments["androidx.benchmark.suppressErrors"] = "EMULATOR"
    }

    targetProjectPath = ":app"

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

baselineProfile {
    useConnectedDevices = true
}

dependencies {
    implementation(libs.androidx.test.ext.junit)
    implementation(libs.androidx.test.runner)
    implementation(libs.uiautomator)
    implementation(libs.benchmark.macro.junit4)
}
