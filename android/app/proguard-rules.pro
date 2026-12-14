# JSch makes its ciphers, key exchanges, signatures and its own checks by class name from its settings (JSch.getConfig),
# so R8 keeps every JSch class; the Bouncy Castle classes JSch's bc package uses are plain references R8 follows.
-keep class com.jcraft.jsch.** { *; }
# JSch's optional logging and native helpers, and Bouncy Castle's optional parts, are absent on purpose.
-dontwarn com.jcraft.jsch.**
-dontwarn org.bouncycastle.**
