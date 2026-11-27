Unicode true
Name "FDZL"
OutFile "${FDZL_WRITER}"
RequestExecutionLevel user
SilentInstall silent
ShowUninstDetails hide

!define BUILD_UNINSTALLER
!define FDZL_PORTABLE_UNINSTALLER
!define UNINSTALL_FILENAME "Uninstall FDZL.exe"
!define MUI_ICON "${__FILEDIR__}\..\src\fdzl.ico"
!define MUI_UNICON "${MUI_ICON}"
!include MUI2.nsh
!include "${__FILEDIR__}\uninstall-files.nsh"
!include "${__FILEDIR__}\uninstall-pages.nsh"

!insertmacro FdzlConfirmPage
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Russian"
!insertmacro MUI_LANGUAGE "Ukrainian"

Section
  WriteUninstaller "${FDZL_UNINSTALLER}"
SectionEnd

Function un.onInit
  StrCpy $FdzlRemoveSettings ${BST_UNCHECKED}
  !insertmacro FdzlDirectory "$INSTDIR"
    !insertmacro FdzlDirectory "$INSTDIR\resources"
      ${If} ${FileExists} "$INSTDIR\resources\fdzl-portable"
      ${AndIfNot} ${FileExists} "$INSTDIR\resources\fdzl-installed"
        Return
      ${EndIf}
    ${EndIf}
  ${EndIf}
  MessageBox MB_OK|MB_ICONSTOP "FDZL Portable: запустите удаление из папки портативной сборки." /SD IDOK
  Abort
FunctionEnd

Section "Uninstall"
  nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq FDZL.exe" /FO CSV /NH'
  Pop $0
  Pop $1
  StrCpy $1 $1 10
  ${If} $0 != 0
  ${OrIf} $1 == '"FDZL.exe"'
    MessageBox MB_OK|MB_ICONSTOP "FDZL Portable: закройте лаунчер и повторите удаление." /SD IDOK
    Abort
  ${EndIf}
  ${If} $FdzlRemoveSettings == ${BST_CHECKED}
    SetShellVarContext current
    Push "$APPDATA\FDZL"
    Call un.RemoveFdzlProfile
  ${EndIf}
  !insertmacro customRemoveFiles
SectionEnd
