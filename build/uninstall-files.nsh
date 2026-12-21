!include LogicLib.nsh

!macro FdzlDirectory DIRECTORY
  System::Call 'kernel32::GetFileAttributesW(w "${DIRECTORY}") i.r8'
  IntOp $8 $8 & 0x410
  ${If} $8 = 0x10
!macroend

!ifdef BUILD_UNINSTALLER
# RemoveDirectoryW removes a junction itself. Never enumerate its target.
Function un.RemoveFdzlProfile
  Exch $0
  Push $1
  Push $2
  Push $8
  !insertmacro FdzlDirectory "$0"
    ClearErrors
    FindFirst $1 $2 "$0\*"
    ${DoUntil} ${Errors}
      ${If} $2 != "."
      ${AndIf} $2 != ".."
        System::Call 'kernel32::GetFileAttributesW(w "$0\$2") i.r8'
        IntOp $8 $8 & 0x10
        ${If} $8 != 0
          Push "$0\$2"
          Call un.RemoveFdzlProfile
        ${Else}
          Delete "$0\$2"
        ${EndIf}
      ${EndIf}
      ClearErrors
      FindNext $1 $2
    ${Loop}
    FindClose $1
  ${EndIf}
  System::Call 'kernel32::RemoveDirectoryW(w "$0")'
  Pop $8
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
!endif

# Delete only packaged files, even in a shared installation directory.
!macro customRemoveFiles
  SetOutPath $TEMP
  !insertmacro FdzlDirectory "$INSTDIR"
    Delete "$INSTDIR\chrome_100_percent.pak"
    Delete "$INSTDIR\chrome_200_percent.pak"
    Delete "$INSTDIR\d3dcompiler_47.dll"
    Delete "$INSTDIR\dxcompiler.dll"
    Delete "$INSTDIR\electron_wer.dll"
    Delete "$INSTDIR\FDZL.exe"
    Delete "$INSTDIR\ffmpeg.dll"
    Delete "$INSTDIR\icudtl.dat"
    Delete "$INSTDIR\LICENSE"
    Delete "$INSTDIR\LICENSES.chromium.html"
    Delete "$INSTDIR\resources.pak"
    Delete "$INSTDIR\snapshot_blob.bin"
    Delete "$INSTDIR\v8_context_snapshot.bin"
    Delete "$INSTDIR\version"
    Delete "$INSTDIR\vk_swiftshader_icd.json"
    Delete "$INSTDIR\vk_swiftshader.dll"
    Delete "$INSTDIR\vulkan-1.dll"
    !ifndef FDZL_PORTABLE_UNINSTALLER
      Delete "$INSTDIR\uninstallerIcon.ico"
    !endif
    Delete "$INSTDIR\${UNINSTALL_FILENAME}"
    !insertmacro FdzlDirectory "$INSTDIR\locales"
      Delete "$INSTDIR\locales\af.pak"
      Delete "$INSTDIR\locales\am.pak"
      Delete "$INSTDIR\locales\ar.pak"
      Delete "$INSTDIR\locales\bg.pak"
      Delete "$INSTDIR\locales\bn.pak"
      Delete "$INSTDIR\locales\ca.pak"
      Delete "$INSTDIR\locales\cs.pak"
      Delete "$INSTDIR\locales\da.pak"
      Delete "$INSTDIR\locales\de.pak"
      Delete "$INSTDIR\locales\el.pak"
      Delete "$INSTDIR\locales\en-GB.pak"
      Delete "$INSTDIR\locales\en-US.pak"
      Delete "$INSTDIR\locales\es-419.pak"
      Delete "$INSTDIR\locales\es.pak"
      Delete "$INSTDIR\locales\et.pak"
      Delete "$INSTDIR\locales\fa.pak"
      Delete "$INSTDIR\locales\fi.pak"
      Delete "$INSTDIR\locales\fil.pak"
      Delete "$INSTDIR\locales\fr.pak"
      Delete "$INSTDIR\locales\gu.pak"
      Delete "$INSTDIR\locales\he.pak"
      Delete "$INSTDIR\locales\hi.pak"
      Delete "$INSTDIR\locales\hr.pak"
      Delete "$INSTDIR\locales\hu.pak"
      Delete "$INSTDIR\locales\id.pak"
      Delete "$INSTDIR\locales\it.pak"
      Delete "$INSTDIR\locales\ja.pak"
      Delete "$INSTDIR\locales\kn.pak"
      Delete "$INSTDIR\locales\ko.pak"
      Delete "$INSTDIR\locales\lt.pak"
      Delete "$INSTDIR\locales\lv.pak"
      Delete "$INSTDIR\locales\ml.pak"
      Delete "$INSTDIR\locales\mr.pak"
      Delete "$INSTDIR\locales\ms.pak"
      Delete "$INSTDIR\locales\nb.pak"
      Delete "$INSTDIR\locales\nl.pak"
      Delete "$INSTDIR\locales\pl.pak"
      Delete "$INSTDIR\locales\pt-BR.pak"
      Delete "$INSTDIR\locales\pt-PT.pak"
      Delete "$INSTDIR\locales\ro.pak"
      Delete "$INSTDIR\locales\ru.pak"
      Delete "$INSTDIR\locales\sk.pak"
      Delete "$INSTDIR\locales\sl.pak"
      Delete "$INSTDIR\locales\sr.pak"
      Delete "$INSTDIR\locales\sv.pak"
      Delete "$INSTDIR\locales\sw.pak"
      Delete "$INSTDIR\locales\ta.pak"
      Delete "$INSTDIR\locales\te.pak"
      Delete "$INSTDIR\locales\th.pak"
      Delete "$INSTDIR\locales\tr.pak"
      Delete "$INSTDIR\locales\uk.pak"
      Delete "$INSTDIR\locales\ur.pak"
      Delete "$INSTDIR\locales\vi.pak"
      Delete "$INSTDIR\locales\zh-CN.pak"
      Delete "$INSTDIR\locales\zh-TW.pak"
      RMDir "$INSTDIR\locales"
    ${EndIf}
    !insertmacro FdzlDirectory "$INSTDIR\resources"
      Delete "$INSTDIR\resources\app.asar"
      !ifdef FDZL_PORTABLE_UNINSTALLER
        Delete "$INSTDIR\resources\fdzl-portable"
      !else
        Delete "$INSTDIR\resources\elevate.exe"
        Delete "$INSTDIR\resources\fdzl-installed"
      !endif
      !insertmacro FdzlDirectory "$INSTDIR\resources\fix"
        Delete "$INSTDIR\resources\fix\BattlEye.zip"
        Delete "$INSTDIR\resources\fix\fdzl_crosshair.dll"
        Delete "$INSTDIR\resources\fix\fdzl_killfeed.dll"
        Delete "$INSTDIR\resources\fix\fdzl_inject.exe"
        Delete "$INSTDIR\resources\fix\Shaders.zip"
        Delete "$INSTDIR\resources\fix\ReShade_Setup_6.3.3.exe"
        RMDir "$INSTDIR\resources\fix"
      ${EndIf}
      !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget"
        Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.ps1"
        Delete "$INSTDIR\resources\gamebar-widget\FDZL.GameBar_1.0.3.0_x64.cer"
        Delete "$INSTDIR\resources\gamebar-widget\FDZL.GameBar_1.0.3.0_x64.msix"
        Delete "$INSTDIR\resources\gamebar-widget\Install.ps1"
        Delete "$INSTDIR\resources\gamebar-widget\README.md"
        !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources"
          Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\Add-AppDevPackage.psd1"
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\cs-CZ"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\cs-CZ\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\cs-CZ"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\de-DE"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\de-DE\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\de-DE"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\en-US"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\en-US\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\en-US"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\es-ES"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\es-ES\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\es-ES"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\fr-FR"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\fr-FR\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\fr-FR"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\it-IT"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\it-IT\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\it-IT"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\ja-JP"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\ja-JP\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\ja-JP"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\ko-KR"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\ko-KR\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\ko-KR"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\pl-PL"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\pl-PL\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\pl-PL"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\pt-BR"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\pt-BR\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\pt-BR"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\ru-RU"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\ru-RU\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\ru-RU"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\tr-TR"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\tr-TR\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\tr-TR"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\zh-CN"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\zh-CN\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\zh-CN"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\zh-TW"
            Delete "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\zh-TW\Add-AppDevPackage.psd1"
            RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources\zh-TW"
          ${EndIf}
          RMDir "$INSTDIR\resources\gamebar-widget\Add-AppDevPackage.resources"
        ${EndIf}
        !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Dependencies"
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Dependencies\arm64"
            Delete "$INSTDIR\resources\gamebar-widget\Dependencies\arm64\Microsoft.NET.Native.Framework.2.2.appx"
            Delete "$INSTDIR\resources\gamebar-widget\Dependencies\arm64\Microsoft.NET.Native.Runtime.2.2.appx"
            Delete "$INSTDIR\resources\gamebar-widget\Dependencies\arm64\Microsoft.VCLibs.ARM64.14.00.appx"
            RMDir "$INSTDIR\resources\gamebar-widget\Dependencies\arm64"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Dependencies\x64"
            Delete "$INSTDIR\resources\gamebar-widget\Dependencies\x64\Microsoft.NET.Native.Framework.2.2.appx"
            Delete "$INSTDIR\resources\gamebar-widget\Dependencies\x64\Microsoft.NET.Native.Runtime.2.2.appx"
            Delete "$INSTDIR\resources\gamebar-widget\Dependencies\x64\Microsoft.VCLibs.x64.14.00.appx"
            RMDir "$INSTDIR\resources\gamebar-widget\Dependencies\x64"
          ${EndIf}
          !insertmacro FdzlDirectory "$INSTDIR\resources\gamebar-widget\Dependencies\x86"
            Delete "$INSTDIR\resources\gamebar-widget\Dependencies\x86\Microsoft.NET.Native.Framework.2.2.appx"
            Delete "$INSTDIR\resources\gamebar-widget\Dependencies\x86\Microsoft.NET.Native.Runtime.2.2.appx"
            Delete "$INSTDIR\resources\gamebar-widget\Dependencies\x86\Microsoft.VCLibs.x86.14.00.appx"
            RMDir "$INSTDIR\resources\gamebar-widget\Dependencies\x86"
          ${EndIf}
          RMDir "$INSTDIR\resources\gamebar-widget\Dependencies"
        ${EndIf}
        RMDir "$INSTDIR\resources\gamebar-widget"
      ${EndIf}
      Push "$INSTDIR\resources\app.asar.unpacked"
      Call un.RemoveFdzlNativeFiles
      RMDir "$INSTDIR\resources"
    ${EndIf}
    RMDir "$INSTDIR"
  ${EndIf}
!macroend

!ifdef BUILD_UNINSTALLER
Function un.RemoveFdzlNativeFiles
  Exch $0
  !insertmacro FdzlDirectory "$0"
    !insertmacro FdzlDirectory "$0\node_modules"
      !insertmacro FdzlDirectory "$0\node_modules\@koromix"
        !insertmacro FdzlDirectory "$0\node_modules\@koromix\koffi-win32-x64"
          !insertmacro FdzlDirectory "$0\node_modules\@koromix\koffi-win32-x64\win32_x64"
            Delete "$0\node_modules\@koromix\koffi-win32-x64\win32_x64\koffi.node"
            RMDir "$0\node_modules\@koromix\koffi-win32-x64\win32_x64"
          ${EndIf}
          RMDir "$0\node_modules\@koromix\koffi-win32-x64"
        ${EndIf}
        RMDir "$0\node_modules\@koromix"
      ${EndIf}
      RMDir "$0\node_modules"
    ${EndIf}
    RMDir "$0"
  ${EndIf}
  Pop $0
FunctionEnd
!endif
