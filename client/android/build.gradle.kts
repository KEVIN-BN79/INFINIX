plugins {
    // Gradle 9.1+ / AGP 8.13 / Kotlin 2.2.21: needed to build with the JDK 25 that Android Studio ships (JBR 25)
    id("com.android.application") version "8.13.2" apply false
    id("org.jetbrains.kotlin.android") version "2.2.21" apply false
}
