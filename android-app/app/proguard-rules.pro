# Keep JavaScriptInterface methods exposed to WorkbookActivity WebView
-keepclassmembers class com.learneverything.workbook.WorkbookActivity$AndroidBackupBridge {
    @android.webkit.JavascriptInterface <methods>;
}
