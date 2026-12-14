import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// The phone's logic without Android: the JVM tests build and run it on any computer.
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
    // The stand-in computer and the English words, shared by the kit's tests and the app's screen tests.
    `java-test-fixtures`
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    api(libs.kotlinx.coroutines.core)
    api(libs.kotlinx.serialization.json)
    api(libs.okhttp)
    implementation(libs.jsch)
    implementation(libs.bouncycastle)
    testFixturesImplementation(libs.kotlinx.coroutines.core)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.tls)
    testImplementation(libs.mockwebserver)
    testImplementation(libs.sshd.core)
}

tasks.test {
    // The kit replays the fixtures the iPhone kit reads, from that kit's folder: hand-recorded ones such as home.json and
    // PhoneIntents.json live only there, and reading the generated ones there too means both kits test the same file.
    systemProperty("infinitary.catalog", rootDir.resolve("../src/shared/i18n/messages/en").absolutePath)
    systemProperty("infinitary.iosFixtures", rootDir.resolve("../ios/Infinitary/InfinitaryKit/Tests/InfinitaryKitTests/Fixtures").absolutePath)
}
