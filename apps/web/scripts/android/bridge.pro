# The bridge resolves plugin constructors, callbacks and method names at runtime.
# Capacitor's consumer rules handle its plugin annotations and Cordova base classes.
-keepattributes RuntimeVisibleAnnotations,RuntimeVisibleParameterAnnotations,AnnotationDefault,Signature,InnerClasses,EnclosingMethod
-keepclassmembers,allowoptimization class com.getcapacitor.MessageHandler {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers,allowoptimization class com.getcapacitor.plugin.CapacitorHttp {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers,allowoptimization class com.getcapacitor.plugin.CapacitorCookies {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers,allowoptimization class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.PluginMethod public <methods>;
}
