plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.roborazzi)
    alias(libs.plugins.play.publisher)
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
        release {
            // R8 runs in full mode, AGP's default since 8.0. The bundle also carries the Baseline Profiles the
            // libraries ship, such as Compose's, and src/main/baseline-prof.txt once the app writes its own.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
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
        unitTests.all { it.systemProperty("infinitary.catalog", rootDir.resolve("../src/shared/i18n/messages").absolutePath) }
    }
}

// Credentials come from ANDROID_PUBLISHER_CREDENTIALS, which only android-release.yml's Play jobs set.
play {
    track.set("internal")
    defaultToAppBundles.set(true)
}

dependencies {
    implementation(project(":kit"))
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    // The empty activity Robolectric draws a picture's composable in.
    debugImplementation(libs.compose.ui.test.manifest)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.ext.junit)
}
