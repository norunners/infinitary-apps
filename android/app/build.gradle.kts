plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.roborazzi)
    alias(libs.plugins.play.publisher)
    alias(libs.plugins.baselineprofile)
}

// android-release.yml hands the release build its version and Play's upload key (docs/android.md, "Releases on
// Google Play"); every other build keeps the placeholders and stays unsigned for release. Play App Signing holds the
// key the installed app is signed with, so this key only proves an upload came from us.
val releaseVersionCode = providers.gradleProperty("infinitary.versionCode").map(String::toInt)
val releaseVersionName = providers.gradleProperty("infinitary.versionName")
val uploadKeystore = providers.environmentVariable("INFINITARY_UPLOAD_KEYSTORE")
val uploadKeyPassword = providers.environmentVariable("INFINITARY_UPLOAD_KEY_PASSWORD")

android {
    namespace = "com.getinfinitary.app"
    // Compose 1.13 and androidx.core 1.19 compile only against API 37.1 or later.
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "com.getinfinitary.app"
        minSdk = 29
        // Play requires apps to target API level 36 from August 31, 2026.
        targetSdk = 36
        versionCode = releaseVersionCode.getOrElse(1)
        versionName = releaseVersionName.getOrElse("0.0.0")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildFeatures { compose = true }

    signingConfigs {
        // Every debug build, on any computer or runner, signs with this one public debug key, so the Firebase API key's
        // restriction to the app's signing certificates names one debug certificate (docs/android.md, "Card alerts").
        // It signs nothing released: Play App Signing holds the release key.
        getByName("debug") {
            storeFile = file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
        if (uploadKeystore.isPresent) {
            create("upload") {
                storeFile = file(uploadKeystore.get())
                storeType = "pkcs12"
                // A PKCS #12 store has one password for the store and its key.
                storePassword = uploadKeyPassword.get()
                keyAlias = "upload"
                keyPassword = uploadKeyPassword.get()
            }
        }
    }

    buildTypes {
        debug {
            // Android's pseudo-locales en-XA and ar-XB, which the resource compiler writes from the English strings.xml:
            // under en-XA every catalog word reads bracketed, so the languages journey finds a word that skipped the
            // catalog, as the iPhone's does under Apple's pseudo-languages. The release bundle ships neither
            // (docs/android-build.md, "Words").
            isPseudoLocalesEnabled = true
        }
        release {
            // R8 runs in full mode, AGP's default since 8.0. The bundle also carries the Baseline Profiles the
            // libraries ship, such as Compose's, and the app's own under src/main/generated/baselineProfiles.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("upload")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        // The words tests read the catalog itself, the source every language's strings.xml is written from.
        unitTests.all {
            it.systemProperty("infinitary.catalog", rootDir.resolve("../src/shared/i18n/messages").absolutePath)
            // The screen tests' stand-in computer holds the iPhone kit's own Home fixture, as the kit's tests do.
            it.systemProperty("infinitary.iosFixtures", rootDir.resolve("../ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures").absolutePath)
        }
    }
}

// The emulator journeys' connectedDebugAndroidTest reads more than the build and JVM tests fetch: the instrumented test
// APK's libraries, and the test platform AGP runs it with, a configuration AGP adds only while it configures that task.
// This task takes every file that one reads, so it builds and downloads all of them with no device; android.yml runs it
// on main, whose Gradle cache every emulator job restores (docs/testing.md, "The Android check on request").
tasks.register("fetchJourneyInputs") {
    description = "Builds and downloads every file connectedDebugAndroidTest reads, with no device."
    val journeyInputs = tasks.named("connectedDebugAndroidTest").get().inputs.files
    inputs.files(journeyInputs)
    doLast { logger.lifecycle("Fetched ${journeyInputs.files.size} files the emulator journeys read") }
}

// The Tailscale device (android/tailscale) is a Go library the NDK links for each ABI; the script keeps a folder already
// built from the same sources, so a build with android.yml's restored copy needs neither Go nor the NDK
// (docs/android-build.md, "Tailscale").
val tailscaleLibs = rootDir.resolve("tailscale/build/jniLibs")
val tailscaleLibrary = tasks.register<Exec>("tailscaleLibrary") {
    description = "Builds the Tailscale library for every ABI the app ships, or keeps the one already built."
    val sdk = androidComponents.sdkComponents.sdkDirectory
    inputs.files(fileTree(rootDir.resolve("tailscale")) { exclude("build/**") })
    inputs.file(rootDir.resolve("../scripts/build-android-tailscale.sh"))
    outputs.dir(tailscaleLibs)
    executable("bash")
    argumentProviders.add(CommandLineArgumentProvider {
        listOf(rootDir.resolve("../scripts/build-android-tailscale.sh").path, "--out", tailscaleLibs.path, "--sdk", sdk.get().asFile.path)
    })
}
androidComponents.onVariants { variant ->
    variant.sources.jniLibs?.addStaticSourceDirectory(tailscaleLibs.path)
}
tasks.configureEach {
    if (name.startsWith("merge") && name.endsWith("JniLibFolders")) dependsOn(tailscaleLibrary)
}

// Credentials come from ANDROID_PUBLISHER_CREDENTIALS, which only android-release.yml's Play jobs set.
play {
    track.set("internal")
    defaultToAppBundles.set(true)
}

// One profile for every build type, kept under src/main where git tracks it: the repository ignores every release/ folder.
baselineProfile {
    mergeIntoMain = true
}

dependencies {
    implementation(project(":kit"))
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.webkit)
    implementation(libs.camera.camera2)
    implementation(libs.camera.lifecycle)
    implementation(libs.camera.view)
    implementation(libs.zxing.core)
    // Tailscale's sign-in opens in a Custom Tab, the system browser's own page over the app.
    implementation(libs.browser)
    implementation(libs.haze)
    implementation(libs.haze.blur)
    implementation(libs.biometric)
    // Installs the Baseline Profile on phones whose store did not, so the scene and Home start compiled.
    implementation(libs.profileinstaller)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    baselineProfile(project(":benchmark"))
    testImplementation(testFixtures(project(":kit")))
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    // The empty activity Robolectric draws a picture's composable in.
    debugImplementation(libs.compose.ui.test.manifest)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.ext.junit)
    // The journeys drive the installed app from outside, since a card's body is a WebView Compose's own test rule cannot read.
    androidTestImplementation(libs.uiautomator)
    // The Tailscale journey's stand-in device and its loopback SOCKS5 port, which the kit's own tests use too.
    androidTestImplementation(testFixtures(project(":kit")))
    // The journeys that drive the app's screens, such as the sample's.
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test.junit4)
}
