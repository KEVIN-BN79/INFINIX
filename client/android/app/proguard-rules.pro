# Keep native core AARs & JNI entrypoints
-keep class io.nekohasekai.libbox.** { *; }
-keep class libv2ray.** { *; }
-keep class libxray.** { *; }
-keep class go.** { *; }
-keep class hev.htproxy.** { *; }

# wireguard-android: JNI (libwg-go) calls back into these classes
-keep class com.wireguard.android.backend.** { *; }
-keep class com.wireguard.config.** { *; }
-keep class com.wireguard.crypto.** { *; }

# JSch loads ciphers / kex / MACs by class name
-keep class com.jcraft.jsch.** { *; }
-dontwarn com.jcraft.jsch.**
-dontwarn org.bouncycastle.**
-dontwarn org.newsclub.**
-dontwarn com.sun.jna.**
-dontwarn org.ietf.jgss.**
-dontwarn org.slf4j.**
-dontwarn org.apache.logging.log4j.**

# Keep AndroidX Security Crypto & Google Tink reflection classes
-keep class com.google.crypto.tink.** { *; }
-keep class androidx.security.crypto.** { *; }
-dontwarn com.google.errorprone.annotations.**
-dontwarn com.google.api.client.http.**
-dontwarn org.joda.time.**
-dontwarn javax.annotation.**

# Keep WebView bridge callbacks & JavascriptInterface methods
-keep class com.infinix.vpn.bridge.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Strip verbose debug logging in release builds
-assumenosideeffects class android.util.Log {
    public static boolean isLoggable(java.lang.String, int);
    public static int v(...);
    public static int d(...);
    public static int i(...);
}
