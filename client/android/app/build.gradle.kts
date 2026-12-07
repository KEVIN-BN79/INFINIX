import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val syncRendererAssets by tasks.registering(Sync::class) {
    val srcRenderer = rootProject.projectDir.resolve("../src/renderer").canonicalFile
    val dstAssets = layout.projectDirectory.dir("src/main/assets/renderer")
    from(srcRenderer) {
        exclude(
            "assets/logo.png",
            "assets/app-icon.png",
            "assets/icon.ico",
            "assets/trayTemplate.png",
            "assets/trayTemplate@2x.png"
        )
    }
    into(dstAssets)
}

tasks.named("preBuild") {
    dependsOn(syncRendererAssets)
}

val isBuildingBundle = gradle.startParameter.taskNames.any { it.contains("bundle", ignoreCase = true) }

android {
    namespace = "com.infinix.vpn"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.infinix.client"
        minSdk = 30
        targetSdk = 36
        // Public version restarts at 1.0.0 (same line as Windows 1.0.0). versionCode must only ever go UP
        // (40003 was 4.0.3): a lower code can't be installed over an existing install and Google Play rejects it.
        versionCode = 40005
        versionName = "1.0.0"

        ndk {
            if (isBuildingBundle) {
                abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64")
            }
            debugSymbolLevel = "SYMBOL_TABLE"
        }
    }

    splits {
        abi {
            isEnable = !isBuildingBundle
            reset()
            include("arm64-v8a", "armeabi-v7a", "x86_64")
            isUniversalApk = false
        }
    }

    // Release / Play upload key: android/keystore.properties (storeFile, storePassword, keyAlias, keyPassword).
    // Never commit that file or the keystore. Without it, release builds are signed with the debug key so they can
    // be installed for testing only (Google Play rejects debug-signed bundles).
    val keystoreProps = rootProject.file("keystore.properties")
    signingConfigs {
        if (keystoreProps.exists()) {
            create("release") {
                val p = Properties().apply { keystoreProps.inputStream().use { load(it) } }
                storeFile = rootProject.file(p.getProperty("storeFile"))
                storePassword = p.getProperty("storePassword")
                keyAlias = p.getProperty("keyAlias")
                keyPassword = p.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (keystoreProps.exists()) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isMinifyEnabled = false
            applicationIdSuffix = ".debug"
        }
    }

    lint {
        // lint-gradle isn't downloadable on every network; lint is not a Play requirement (run it from Android Studio)
        checkReleaseBuilds = false
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    androidResources {
        // geoip-only-cn-private.dat ships inside libv2ray.aar but is never used by our Xray config
        ignoreAssetsPattern = "!.svn:!.git:!.ds_store:!*.scc:.*:!CVS:!thumbs.db:!picasa.ini:!*~:!geoip-only-cn-private.dat"
    }

    packaging {
        jniLibs {
            // Always extracted (APK and Play AAB): the bundled sing-box executable (jniLibs/<abi>/libsingbox.so) must
            // exist as a real file in nativeLibraryDir to be run. Extracted libs are fine for 16 KB page devices.
            useLegacyPackaging = true
        }
        resources {
            excludes += setOf(
                "META-INF/DEPENDENCIES",
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "META-INF/*.kotlin_module",
                "assets/geoip-only-cn-private.dat",
                // Bouncy Castle post-quantum signature tables (Picnic etc.) — JSch only uses Ed25519/Ed448/ML-KEM
                "org/bouncycastle/pqc/crypto/picnic/**",
                "org/bouncycastle/x509/**",
                "META-INF/versions/9/OSGI-INF/**"
            )
        }
    }
}

// wireguard-android asks for androidx.annotation 1.9.1; Google Maven is not reachable from every network and the
// library only needs the @NonNull/@Nullable annotations, which 1.8.1 (already used by AndroidX here) provides.
configurations.all {
    resolutionStrategy.force(
        "androidx.annotation:annotation:1.8.1",
        "androidx.annotation:annotation-jvm:1.8.1",
        "androidx.collection:collection:1.4.2",
        "androidx.collection:collection-jvm:1.4.2"
    )
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    // SSH Direct (password auth, direct-tcpip channels for the local SOCKS5 + UDPGW bridge)
    implementation("com.github.mwiede:jsch:2.28.8")
    // Android's JCA has no Ed25519/Ed448/X448: without Bouncy Castle JSch silently drops ssh-ed25519 host keys and
    // cannot connect to servers that only offer them (the OpenSSH default). JSch picks it up automatically.
    implementation("org.bouncycastle:bcprov-jdk18on:1.80")
    // WireGuard: the official wireguard-android tunnel library (wireguard-go backend + its own VpnService)
    implementation("com.wireguard.android:tunnel:1.0.20260102")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // OpenVPN: official OpenVPN 2.6 built from source as jniLibs/<abi>/libovpnexec.so (tools/build-android-openvpn.ps1)

    // Core engine AARs (libv2ray.aar + hev-socks5-tunnel.aar)
    implementation(fileTree(mapOf("dir" to "libs", "include" to listOf("*.aar", "*.jar"))))
}
