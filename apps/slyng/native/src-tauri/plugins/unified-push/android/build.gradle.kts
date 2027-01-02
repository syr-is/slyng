import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "is.syr.slyng.push"
    compileSdk = 36

    defaultConfig {
        minSdk = 24
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("org.unifiedpush.android:connector:3.3.6")
    // For phones with Google's services and no other app for this. It talks to
    // them directly and needs no Firebase project, as the site has keys of its own.
    implementation("org.unifiedpush.android:embedded-fcm-distributor:3.1.0")
    implementation(project(":tauri-android"))
}
